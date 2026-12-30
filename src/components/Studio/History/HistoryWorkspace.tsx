// History（保存地点・制作案）。上部は Editor・Map と共通。配置は Map と同じ（左：制作案・探す・使用容量／中央：履歴マップ・一覧／右：詳細）。
// 段階 6-4：保存地点の保存・名前とメモ・確認（読み取り専用）。段階 6-5：別案を作る・案の切り替え・しまう・案の名前とメモ。
// 段階 6-6：比較（デザインとコードの違い）・メインにする・地点から新しいメイン・復元・削除・容量の内訳
import { useEffect, useMemo, useRef, useState } from 'react';
import { pageLabel, pageList } from '../../../doc/types';
import { archiveBlocked, DEFAULT_PLAN_NAME, editingPlan, isFirstPlan, mainPlan, planDeleteBlocked, pointDeleteBlocked, pointsOf } from '../../../history/head';
import { prepareSnapshot } from '../../../history/snapshot';
import type { HistoryHead, PlanInfo, PointInfo } from '../../../history/types';
import { isTauri } from '@tauri-apps/api/core';
import { useHistoryView, WORK, type PointKindFilter } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { toast } from '../../common/Toast';
import { TopBar } from '../Editor';
import { backupWithNotice, reopenLatest, saveNow } from '../saveUi';
import { closeLook, lookPoint, openSaveDialog, savePointBlocked, savePointText, selectItem } from './ops';
import { planOfSel, planWork, QUICK_FORK_TIP, quickFork, quickForkBlocked, savePlanText, setPlanArchived, switchBlocked, switchToPlan } from './planOps';
import { PointLook } from './PointLook';
import { CompareView } from './CompareView';
import { closeCompare, defaultPair, openCompare, refAlive, toggleTray } from './compareOps';
import { askMain, mainBlocked } from './adoptOps';
import { freeSpace } from './restoreOps';
import { HICON, longDate, planColor, PlanWorkThumb, PointThumb, shortDate, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import m from '../Map/Map.module.css';
import h from './History.module.css';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

const SAVE_LABEL = { saved: '自動保存済み', pending: '未保存の変更あり', saving: '保存中…', error: '⚠ 保存できませんでした' } as const;

export function matchPoint(p: PointInfo, q: string, kind: PointKindFilter, memoOnly: boolean): boolean {
  if (kind !== 'all' && p.kind !== kind) return false;
  if (memoOnly && !p.memo.trim()) return false;
  const t = q.trim().toLowerCase();
  return !t || p.name.toLowerCase().includes(t) || p.memo.toLowerCase().includes(t);
}

// いまの作業が、元にした地点（最後に保存した地点）と同じか。none：地点がまだない
// forkSame・forkDiff：地点のない作業から分かれた案（UX-04）で、分かれたときの作業と同じか（指紋で比べるだけ）
type WorkSame = 'same' | 'diff' | 'unknown' | 'none' | 'forkSame' | 'forkDiff';
function useWorkSame(head: HistoryHead | null): WorkSame {
  const project = useStudio((x) => x.project);
  const plan = head ? editingPlan(head) : null;
  const point = head && plan ? head.points.find((p) => p.id === plan.basePointId) ?? null : null;
  const fork = !point && plan?.fromFp ? plan.fromFp : null;
  const base = point ? point.fp : fork;
  const [r, setR] = useState<{ key: unknown; v: WorkSame }>({ key: null, v: 'unknown' });
  useEffect(() => {
    if (!project || !base) return;
    let live = true;
    const t = setTimeout(() => {
      prepareSnapshot(project).then(
        (x) => live && setR({ key: project, v: x.fp === base ? (fork ? 'forkSame' : 'same') : fork ? 'forkDiff' : 'diff' }),
        () => live && setR({ key: project, v: 'unknown' }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [project, base, fork]);
  if (!base) return 'none';
  return r.key === project ? r.v : 'unknown';
}

// 表示する案（しまってある案を除く。作った順）
export const visiblePlans = (head: HistoryHead) => head.plans.filter((p) => !p.archived);
// 案の分かれ目の説明（分かれ元の案は ID で追い、名前は今の名前を出す。消えていたらそう書く。ありもしない分かれ目は見せない）
export function originText(head: HistoryHead, plan: PlanInfo): string {
  if (!plan.fromPointId) {
    if (plan.fromPlanId) {
      const src = head.plans.find((x) => x.id === plan.fromPlanId);
      return src ? `「${src.name}」の作業から（記録なし）` : '分かれ元の案は削除されています（記録なしで分かれた案）';
    }
    return isFirstPlan(head, plan) ? '最初の案' : '分かれ目の記録がない案';
  }
  const pt = head.points.find((p) => p.id === plan.fromPointId);
  const from = pt ? head.plans.find((x) => x.id === pt.planId) : null;
  return pt ? `「${from?.name ?? ''}」の「${pt.name}」から分かれた案` : '分かれ目の記録が見つかりません';
}
// 案のいまの作業を選ぶときの値
const selOfPlan = (head: HistoryHead, planId: string) => (planId === head.editingPlanId ? WORK : planWork(planId));

// カードを押したとき：Ctrl（Mac は ⌘）+ クリックで比較に選ぶ（4.8）。ふつうは選ぶだけ
function pickItem(e: React.MouseEvent, id: string) {
  if (e.ctrlKey || e.metaKey) {
    e.preventDefault();
    toggleTray(id);
  } else selectItem(id);
}

// 比較に選んでいるカードの A・B の印
function TrayTag({ id }: { id: string }) {
  const i = useHistoryView((x) => x.tray.indexOf(id));
  if (i < 0) return null;
  return <span className={`${h.tag} ${h.abTag} ${h.trayTag}`}>{i === 0 ? 'A' : 'B'}（比較）</span>;
}

function PlanDot({ head, planId }: { head: HistoryHead | null; planId: string | undefined }) {
  return <span className={h.dot} style={{ background: planColor(head, planId) }} />;
}

const workText = (w: WorkSame) => (w === 'same' ? '最新の記録と同じ' : w === 'diff' ? 'まだ記録していない変更あり' : w === 'none' ? '今の状態を記録すると履歴が始まります' : w === 'forkSame' ? '分かれたときの作業と同じ（記録はまだありません）' : w === 'forkDiff' ? '分かれたあとに変更あり（記録はまだありません）' : '確かめています…');

function PlanTags({ head, plan }: { head: HistoryHead | null; plan: PlanInfo | null }) {
  const isMain = !head || (plan && head.mainPlanId === plan.id);
  const isEditing = !head || (plan && head.editingPlanId === plan.id);
  return (
    <>
      {isMain && (
        <span className={`${h.tag} ${h.main}`}>
          <Icon path={HICON.star} size={10} /> メイン
        </span>
      )}
      {isEditing && (
        <span className={`${h.tag} ${h.editing}`}>
          <Icon path={HICON.pencil} size={10} /> 編集中
        </span>
      )}
    </>
  );
}

function HistoryToolBar() {
  const mode = useHistoryView((x) => x.mode);
  const left = useHistoryView((x) => x.left);
  const right = useHistoryView((x) => x.right);
  const looking = useHistoryView((x) => x.looking);
  const cmp = useHistoryView((x) => x.cmp);
  const head = useHistoryView((x) => x.head);
  const hold = useStudio((x) => x.hold);
  useStudio((x) => x.saveState); // 別案を試せるかの理由を出し直す
  const noPoint = !head?.points.length && !(head && head.plans.filter((p) => !p.archived).length > 1);
  const quickWhy = hold ? hold : quickForkBlocked();
  return (
    <div className={m.tools}>
      <button type="button" className={s.iconBtn} aria-pressed={left} onClick={() => hv().patch({ left: !left })} title="制作案・探す・使用容量（左のパネル）を開く・閉じる" aria-label="左のパネルを開く・閉じる">
        <Icon path={HICON.panelLeft} size={16} />
      </button>
      <div className={m.tabs} role="group" aria-label="表示">
        <button type="button" className={m.tab} aria-pressed={mode === 'map' && !looking && !cmp} onClick={() => { closeCompare(); closeLook(); hv().patch({ mode: 'map' }); }}>
          <Icon path={HICON.map} size={14} /> 履歴マップ
        </button>
        <button type="button" className={m.tab} aria-pressed={mode === 'list' && !looking && !cmp} onClick={() => { closeCompare(); closeLook(); hv().patch({ mode: 'list' }); }}>
          <Icon path={HICON.list} size={14} /> 一覧
        </button>
        <button
          type="button"
          className={m.tab}
          aria-pressed={!!cmp}
          title={noPoint ? '比べるには、記録か、ほかの案が 1 つ以上必要です' : '2 つの案や記録を並べて、デザインとコードの違いを見ます（見るだけ）'}
          onClick={() => {
            if (cmp) return;
            const pair = defaultPair();
            if (!pair) return toast.info('比べるには、記録か、ほかの案が 1 つ以上必要です。「今の状態を記録」で残すか、「＋ 別案を試す」で案を増やしてください');
            void openCompare(pair[0], pair[1]);
          }}
        >
          <Icon path={HICON.compare} size={14} /> 比較
        </button>
      </div>
      <span className={m.vsep} />
      <span className={h.muted}>{cmp ? '2 つの案や記録を並べて見ます。比較しても内容は変わりません' : looking ? '過去の記録を確認しています（読み取り専用）' : mode === 'map' ? '左から右へ時間が流れます。カードを押すと詳しい情報、2 回押すと確認' : '新しい順に並びます。行を押すと詳しい情報'}</span>
      <span className={m.grow} />
      <QuickForkButton why={quickWhy} />
      <button type="button" className={s.iconBtn} aria-pressed={right} onClick={() => hv().patch({ right: !right })} title="詳細（右のパネル）を開く・閉じる" aria-label="右のパネルを開く・閉じる">
        <Icon path={HICON.panelRight} size={16} />
      </button>
    </div>
  );
}

// 「＋ 別案を試す」（UX-04）：いまの作業を写した案を、名前の入力なしで作り、すぐ切り替える
function QuickForkButton({ why }: { why: string | null }) {
  return (
    <button type="button" className={s.btn} disabled={!!why} onClick={() => void quickFork()} title={why ?? QUICK_FORK_TIP}>
      ＋ 別案を試す
    </button>
  );
}

// 案の ⋯ メニュー（この案を編集する・名前とメモ・しまう。メイン・比較・削除は開発中）
function PlanMenu({ head, plan }: { head: HistoryHead; plan: PlanInfo }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', off);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', off);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  const editing = plan.id === head.editingPlanId;
  const folded = useHistoryView((x) => !!x.folded[plan.id]);
  const sw = editing ? 'いま編集している案です' : switchBlocked(plan.id);
  const arch = archiveBlocked(head, plan.id);
  const mb = mainBlocked(plan.id);
  const del = planDeleteBlocked(head, plan.id);
  const mine = selOfPlan(head, plan.id);
  const inTray = useHistoryView((x) => x.tray.includes(mine));
  const run = (f: () => void) => () => {
    setOpen(false);
    f();
  };
  return (
    <span ref={ref} style={{ position: 'relative' }} onClick={(e) => e.stopPropagation()}>
      <button type="button" className={s.iconBtn} aria-haspopup="menu" aria-expanded={open} aria-label={`「${plan.name}」のメニュー`} title="案のメニュー" onClick={() => setOpen(!open)}>
        ⋯
      </button>
      {open && (
        <div className={`${s.menu} ${h.planMenu}`} role="menu">
          <button type="button" role="menuitem" disabled={!!sw} title={sw ?? undefined} onClick={run(() => void switchToPlan(plan.id))}>
            <Icon path={HICON.pencil} size={13} /> この案を編集する{editing ? '（編集中）' : ''}
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={run(() => {
              selectItem(selOfPlan(head, plan.id));
              hv().set({ planEdit: plan.id, right: true });
            })}
          >
            名前とメモを変える
          </button>
          <button type="button" role="menuitem" disabled={!!mb} title={mb ?? '代表の案（通常の書き出しで、はじめに選ばれる案）にします。編集中の案は変わりません'} onClick={run(() => askMain(plan.id))}>
            <Icon path={HICON.star} size={13} /> この案をメインにする…
          </button>
          <button type="button" role="menuitem" onClick={run(() => toggleTray(mine))} title="2 つ選ぶと、比較できます（カードを Ctrl + クリックでも選べます）">
            <Icon path={HICON.compare} size={13} /> {inTray ? '比較から外す' : '比較に追加'}
          </button>
          <button type="button" role="menuitem" title={folded ? '履歴マップで、この案の記録をカードで表示します' : '履歴マップで、この案の記録を小さな点だけにします（記録・保存データは変わりません）'} onClick={run(() => hv().fold(plan.id, !folded))}>
            {folded ? 'マップで開く' : 'マップで折りたたむ'}
          </button>
          <button type="button" role="menuitem" disabled={!!arch} title={arch ?? '一覧と履歴マップから隠します。記録は消えません'} onClick={run(() => void setPlanArchived(plan.id, true).then((e) => e && toast.warn(e)))}>
            しまう
          </button>
          <button type="button" role="menuitem" disabled={!!del} title={del ?? 'この案と記録を削除します（先に影響を確かめます）'} onClick={run(() => hv().set({ delAsk: { kind: 'plan', id: plan.id } }))}>
            削除…
          </button>
        </div>
      )}
    </span>
  );
}

function PlanCard({ head, plan }: { head: HistoryHead; plan: PlanInfo }) {
  const sel = useHistoryView((x) => x.sel);
  const editing = plan.id === head.editingPlanId;
  const mine = selOfPlan(head, plan.id);
  const selected = sel === mine || head.points.some((p) => p.id === sel && p.planId === plan.id);
  const n = pointsOf(head, plan.id).length;
  const folded = useHistoryView((x) => !!x.folded[plan.id]);
  return (
    <div className={`${h.planCard} ${editing ? '' : h.planIdle}`} data-selected={selected || undefined}>
      <button type="button" className={h.planMain} aria-current={editing ? 'true' : undefined} onClick={() => jumpTo(mine)} title={`${plan.name}${plan.memo ? `\n${plan.memo}` : ''}\n押すと、この案のいまの作業へ移ります`}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <PlanDot head={head} planId={plan.id} />
          <b className={h.planName}>{plan.name}</b>
        </span>
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
          <span>
            記録 {n} 件・{originText(head, plan)}
            {folded ? '・マップでは折りたたみ中' : ''}
          </span>
        </span>
      </button>
      <span className={h.planMenuAt}>
        <PlanMenu head={head} plan={plan} />
      </span>
    </div>
  );
}

function ArchivedPlans({ head }: { head: HistoryHead }) {
  const list = head.plans.filter((p) => p.archived);
  const [busy, setBusy] = useState<string | null>(null);
  if (!list.length) return null;
  return (
    <details className={h.leftSec} style={{ flex: 'none' }}>
      <summary className={h.archSum}>
        しまってある案 <span>{list.length} 件</span>
      </summary>
      {list.map((p) => (
        <div key={p.id} className={h.archRow}>
          <PlanDot head={head} planId={p.id} />
          <span title={`${p.name}\n${originText(head, p)}`}>{p.name}</span>
          <button
            type="button"
            className={s.btn}
            disabled={busy === p.id}
            onClick={() => {
              setBusy(p.id);
              void setPlanArchived(p.id, false).then((e) => {
                setBusy(null);
                if (e) toast.warn(e);
              });
            }}
          >
            再表示
          </button>
        </div>
      ))}
    </details>
  );
}

function LeftPanel() {
  const head = useHistoryView((x) => x.head);
  const q = useHistoryView((x) => x.q);
  const kind = useHistoryView((x) => x.kind);
  const memoOnly = useHistoryView((x) => x.memoOnly);
  const sel = useHistoryView((x) => x.sel);
  const focusSeq = useHistoryView((x) => x.focusSeq);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusSeq) inputRef.current?.focus();
  }, [focusSeq]);
  const plans = head ? visiblePlans(head) : [];
  const shown = new Set(plans.map((p) => p.id));
  const points = head ? head.points.filter((p) => shown.has(p.planId)).sort((a, b) => a.createdAt - b.createdAt) : [];
  const filtering = !!q.trim() || kind !== 'all' || memoOnly;
  const found = points.filter((p) => matchPoint(p, q, kind, memoOnly)).reverse();
  const planName = (id: string) => head?.plans.find((x) => x.id === id)?.name ?? '';
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="制作案と記録">
      <div className={m.panelHead}>
        制作案 <span className={m.n}>{head ? `${plans.length} 案` : '1 案'}</span>
      </div>
      <div className={h.planList}>
        {head ? (
          plans.map((p) => <PlanCard key={p.id} head={head} plan={p} />)
        ) : (
          <div className={h.planCard}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span className={h.dot} />
              <b>メインの案</b>
            </span>
            <span className={h.planTags}>
              <PlanTags head={head} plan={null} />
              記録 0 件・今の状態を記録すると履歴が始まります
            </span>
          </div>
        )}
        {head && plans.length === 1 && <span className={h.muted}>記録を選び「この記録から別案を作る」で、別の案を試せます。</span>}
      </div>
      {head && <ArchivedPlans head={head} />}
      {points.length > 0 && (
        <div className={h.leftSec} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <h3>
            記録を探す <span>{points.length} 件</span>
          </h3>
          <label className={h.searchBox}>
            <Icon path="<circle cx='7' cy='7' r='4.5'/><path d='M10.5 10.5 14 14'/>" size={14} />
            <input ref={inputRef} value={q} onChange={(e) => hv().set({ q: e.target.value })} placeholder="名前・メモで探す（/）" aria-label="記録を名前・メモで探す" />
          </label>
          <div>
            <div className={h.muted} style={{ marginBottom: 4 }}>
              種類
            </div>
            <div className={`${m.seg} ${h.kindSeg}`} role="group" aria-label="種類">
              {(
                [
                  ['all', 'すべて'],
                  ['normal', '名前を付けた記録'],
                  ['backup', '戻す前の記録'],
                ] as [PointKindFilter, string][]
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => hv().set({ kind: k })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className={h.check}>
            <input type="checkbox" checked={memoOnly} onChange={(e) => hv().set({ memoOnly: e.target.checked })} /> メモがある記録だけ
          </label>
          {filtering ? (
            <div className={h.found} role="listbox" aria-label={`見つかった記録 ${found.length} 件`}>
              <span className={h.muted}>{found.length ? `${found.length} 件見つかりました` : '見つかりませんでした'}</span>
              {found.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={sel === p.id} onClick={() => jumpTo(p.id)}>
                  <b>{p.name}</b>
                  <small>
                    {plans.length > 1 ? `${planName(p.planId)}・` : ''}
                    {shortDate(p.createdAt)}
                    {p.memo ? `・${p.memo.slice(0, 30)}` : ''}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <span className={h.muted}>探すと結果が下に並び、押すとその記録へ移ります</span>
          )}
        </div>
      )}
      <Capacity head={head} />
    </aside>
  );
}

// 選んだもの（いまの作業・案のいまの作業・地点）が、どの案のものか
function planOfItem(head: HistoryHead, id: string): string | null {
  if (id === WORK) return head.editingPlanId;
  return planOfSel(id) ?? head.points.find((p) => p.id === id)?.planId ?? null;
}

// その地点・作業へ移る（検索の結果・左の案・分かれ目から）。折りたたんだ案なら開いてから移る
function jumpTo(id: string) {
  const head = hv().head;
  const plan = head ? planOfItem(head, id) : null;
  if (plan && hv().folded[plan]) hv().fold(plan, false);
  selectItem(id);
  requestAnimationFrame(() => requestAnimationFrame(() => document.getElementById(`hp-${id}`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' })));
}

// 使用容量（目安）。詳しい内訳は、このあとの段階
function Capacity({ head }: { head: HistoryHead | null }) {
  const [est, setEst] = useState<{ usage: number; quota: number } | null>(null);
  const n = head?.points.length ?? 0;
  useEffect(() => {
    let live = true;
    void navigator.storage?.estimate?.().then((e) => live && e.quota && setEst({ usage: e.usage ?? 0, quota: e.quota }), () => undefined);
    return () => {
      live = false;
    };
  }, [n]);
  const text = head ? head.points.reduce((a, p) => a + (p.size?.text ?? 0), 0) : 0;
  const mb = (b: number) => `${(b / 1024 / 1024).toFixed(1)} MB`;
  return (
    <div className={h.leftSec} style={{ flex: 'none' }}>
      <h3>
        使用容量 <span>{est ? `${mb(est.usage)} / ${mb(est.quota)}（目安）` : '目安を取得できません'}</span>
      </h3>
      {est && (
        <div className={h.meter} aria-hidden>
          <i style={{ width: `${Math.min(100, Math.max(1, (est.usage / est.quota) * 100))}%` }} />
        </div>
      )}
      <span className={h.muted}>
        このブラウザーの PageEdit 全体の使用量です。記録の文字 約 {Math.max(text ? 1 : 0, Math.round(text / 1024))} KB（同じ画像は 1 つだけ保存）
      </span>
      <button type="button" className={s.btn} onClick={() => hv().set({ capOpen: true })}>
        容量の内訳を見る
      </button>
    </div>
  );
}

function PointCard({ head, p, selected }: { head: HistoryHead; p: PointInfo; selected: boolean }) {
  const forks = head.plans.filter((x) => x.fromPointId === p.id);
  return (
    <button
      type="button"
      id={`hp-${p.id}`}
      className={h.pcard}
      aria-selected={selected}
      onClick={(e) => pickItem(e, p.id)}
      onDoubleClick={() => lookPoint(p.id)}
      onKeyDown={(e) => e.key === 'Enter' && e.shiftKey && lookPoint(p.id)}
      title={`${p.name}（${longDate(p.createdAt)}）${p.memo ? `\n${p.memo}` : ''}${forks.length ? `\nここから分かれた案：${forks.map((x) => x.name).join('、')}` : ''}\n2 回押すと確認（見るだけ）`}
    >
      <div className={h.pcardThumb}>
        <PointThumb projectId={head.projectId} info={p} />
        {selected && <span className={`${h.tag} ${h.selTag}`}>● 選択中</span>}
        <TrayTag id={p.id} />
        {forks.length > 0 && (
          <span className={`${h.tag} ${h.forkTag}`}>
            <Icon path={HICON.branch} size={10} /> 分かれ目 {forks.length}
          </span>
        )}
      </div>
      <div className={h.pcardInfo}>
        <span className={h.pcardName}>
          <PlanDot head={head} planId={p.planId} />
          <Icon path={HICON.flag} size={12} />
          {p.name}
        </span>
        <span className={h.pcardMeta}>
          {shortDate(p.createdAt)}
          {p.memo ? `・${p.memo}` : ''}
        </span>
      </div>
    </button>
  );
}

function WorkCard({ head, selected, same }: { head: HistoryHead | null; selected: boolean; same: WorkSame }) {
  const plan = head ? editingPlan(head) : null;
  const page = useStudio((x) => x.page);
  return (
    <button type="button" id={`hp-${WORK}`} className={`${h.pcard} ${h.work}`} aria-selected={selected} onClick={(e) => pickItem(e, WORK)} onDoubleClick={() => st().setWorkspace('editor')} title="いまの作業（自動保存）。2 回押すと「ページを作る」で開きます。Ctrl + クリックで比較に選びます">
      <div className={h.pcardThumb}>
        <WorkThumb page={page} />
        {selected && <span className={`${h.tag} ${h.selTag}`}>● 選択中</span>}
        <TrayTag id={WORK} />
      </div>
      <div className={h.pcardInfo}>
        <span className={h.pcardName}>
          <PlanDot head={head} planId={plan?.id} />
          いまの作業
        </span>
        <span className={h.pcardMeta}>{workText(same)}</span>
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
        </span>
      </div>
    </button>
  );
}

// 編集中ではない案のいまの作業（見るだけ。切り替えると編集できる）
function PlanWorkCard({ head, plan, selected }: { head: HistoryHead; plan: PlanInfo; selected: boolean }) {
  const id = planWork(plan.id);
  return (
    <button type="button" id={`hp-${id}`} className={`${h.pcard} ${h.work} ${h.idleWork}`} aria-selected={selected} onClick={(e) => pickItem(e, id)} title={`「${plan.name}」のいまの作業（編集していない案）。編集するときは、右の「この案に切り替えて編集する」を押します。Ctrl + クリックで比較に選びます`}>
      <div className={h.pcardThumb}>
        <PlanWorkThumb projectId={head.projectId} plan={plan} />
        {selected && <span className={`${h.tag} ${h.selTag}`}>● 選択中</span>}
        <TrayTag id={id} />
      </div>
      <div className={h.pcardInfo}>
        <span className={h.pcardName}>
          <PlanDot head={head} planId={plan.id} />
          いまの作業
        </span>
        <span className={h.pcardMeta}>編集していない案・{shortDate(plan.workUpdatedAt)}</span>
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
        </span>
      </div>
    </button>
  );
}

// 案ごとの横の位置（分かれた案は、分かれ目の地点の次の列から始める）。COL：カード 1 枚と矢印の幅
const COL = 234;
const FORK_W = 118; // 分かれ目の印と矢印の幅
function laneColumns(head: HistoryHead): Map<string, number> {
  const cols = new Map<string, number>();
  for (const plan of [...head.plans].sort((a, b) => a.createdAt - b.createdAt)) {
    const pt = plan.fromPointId ? head.points.find((p) => p.id === plan.fromPointId) : null;
    if (!pt) {
      cols.set(plan.id, 0);
      continue;
    }
    const idx = pointsOf(head, pt.planId).findIndex((p) => p.id === pt.id);
    cols.set(plan.id, (cols.get(pt.planId) ?? 0) + idx + 1);
  }
  return cols;
}

// 折りたたんだ案：カードの代わりに小さな点を、カードと同じ横の位置（同じ時間の順）に並べる。つながりの線と分かれ目は残す
const CARD_MID = 98; // カードの中央（カードの幅 196 の半分）
function FoldedRow({ head, plan, col, sel }: { head: HistoryHead; plan: PlanInfo; col: number; sel: string }) {
  const points = pointsOf(head, plan.id);
  const editing = plan.id === head.editingPlanId;
  const from = plan.fromPointId ? head.points.find((p) => p.id === plan.fromPointId) : null;
  const workId = editing ? WORK : planWork(plan.id);
  const x = (k: number) => (col + k) * COL + CARD_MID;
  const start = from && col ? x(0) - FORK_W + 24 : x(0);
  return (
    <div className={h.foldRow} style={{ width: x(points.length) + CARD_MID }}>
      <span className={h.foldLine} style={{ left: start, width: x(points.length) - start }} aria-hidden />
      {from && col > 0 && (
        <button type="button" className={h.foldFork} style={{ left: start - 12 }} onClick={() => jumpTo(from.id)} title={`分かれ目：「${from.name}」（押すと、その記録へ移ります）`} aria-label={`分かれ目：${from.name}`}>
          <Icon path={HICON.branch} size={11} />
        </button>
      )}
      {points.map((p, k) => (
        <button key={p.id} type="button" id={`hp-${p.id}`} className={h.foldDot} style={{ left: x(k) - 9 }} aria-selected={sel === p.id} tabIndex={-1} onClick={() => selectItem(p.id)} onDoubleClick={() => lookPoint(p.id)} title={`${p.name}（${shortDate(p.createdAt)}）`} aria-label={`記録 ${p.name}・${plan.name}・${shortDate(p.createdAt)}（折りたたみ中）`} />
      ))}
      <button type="button" id={`hp-${workId}`} className={`${h.foldDot} ${h.foldWork}`} style={{ left: x(points.length) - 9 }} aria-selected={sel === workId} tabIndex={-1} onClick={() => selectItem(workId)} title={`「${plan.name}」のいまの作業`} aria-label={`${plan.name}のいまの作業（折りたたみ中）`} />
    </div>
  );
}

function HistoryMap({ head, same }: { head: HistoryHead; same: WorkSame }) {
  const sel = useHistoryView((x) => x.sel);
  const folded = useHistoryView((x) => x.folded);
  const plans = visiblePlans(head);
  const cols = laneColumns(head);
  const nFolded = plans.filter((p) => folded[p.id]).length;
  useEffect(() => {
    // 開いたときは、編集中の案のいまの作業が見えるように
    document.getElementById(`hp-${WORK}`)?.scrollIntoView({ block: 'nearest', inline: 'end' });
  }, []);
  return (
    <div className={h.mapScroll}>
      <div className={h.lanes}>
        {plans.map((plan) => {
          const points = pointsOf(head, plan.id);
          const editing = plan.id === head.editingPlanId;
          const from = plan.fromPointId ? head.points.find((p) => p.id === plan.fromPointId) : null;
          const col = cols.get(plan.id) ?? 0;
          const fold = !!folded[plan.id];
          const last = points[points.length - 1];
          return (
            <div key={plan.id} className={`${h.lane} ${editing ? h.laneEditing : ''} ${fold ? h.laneFolded : ''}`} role="group" aria-label={`${plan.name} の記録${fold ? '（折りたたみ中）' : ''}`} style={{ ['--lane' as string]: planColor(head, plan.id) }}>
              <div className={h.laneHead}>
                <button type="button" className={h.foldBtn} aria-expanded={!fold} onClick={() => hv().fold(plan.id, !fold)} title={`${fold ? '開く' : '折りたたむ'}（${plan.name}）`} aria-label={`${plan.name}を${fold ? '開く' : '折りたたむ'}`}>
                  <span aria-hidden>{fold ? '▸' : '▾'}</span>
                </button>
                <PlanDot head={head} planId={plan.id} />
                {plan.name}
                <PlanTags head={head} plan={plan} />
                <small>{originText(head, plan)}</small>
                {fold && <small className={h.foldSum}>記録 {points.length} 件{last ? `・最新「${last.name}」${shortDate(last.createdAt)}` : ''}</small>}
              </div>
              {fold ? (
                <FoldedRow head={head} plan={plan} col={col} sel={sel} />
              ) : (
              <div className={h.laneRow} style={from && col ? { marginLeft: Math.max(0, col * COL - FORK_W) } : undefined}>
                {from && (
                  <>
                    <button type="button" className={h.forkFrom} onClick={() => jumpTo(from.id)} title={`分かれ目：「${from.name}」（押すと、その記録へ移ります）`}>
                      <Icon path={HICON.branch} size={12} />
                      <span>分かれ目</span>
                      <b>{from.name}</b>
                    </button>
                    <span className={`${h.arrow} ${h.dashed}`} aria-hidden />
                  </>
                )}
                {points.map((p) => (
                  <span key={p.id} style={{ display: 'contents' }}>
                    <PointCard head={head} p={p} selected={sel === p.id} />
                    <span className={h.arrow} aria-hidden />
                  </span>
                ))}
                {editing ? <WorkCard head={head} selected={sel === WORK} same={same} /> : <PlanWorkCard head={head} plan={plan} selected={sel === planWork(plan.id)} />}
              </div>
              )}
            </div>
          );
        })}
      </div>
      <div className={h.legendBar} aria-label="見分け方">
        <span>
          <i className={h.legendBox} style={{ borderStyle: 'dashed' }} /> いまの作業
        </span>
        <span>
          <i className={h.legendBox} />
          <Icon path={HICON.flag} size={11} /> 記録
        </span>
        <span>
          <i className={h.legendBox} style={{ borderColor: 'var(--s-accent)', borderWidth: 2 }} /> 選択中
        </span>
        <span>
          <Icon path={HICON.branch} size={11} /> 分かれ目
        </span>
        <span>
          <Icon path={HICON.star} size={11} /> メイン
        </span>
        <span>
          <Icon path={HICON.pencil} size={11} /> 編集中
        </span>
        <span>
          <i className={h.legendDot} /> 折りたたみ中の記録
        </span>
        {nFolded > 0 && (
          <span>
            ・折りたたみ中 {nFolded} 案
            <button type="button" className={`${s.btn} ${h.legendBtn}`} onClick={() => hv().set({ folded: {} })}>
              すべて開く
            </button>
          </span>
        )}
      </div>
    </div>
  );
}

function HistoryList({ projectId, head, same }: { projectId: string; head: HistoryHead; same: WorkSame }) {
  const sel = useHistoryView((x) => x.sel);
  const q = useHistoryView((x) => x.q);
  const kind = useHistoryView((x) => x.kind);
  const memoOnly = useHistoryView((x) => x.memoOnly);
  const project = useStudio((x) => x.project)!;
  const page = useStudio((x) => x.page);
  const plan = editingPlan(head);
  const plans = visiblePlans(head);
  const shown = new Set(plans.map((x) => x.id));
  const points = head.points
    .filter((p) => shown.has(p.planId) && matchPoint(p, q, kind, memoOnly))
    .sort((a, b) => b.createdAt - a.createdAt);
  const pageName = (f: string) => (f === 'index.html' ? 'ホーム' : f.replace(/\.html?$/, ''));
  const planCell = (id: string) => (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
      <PlanDot head={head} planId={id} /> {head.plans.find((x) => x.id === id)?.name}
    </span>
  );
  return (
    <div className={h.tableWrap}>
      <table className={h.table}>
        <thead>
          <tr>
            <th>代表ページ</th>
            <th>名前</th>
            <th>制作案</th>
            <th>記録した日時</th>
            <th>代表</th>
            <th>ページ・画像</th>
            <th>メモ</th>
          </tr>
        </thead>
        <tbody>
          <tr aria-selected={sel === WORK} onClick={() => selectItem(WORK)} onDoubleClick={() => st().setWorkspace('editor')}>
            <td>
              <div className={h.miniThumb}>
                <WorkThumb page={page} />
              </div>
            </td>
            <td>
              <b>いまの作業</b>
              <div className={h.muted}>自動保存</div>
            </td>
            <td>
              {planCell(plan.id)}
              <div className={h.planTags}>
                <PlanTags head={head} plan={plan} />
              </div>
            </td>
            <td className={h.muted}>—</td>
            <td>{pageName(page)}</td>
            <td>
              {pageList(project).length}・{Object.keys(project.assets).length}
            </td>
            <td className={h.muted}>{workText(same)}</td>
          </tr>
          {plans
            .filter((x) => x.id !== plan.id)
            .map((x) => (
              <tr key={x.id} id={`hp-${planWork(x.id)}`} aria-selected={sel === planWork(x.id)} onClick={() => selectItem(planWork(x.id))} tabIndex={0}>
                <td>
                  <div className={h.miniThumb}>
                    <PlanWorkThumb projectId={projectId} plan={x} />
                  </div>
                </td>
                <td>
                  <b>いまの作業</b>
                  <div className={h.muted}>編集していない案</div>
                </td>
                <td>
                  {planCell(x.id)}
                  <div className={h.planTags}>
                    <PlanTags head={head} plan={x} />
                  </div>
                </td>
                <td className={h.muted}>{shortDate(x.workUpdatedAt)}</td>
                <td className={h.muted}>—</td>
                <td className={h.muted}>—</td>
                <td className={h.muted}>{originText(head, x)}</td>
              </tr>
            ))}
          {points.map((p) => (
            <tr key={p.id} id={`hp-${p.id}`} aria-selected={sel === p.id} onClick={() => selectItem(p.id)} onDoubleClick={() => lookPoint(p.id)} tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && lookPoint(p.id)}>
              <td>
                <div className={h.miniThumb}>
                  <PointThumb projectId={projectId} info={p} />
                </div>
              </td>
              <td>
                <b style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <Icon path={HICON.flag} size={12} /> {p.name}
                </b>
                {head.plans.some((x) => x.fromPointId === p.id) && <div className={h.muted}>分かれ目</div>}
              </td>
              <td>{planCell(p.planId)}</td>
              <td>{shortDate(p.createdAt)}</td>
              <td>{pageName(p.page)}</td>
              <td>
                {p.size?.pages ?? '—'}・{p.size?.assets ?? '—'}
              </td>
              <td className={p.memo ? undefined : h.muted}>{p.memo || 'メモなし'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!points.length && <div className={h.stateMsg}>条件に合う記録はありません。</div>}
    </div>
  );
}

function Empty() {
  const page = useStudio((x) => x.page);
  return (
    <div className={h.empty}>
      <div className={h.emptyThumb}>
        <WorkThumb page={page} />
      </div>
      <div className={h.emptyText}>
        <h2>まだ記録はありません</h2>
        <span>いまの作業は自動保存で守られています。あとで見比べたり戻ったりしたい区切りで、名前を付けて「今の状態を記録」します。</span>
        <ol>
          <li>最初の記録を残すすると、この制作物の履歴が始まります。</li>
          <li>いまの作業は「メインの案」になります。</li>
          <li>開いただけでは、制作物は何も変わりません。</li>
        </ol>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()}>
            <Icon path={HICON.flag} size={13} /> 最初の記録を残す
          </button>
          <QuickForkButton why={quickForkBlocked()} />
        </div>
        <span>別の見た目を気軽に試したいときは「＋ 別案を試す」。今の状態を記録しなくても、いまの作業を写した案をすぐ作れます。</span>
      </div>
    </div>
  );
}

function RightPanel({ same }: { same: WorkSame }) {
  const head = useHistoryView((x) => x.head);
  const sel = useHistoryView((x) => x.sel);
  const point = head && sel !== WORK ? head.points.find((p) => p.id === sel) ?? null : null;
  const planId = planOfSel(sel);
  const other = head && planId ? head.plans.find((p) => p.id === planId && p.id !== head.editingPlanId) ?? null : null;
  return (
    <aside className={`${m.panel} ${m.right}`} aria-label="詳細">
      {point ? <PointDetail key={point.id} head={head!} p={point} /> : other ? <PlanDetail key={other.id} head={head!} plan={other} /> : <WorkDetail head={head} same={same} />}
    </aside>
  );
}

// 案の名前とメモ（表示と変更）。ほかのタブが先に変えていたら、上書きせずに最新を見せる
function PlanText({ head, plan }: { head: HistoryHead; plan: PlanInfo }) {
  const planEdit = useHistoryView((x) => x.planEdit);
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(plan.name);
  const [memo, setMemo] = useState(plan.memo);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState({ name: plan.name, memo: plan.memo });
  const [latest, setLatest] = useState<{ name: string; memo: string } | null>(null);
  const start = () => {
    setName(plan.name);
    setMemo(plan.memo);
    setBefore({ name: plan.name, memo: plan.memo });
    setLatest(null);
    setErr('');
    setEdit(true);
  };
  useEffect(() => {
    if (planEdit !== plan.id) return;
    start();
    hv().set({ planEdit: null });
  }, [planEdit, plan.id]); // start は毎回作り直すので入れない
  const save = async () => {
    setBusy(true);
    const r = await savePlanText(plan.id, { name, memo }, before);
    setBusy(false);
    if (r) {
      setErr(r.error);
      if (r.latest) {
        setLatest(r.latest);
        setBefore(r.latest);
      }
    } else {
      setErr('');
      setLatest(null);
      setEdit(false);
    }
  };
  if (!edit)
    return (
      <>
        <h3 className={m.title} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <PlanDot head={head} planId={plan.id} /> {plan.name}
        </h3>
        {plan.memo && <span style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>{plan.memo}</span>}
        <div>
          <button type="button" className={s.btn} onClick={start}>
            案の名前とメモを変える
          </button>
        </div>
      </>
    );
  return (
    <form
      style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <label className={m.field}>
        案の名前
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={60} autoFocus />
      </label>
      <label className={m.field}>
        案のメモ
        <textarea value={memo} onChange={(e) => setMemo(e.target.value)} style={{ minHeight: 56 }} />
      </label>
      <span className={h.muted}>名前とメモだけが変わります。案の中身と記録は変わりません。</span>
      {err && (
        <div className={h.error} role="alert">
          {err}
        </div>
      )}
      {latest && (
        <div className={h.latestBox}>
          <b>いま保存されている内容</b>
          <span>名前：{latest.name}</span>
          <span style={{ whiteSpace: 'pre-wrap' }}>メモ：{latest.memo || '（なし）'}</span>
          <button
            type="button"
            className={s.btn}
            onClick={() => {
              setName(latest.name);
              setMemo(latest.memo);
            }}
          >
            入力をこの内容に戻す
          </button>
        </div>
      )}
      <div className={m.actions}>
        <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy}>
          {busy ? '保存しています…' : '変える'}
        </button>
        <button
          type="button"
          className={s.btn}
          onClick={() => {
            setEdit(false);
            setLatest(null);
            setErr('');
          }}
        >
          やめる
        </button>
      </div>
    </form>
  );
}

// 編集中ではない案のいまの作業（見るだけ。切り替えると編集できる）
function PlanDetail({ head, plan }: { head: HistoryHead; plan: PlanInfo }) {
  useStudio((x) => x.saveState);
  useStudio((x) => x.hold);
  useHistoryView((x) => x.saving);
  const base = plan.basePointId ? head.points.find((p) => p.id === plan.basePointId) : null;
  const n = pointsOf(head, plan.id).length;
  const sw = switchBlocked(plan.id);
  const arch = archiveBlocked(head, plan.id);
  const editingName = editingPlan(head).name;
  return (
    <div style={{ overflow: 'auto' }}>
      <div className={h.detailHead}>
        <Icon path={HICON.pencil} size={13} /> 案のいまの作業
        <span className={`${h.tag} ${h.ro}`}>
          <Icon path={HICON.lock} size={10} /> 編集していない案
        </span>
      </div>
      <div className={m.detail}>
        <div className={h.thumbBox}>
          <PlanWorkThumb projectId={head.projectId} plan={plan} />
        </div>
        <PlanText head={head} plan={plan} />
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
        </span>
        <dl className={m.stats}>
          <dt>分かれ目</dt>
          <dd>{originText(head, plan)}</dd>
          <dt>元にした記録</dt>
          <dd>{base ? `${base.name}（${shortDate(base.createdAt)}）` : 'なし'}</dd>
          <dt>記録</dt>
          <dd>{n} 件</dd>
          <dt>最後の作業</dt>
          <dd>{longDate(plan.workUpdatedAt)}</dd>
        </dl>
        <div className={h.btnCol}>
          <button type="button" className={`${s.btn} ${s.primary}`} disabled={!!sw} title={sw ?? `いまの「${editingName}」を保存してから、この案に切り替えます`} onClick={() => void switchToPlan(plan.id)}>
            <Icon path={HICON.pencil} size={13} /> この案に切り替えて編集する
          </button>
          {sw && <span className={h.muted}>{sw}</span>}
          <button type="button" className={s.btn} disabled={!!arch} title={arch ?? '一覧と履歴マップから隠します。記録は消えません'} onClick={() => void setPlanArchived(plan.id, true).then((e) => e && toast.warn(e))}>
            この案をしまう
          </button>
          <button type="button" className={s.btn} onClick={() => void openCompare(planWork(plan.id), WORK)} title="この案のいまの作業と、編集中の案のいまの作業を並べて見ます（見るだけ）">
            <Icon path={HICON.compare} size={13} /> 編集中の案と比較
          </button>
          <button type="button" className={s.btn} disabled={!!mainBlocked(plan.id)} title={mainBlocked(plan.id) ?? 'この案を代表の案にします。編集中の案は変わりません'} onClick={() => askMain(plan.id)}>
            <Icon path={HICON.star} size={13} /> この案をメインにする…
          </button>
        </div>
        <div className={h.explain}>
          切り替えると、いま編集している「{editingName}」の作業は自動で保存され、この案の作業と<b>元に戻す</b>の記録が出ます。切り替えても、どちらの案の中身も記録も変わりません。
        </div>
      </div>
    </div>
  );
}

function WorkDetail({ head, same }: { head: HistoryHead | null; same: WorkSame }) {
  const project = useStudio((x) => x.project)!;
  const page = useStudio((x) => x.page);
  const saveState = useStudio((x) => x.saveState);
  const plan = head ? editingPlan(head) : null;
  const base = head && plan?.basePointId ? head.points.find((p) => p.id === plan.basePointId) : null;
  useHistoryView((x) => x.saving);
  const blocked = savePointBlocked();
  return (
    <div style={{ overflow: 'auto' }}>
      <div className={h.detailHead}>
        <Icon path={HICON.pencil} size={13} /> いまの作業（自動保存）
      </div>
      <div className={m.detail}>
        <div className={h.thumbBox}>
          <WorkThumb page={page} />
        </div>
        {head && plan ? (
          <PlanText head={head} plan={plan} />
        ) : (
          <h3 className={m.title} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={h.dot} /> メインの案
          </h3>
        )}
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
        </span>
        <dl className={m.stats}>
          <dt>状態</dt>
          <dd>{SAVE_LABEL[saveState]}</dd>
          {head && plan && (
            <>
              <dt>分かれ目</dt>
              <dd>{originText(head, plan)}</dd>
            </>
          )}
          <dt>元にした記録</dt>
          <dd>{base ? `${base.name}（${shortDate(base.createdAt)}）` : 'なし'}</dd>
          <dt>{same === 'forkSame' || same === 'forkDiff' ? '分かれたときとの違い' : '記録との違い'}</dt>
          <dd>{workText(same)}</dd>
          <dt>ページ数</dt>
          <dd>{pageList(project).length} ページ</dd>
          <dt>画像数</dt>
          <dd>{Object.keys(project.assets).length} 件</dd>
        </dl>
        <div className={h.btnCol}>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()} disabled={!!blocked} title={blocked ?? undefined}>
            <Icon path={HICON.flag} size={13} /> 今の状態を記録
          </button>
          <button type="button" className={s.btn} onClick={() => st().setWorkspace('editor')}>
            <Icon path={HICON.pencil} size={13} />「ページを作る」で開く
          </button>
          {head && (() => {
            const other = head.mainPlanId !== head.editingPlanId ? head.mainPlanId : visiblePlans(head).find((x) => x.id !== head.editingPlanId)?.id;
            const latest = plan?.basePointId && head.points.some((x) => x.id === plan.basePointId) ? plan.basePointId : null;
            const ref = other && refAlive(`work:${other}`) ? `work:${other}` : latest;
            return (
              <button type="button" className={s.btn} disabled={!ref} title={ref ? (other ? 'ほかの案のいまの作業と並べて見ます（見るだけ）' : '最後の記録と並べて見ます（見るだけ）') : '比べるには、記録か、ほかの案が 1 つ以上必要です'} onClick={() => ref && void openCompare(ref, WORK)}>
                <Icon path={HICON.compare} size={13} /> {other ? 'ほかの案と比較' : '最後の記録と比較'}
              </button>
            );
          })()}
          {head && plan && head.mainPlanId !== plan.id && (
            <button type="button" className={s.btn} disabled={!!mainBlocked(plan.id)} title={mainBlocked(plan.id) ?? 'この案を代表の案にします'} onClick={() => askMain(plan.id)}>
              <Icon path={HICON.star} size={13} /> この案をメインにする…
            </button>
          )}
        </div>
        <div className={h.explain}>
          <b>自動保存</b>は作業中の内容を守るだけで、履歴マップのカードは増えません。<b>元に戻す</b>はこの案の直前の操作を戻します。あとで確認できる印を残すときは<b>今の状態を記録</b>を使います。
        </div>
      </div>
    </div>
  );
}

function PointDetail({ head, p }: { head: HistoryHead; p: PointInfo }) {
  const projectId = head.projectId;
  const plan = head.plans.find((x) => x.id === p.planId) ?? null;
  const after = pointsOf(head, p.planId).filter((x) => x.createdAt > p.createdAt).length;
  const [edit, setEdit] = useState(false);
  const [name, setName] = useState(p.name);
  const [memo, setMemo] = useState(p.memo);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState({ name: p.name, memo: p.memo }); // 編集を始めたときの値（保存先と比べる）
  const [latest, setLatest] = useState<{ name: string; memo: string } | null>(null); // 競合したときの、保存先の最新
  const project = useStudio((x) => x.project)!;
  const startEdit = () => {
    setName(p.name);
    setMemo(p.memo);
    setBefore({ name: p.name, memo: p.memo });
    setLatest(null);
    setErr('');
    setEdit(true);
  };
  const save = async () => {
    setBusy(true);
    const r = await savePointText(p.id, { name, memo }, before);
    setBusy(false);
    if (r) {
      setErr(r.error);
      if (r.latest) {
        // 最新を見たうえで押し直したときは、この最新と比べる（入力した内容は消さない）
        setLatest(r.latest);
        setBefore(r.latest);
      }
    } else {
      setErr('');
      setLatest(null);
      setEdit(false);
    }
  };
  return (
    <div style={{ overflow: 'auto' }}>
      <div className={h.detailHead}>
        <Icon path={HICON.flag} size={13} /> 記録
        <span className={`${h.tag} ${h.ro}`}>
          <Icon path={HICON.lock} size={10} /> 読み取り専用
        </span>
      </div>
      <div className={m.detail}>
        <div className={h.thumbBox}>
          <PointThumb projectId={projectId} info={p} />
        </div>
        {edit ? (
          <form
            style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <label className={m.field}>
              名前
              <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />
            </label>
            <label className={m.field}>
              メモ
              <textarea value={memo} onChange={(e) => setMemo(e.target.value)} style={{ minHeight: 60 }} />
            </label>
            <span className={h.muted}>名前とメモだけが変わります。記録の中身は変わりません。</span>
            {err && (
              <div className={h.error} role="alert">
                {err}
              </div>
            )}
            {latest && (
              <div className={h.latestBox}>
                <b>いま保存されている内容</b>
                <span>名前：{latest.name}</span>
                <span style={{ whiteSpace: 'pre-wrap' }}>メモ：{latest.memo || '（なし）'}</span>
                <button
                  type="button"
                  className={s.btn}
                  onClick={() => {
                    setName(latest.name);
                    setMemo(latest.memo);
                  }}
                >
                  入力をこの内容に戻す
                </button>
              </div>
            )}
            <div className={m.actions}>
              <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy}>
                {busy ? '保存しています…' : '変える'}
              </button>
              <button
                type="button"
                className={s.btn}
                onClick={() => {
                  setEdit(false);
                  setLatest(null);
                  setErr('');
                }}
              >
                やめる
              </button>
            </div>
          </form>
        ) : (
          <>
            <h3 className={m.title}>{p.name}</h3>
            <span className={p.memo ? undefined : h.muted} style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
              {p.memo || 'メモはありません'}
            </span>
            <div>
              <button type="button" className={s.btn} onClick={startEdit}>
                名前とメモを変える
              </button>
            </div>
          </>
        )}
        <dl className={m.stats}>
          <dt>記録した日時</dt>
          <dd>{longDate(p.createdAt)}</dd>
          <dt>制作案</dt>
          <dd style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            {plan?.name}
            <PlanTags head={head} plan={plan} />
          </dd>
          <dt>代表ページ</dt>
          <dd>{project.files[p.page] !== undefined ? pageLabel(project, p.page) : p.page}</dd>
          <dt>ページ・画像</dt>
          <dd>
            {p.size?.pages ?? '—'} ページ・{p.size?.assets ?? '—'} 件
          </dd>
          <dt>このあと</dt>
          <dd>同じ案の記録 {after} 件</dd>
        </dl>
        <div className={h.btnCol}>
          <button type="button" className={s.btn} onClick={() => lookPoint(p.id)}>
            <Icon path={HICON.eye} size={13} /> この記録を確認する（見るだけ）
          </button>
          <button type="button" className={s.btn} onClick={() => void openCompare(p.id, p.planId === head.editingPlanId ? WORK : planWork(p.planId))} title="この記録と、その案のいまの作業を並べて見ます（見るだけ）">
            <Icon path={HICON.compare} size={13} /> 「{plan?.name}」のいまの作業と比較
          </button>
          <button type="button" className={s.btn} onClick={() => hv().set({ branchFrom: p.id })} title="この記録と同じ中身で、新しい案を作ります。元の案・記録・編集中の案は変わりません">
            <Icon path={HICON.branch} size={13} /> この記録から別案を作る…
          </button>
          <button type="button" className={s.btn} onClick={() => hv().set({ branchFrom: p.id, branchMain: true })} title="この記録と同じ中身で新しい案を作り、メインにします。編集中の案は変わりません">
            <Icon path={HICON.star} size={13} /> この記録から新しい案を作ってメインにする…
          </button>
          <button type="button" className={s.btn} onClick={() => hv().set({ restoreAsk: p.id })} title={p.planId === head.editingPlanId ? '編集中の案の作業を、この記録の状態に戻します（先に確認を出します）' : `先に「${plan?.name ?? ''}」に切り替えてから、復元します`}>
            <Icon path={HICON.restore} size={13} /> この記録に復元…
          </button>
          <button type="button" className={s.btn} disabled={!!pointDeleteBlocked(head, p.id)} title={pointDeleteBlocked(head, p.id) ?? 'この記録を削除します（先に、空く容量とつなぎ直しを確かめます）'} onClick={() => hv().set({ delAsk: { kind: 'point', id: p.id } })}>
            この記録を削除…
          </button>
        </div>
      </div>
    </div>
  );
}

function HistoryStatus() {
  const head = useHistoryView((x) => x.head);
  const mode = useHistoryView((x) => x.mode);
  const sel = useHistoryView((x) => x.sel);
  const looking = useHistoryView((x) => x.looking);
  const saveState = useStudio((x) => x.saveState);
  const point = head && sel !== WORK ? head.points.find((p) => p.id === sel) : null;
  const plan = head ? editingPlan(head) : null;
  const main = head ? mainPlan(head) : null;
  const other = head && planOfSel(sel) ? head.plans.find((p) => p.id === planOfSel(sel)) : null;
  const lookP = looking && head ? head.points.find((p) => p.id === looking) : null;
  const cmp = useHistoryView((x) => x.cmp);
  const refName = (r: string) => {
    if (!head) return '';
    if (r === WORK) return `${editingPlan(head).name}・いまの作業`;
    const pl = planOfSel(r);
    if (pl) return `${head.plans.find((x) => x.id === pl)?.name ?? ''}・いまの作業`;
    return head.points.find((x) => x.id === r)?.name ?? '';
  };
  return (
    <footer className={s.status}>
      <span className={m.viewName}>
        別案と履歴・<b>{cmp ? '比較' : looking ? '確認' : mode === 'map' ? '履歴マップ' : '一覧'}</b>
      </span>
      {cmp ? (
        <span>
          A {refName(cmp.a)}　B {refName(cmp.b)}
        </span>
      ) : (
      <span aria-live="polite">
        {lookP ? `確認中：${lookP.name}（${head?.plans.find((x) => x.id === lookP.planId)?.name ?? ''}・${shortDate(lookP.createdAt)}）` : point ? `選択中：${point.name}（${head?.plans.find((x) => x.id === point.planId)?.name ?? ''}・${shortDate(point.createdAt)}）` : other ? `選択中：${other.name}のいまの作業（編集していない案）` : `選択中：${plan?.name ?? DEFAULT_PLAN_NAME}のいまの作業`}
      </span>
      )}
      {(looking || cmp) && (
        <span className={`${h.tag} ${h.ro}`}>
          <Icon path={HICON.lock} size={10} /> 読み取り専用：見ているだけで、制作物は変わりません
        </span>
      )}
      <span className={s.statusRight}>
        <span>
          <Icon path={HICON.pencil} size={11} /> 編集中：{plan?.name ?? DEFAULT_PLAN_NAME}
        </span>
        <span>
          <Icon path={HICON.star} size={11} /> メイン：{main?.name ?? DEFAULT_PLAN_NAME}
        </span>
        <span>{SAVE_LABEL[saveState]}</span>
      </span>
    </footer>
  );
}

function useHistoryShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s0 = st();
      if (s0.screen !== 'editor' || s0.workspace !== 'history' || hv().dialog || hv().branchFrom || hv().exportOpen || hv().mainAsk || hv().restoreAsk || hv().delAsk || hv().capOpen) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      // DH-U01：Web 版ではブラウザーの操作とぶつかるため、Ctrl + Shift + S はデスクトップ版だけ
      if (mod && e.shiftKey && k === 's' && isTauri()) {
        e.preventDefault();
        void openSaveDialog();
        return;
      }
      if (mod && k === 's') {
        e.preventDefault();
        void saveNow();
        return;
      }
      if (hv().cmp) return; // 比較の画面のキーは、比較の画面で扱う
      if (e.key === 'Escape' && hv().tray.length && !hv().looking) {
        e.preventDefault();
        hv().set({ tray: [] });
        return;
      }
      if (e.key === 'Escape' && hv().looking) {
        e.preventDefault();
        closeLook();
        return;
      }
      if (!typing && e.key === '/') {
        e.preventDefault();
        if (!hv().left) hv().patch({ left: true });
        hv().set({ focusSeq: hv().focusSeq + 1 });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// 2 つ選んで比較（4.8）の受け皿
function CompareTray({ head }: { head: HistoryHead | null }) {
  const tray = useHistoryView((x) => x.tray);
  if (!head || !tray.length) return null;
  const name = (r: string) => {
    if (r === WORK) return `${editingPlan(head).name}・いまの作業`;
    const pl = planOfSel(r);
    if (pl) return `${head.plans.find((x) => x.id === pl)?.name ?? ''}・いまの作業`;
    return head.points.find((x) => x.id === r)?.name ?? '';
  };
  return (
    <div className={h.ctray} role="region" aria-label="比較するもの">
      <span className={h.muted}>
        <Icon path={HICON.compare} size={13} /> 比較
      </span>
      {[0, 1].map((i) => (
        <span key={i} className={h.trayChip}>
          <span className={`${h.tag} ${h.abTag}`}>{i === 0 ? 'A' : 'B'}</span>
          {tray[i] ? name(tray[i]) : <span className={h.muted}>カードを Ctrl + クリックで選ぶ</span>}
        </span>
      ))}
      <button type="button" className={`${s.btn} ${s.primary}`} disabled={tray.length < 2} onClick={() => void openCompare(tray[0], tray[1])}>
        比較する
      </button>
      <button type="button" className={s.btn} onClick={() => hv().set({ tray: [] })}>
        やめる
      </button>
    </div>
  );
}

// 保存先の空きが少ない（使用量が 9 割を超えた）とき、その目安の文
function useLowSpace(): string | null {
  const n = useHistoryView((x) => x.head?.rev ?? 0);
  const [low, setLow] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void freeSpace().then((e) => live && setLow(e && e.usage / e.quota >= 0.9 ? `使用 ${(e.usage / 1024 / 1024).toFixed(0)} MB / ${(e.quota / 1024 / 1024).toFixed(0)} MB` : null));
    return () => {
      live = false;
    };
  }, [n]);
  return low;
}

export function HistoryWorkspace() {
  const project = useStudio((x) => x.project)!;
  const status = useHistoryView((x) => x.status);
  const reason = useHistoryView((x) => x.reason);
  const head = useHistoryView((x) => x.head);
  const mode = useHistoryView((x) => x.mode);
  const left = useHistoryView((x) => x.left);
  const right = useHistoryView((x) => x.right);
  const looking = useHistoryView((x) => x.looking);
  const stale = useHistoryView((x) => x.stale);
  const cmp = useHistoryView((x) => x.cmp);
  const same = useWorkSame(head);
  const low = useLowSpace();
  useHistoryShortcuts();
  useEffect(() => {
    void hv().load(project.id);
  }, [project.id]);
  // 地点がなくても、案が 2 つ以上あれば（「別案を試す」で作った）履歴マップに並べる
  const hasPoints = !!head && (head.points.length > 0 || head.plans.length > 1);
  const center = useMemo(() => {
    if (status === 'idle' || status === 'loading') return <div className={h.stateMsg}>履歴を読み込み中…</div>;
    if (status !== 'ready')
      return (
        <div className={h.stateMsg} role="alert">
          ⚠ {reason}
          {status === 'error' && (
            <div style={{ marginTop: 10 }}>
              <button type="button" className={s.btn} onClick={() => void hv().load(project.id, true)}>
                もう一度読み込む
              </button>
            </div>
          )}
        </div>
      );
    if (!hasPoints) return <Empty />;
    return mode === 'list' ? <HistoryList projectId={project.id} head={head!} same={same} /> : <HistoryMap head={head!} same={same} />;
  }, [status, reason, hasPoints, mode, head, project.id, same]);
  return (
    <div className={s.studio}>
      <TopBar />
      <HistoryToolBar />
      <div className={m.body}>
        {left && !cmp?.wide && <LeftPanel />}
        {cmp && status === 'ready' && head ? (
          <CompareView projectId={project.id} head={head} />
        ) : (
        <>
        <section className={h.center} aria-label="履歴">
          {low && status === 'ready' && (
            <div className={h.lowBar} role="alert">
              <span>⚠ 保存先（このブラウザー）の空きが少なくなっています（{low}）。記録の保存と、戻す前の状態を記録に残す復元は、空きが足りないと止まります。</span>
              <button type="button" className={s.btn} onClick={() => hv().set({ capOpen: true })}>
                容量の内訳を見る
              </button>
            </div>
          )}
          {stale !== null && status === 'ready' && (
            // ほかのタブで案が切り替わった：このタブの中身は古い（画面の案の名前は、このタブの中身の案のまま）
            <div className={h.staleBar} role="alert">
              <span>
                ⚠ ほかのタブ（または画面）で、編集中の案が「{stale}」に切り替わりました。この画面の「{head ? editingPlan(head).name : ''}」は古い内容のため、書き出し・切り替え・記録の保存を止めています。今の編集内容は消えていません。
              </span>
              <button type="button" className={s.btn} onClick={() => void backupWithNotice()}>
                バックアップを保存
              </button>
              <button type="button" className={s.btn} onClick={() => void reopenLatest()}>
                最新を開き直す…
              </button>
            </div>
          )}
          {center}
          {!looking && status === 'ready' && <CompareTray head={head} />}
          {looking && status === 'ready' && <PointLook key={looking} projectId={project.id} id={looking} />}
        </section>
        {right && <RightPanel same={same} />}
        </>
        )}
      </div>
      <HistoryStatus />
    </div>
  );
}
