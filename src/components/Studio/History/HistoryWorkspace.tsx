// History（保存地点・制作案）。上部は Editor・Map と共通。配置は Map と同じ（左：制作案・探す・使用容量／中央：履歴マップ・一覧／右：詳細）。
// 段階 6-4：保存地点の保存・名前とメモ・確認（読み取り専用）。分ける・切り替え・比較・復元は、このあとの段階（画面では「開発中」）
import { useEffect, useMemo, useRef, useState } from 'react';
import { pageLabel, pageList } from '../../../doc/types';
import { editingPlan, mainPlan, pointsOf } from '../../../history/head';
import { prepareSnapshot } from '../../../history/snapshot';
import type { HistoryHead, PlanInfo, PointInfo } from '../../../history/types';
import { isTauri } from '@tauri-apps/api/core';
import { useHistoryView, WORK, type PointKindFilter } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { TopBar } from '../Editor';
import { saveNow } from '../saveUi';
import { closeLook, lookPoint, openSaveDialog, savePointBlocked, savePointText, selectItem } from './ops';
import { PointLook } from './PointLook';
import { HICON, longDate, PointThumb, shortDate, WorkThumb } from './Thumbs';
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
type WorkSame = 'same' | 'diff' | 'unknown' | 'none';
function useWorkSame(head: HistoryHead | null): WorkSame {
  const project = useStudio((x) => x.project);
  const base = head ? head.points.find((p) => p.id === editingPlan(head).basePointId) ?? null : null;
  const [r, setR] = useState<{ key: unknown; v: WorkSame }>({ key: null, v: 'unknown' });
  useEffect(() => {
    if (!project || !base) return;
    let live = true;
    const t = setTimeout(() => {
      prepareSnapshot(project).then(
        (x) => live && setR({ key: project, v: x.fp === base.fp ? 'same' : 'diff' }),
        () => live && setR({ key: project, v: 'unknown' }),
      );
    }, 400);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [project, base]);
  if (!base) return 'none';
  return r.key === project ? r.v : 'unknown';
}

const workText = (w: WorkSame) => (w === 'same' ? '最新の地点と同じ' : w === 'diff' ? '地点に残していない変更あり' : w === 'none' ? '地点を保存すると履歴が始まります' : '確かめています…');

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
  return (
    <div className={m.tools}>
      <button type="button" className={s.iconBtn} aria-pressed={left} onClick={() => hv().patch({ left: !left })} title="制作案・探す・使用容量（左のパネル）を開く・閉じる" aria-label="左のパネルを開く・閉じる">
        <Icon path={HICON.panelLeft} size={16} />
      </button>
      <div className={m.tabs} role="group" aria-label="表示">
        <button type="button" className={m.tab} aria-pressed={mode === 'map' && !looking} onClick={() => { closeLook(); hv().patch({ mode: 'map' }); }}>
          <Icon path={HICON.map} size={14} /> 履歴マップ
        </button>
        <button type="button" className={m.tab} aria-pressed={mode === 'list' && !looking} onClick={() => { closeLook(); hv().patch({ mode: 'list' }); }}>
          <Icon path={HICON.list} size={14} /> 一覧
        </button>
        <button type="button" className={m.tab} disabled title="比較は、このあとの段階で使えるようになります（開発中）">
          <Icon path={HICON.compare} size={14} /> 比較（開発中）
        </button>
      </div>
      <span className={m.vsep} />
      <span className={h.muted}>{looking ? '過去の地点を確認しています（読み取り専用）' : mode === 'map' ? '左から右へ時間が流れます。カードを押すと詳しい情報、2 回押すと確認' : '新しい順に並びます。行を押すと詳しい情報'}</span>
      <span className={m.grow} />
      <button type="button" className={s.iconBtn} aria-pressed={right} onClick={() => hv().patch({ right: !right })} title="詳細（右のパネル）を開く・閉じる" aria-label="右のパネルを開く・閉じる">
        <Icon path={HICON.panelRight} size={16} />
      </button>
    </div>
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
  const plan = head ? editingPlan(head) : null;
  const points = head ? pointsOf(head, head.editingPlanId) : [];
  const filtering = !!q.trim() || kind !== 'all' || memoOnly;
  const found = points.filter((p) => matchPoint(p, q, kind, memoOnly)).reverse();
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="制作案と保存地点">
      <div className={m.panelHead}>
        制作案 <span className={m.n}>1 案</span>
      </div>
      <div style={{ padding: '0 12px 12px' }}>
        <div className={h.planCard}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={h.dot} />
            <b>{plan?.name ?? 'メインの案'}</b>
            <span className={m.grow} />
            <button type="button" className={s.iconBtn} disabled title="案のメニュー（しまう・名前を変えるなど）は、次の段階で使えるようになります（開発中）" aria-label="案のメニュー（開発中）">
              ⋯
            </button>
          </span>
          <span className={h.planTags}>
            <PlanTags head={head} plan={plan} />
            {head ? `保存地点 ${points.length} 件・最初の案` : '保存地点 0 件・地点を保存すると履歴が始まります'}
          </span>
        </div>
      </div>
      {points.length > 0 && (
        <div className={h.leftSec} style={{ flex: 1, minHeight: 0, overflow: 'auto' }}>
          <h3>
            保存地点を探す <span>{points.length} 件</span>
          </h3>
          <label className={h.searchBox}>
            <Icon path="<circle cx='7' cy='7' r='4.5'/><path d='M10.5 10.5 14 14'/>" size={14} />
            <input ref={inputRef} value={q} onChange={(e) => hv().set({ q: e.target.value })} placeholder="名前・メモで探す（/）" aria-label="保存地点を名前・メモで探す" />
          </label>
          <div>
            <div className={h.muted} style={{ marginBottom: 4 }}>
              種類
            </div>
            <div className={`${m.seg} ${h.kindSeg}`} role="group" aria-label="種類">
              {(
                [
                  ['all', 'すべて'],
                  ['normal', '名前を付けた地点'],
                  ['backup', '復元前の退避'],
                ] as [PointKindFilter, string][]
              ).map(([k, label]) => (
                <button key={k} type="button" aria-pressed={kind === k} onClick={() => hv().set({ kind: k })}>
                  {label}
                </button>
              ))}
            </div>
          </div>
          <label className={h.check}>
            <input type="checkbox" checked={memoOnly} onChange={(e) => hv().set({ memoOnly: e.target.checked })} /> メモがある地点だけ
          </label>
          {filtering ? (
            <div className={h.found} role="listbox" aria-label={`見つかった地点 ${found.length} 件`}>
              <span className={h.muted}>{found.length ? `${found.length} 件見つかりました` : '見つかりませんでした'}</span>
              {found.map((p) => (
                <button key={p.id} type="button" role="option" aria-selected={sel === p.id} onClick={() => jumpTo(p.id)}>
                  <b>{p.name}</b>
                  <small>
                    {shortDate(p.createdAt)}
                    {p.memo ? `・${p.memo.slice(0, 30)}` : ''}
                  </small>
                </button>
              ))}
            </div>
          ) : (
            <span className={h.muted}>探すと結果が下に並び、押すとその地点へ移ります</span>
          )}
        </div>
      )}
      <Capacity head={head} />
    </aside>
  );
}

function jumpTo(id: string) {
  selectItem(id);
  requestAnimationFrame(() => document.getElementById(`hp-${id}`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' }));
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
        このブラウザーの PageEdit 全体の使用量です。保存地点の文字 約 {Math.max(text ? 1 : 0, Math.round(text / 1024))} KB（同じ画像は 1 つだけ保存）
      </span>
      <button type="button" className={s.btn} disabled title="容量の内訳の画面は、このあとの段階で使えるようになります（開発中）">
        容量の内訳を見る（開発中）
      </button>
    </div>
  );
}

function PointCard({ projectId, p, selected }: { projectId: string; p: PointInfo; selected: boolean }) {
  return (
    <button
      type="button"
      id={`hp-${p.id}`}
      className={h.pcard}
      aria-selected={selected}
      onClick={() => selectItem(p.id)}
      onDoubleClick={() => lookPoint(p.id)}
      onKeyDown={(e) => e.key === 'Enter' && e.shiftKey && lookPoint(p.id)}
      title={`${p.name}（${longDate(p.createdAt)}）${p.memo ? `\n${p.memo}` : ''}\n2 回押すと確認（見るだけ）`}
    >
      <div className={h.pcardThumb}>
        <PointThumb projectId={projectId} info={p} />
        {selected && <span className={`${h.tag} ${h.selTag}`}>● 選択中</span>}
      </div>
      <div className={h.pcardInfo}>
        <span className={h.pcardName}>
          <span className={h.dot} />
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
    <button type="button" id={`hp-${WORK}`} className={`${h.pcard} ${h.work}`} aria-selected={selected} onClick={() => selectItem(WORK)} onDoubleClick={() => st().setWorkspace('editor')} title="いまの作業（自動保存）。2 回押すと Editor で開きます">
      <div className={h.pcardThumb}>
        <WorkThumb page={page} />
        {selected && <span className={`${h.tag} ${h.selTag}`}>● 選択中</span>}
      </div>
      <div className={h.pcardInfo}>
        <span className={h.pcardName}>
          <span className={h.dot} />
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

function HistoryMap({ projectId, head, same }: { projectId: string; head: HistoryHead; same: WorkSame }) {
  const sel = useHistoryView((x) => x.sel);
  const plan = editingPlan(head);
  const points = pointsOf(head, plan.id);
  useEffect(() => {
    // 開いたときは、いまの作業（右端）が見えるように
    document.getElementById(`hp-${WORK}`)?.scrollIntoView({ block: 'nearest', inline: 'end' });
  }, []);
  return (
    <div className={h.mapScroll}>
      <div className={h.lane} role="group" aria-label={`${plan.name} の保存地点`}>
        <div className={h.laneHead}>
          <span className={h.dot} />
          {plan.name}
          <PlanTags head={head} plan={plan} />
          <small>最初の案</small>
        </div>
        <div className={h.laneRow}>
          {points.map((p) => (
            <span key={p.id} style={{ display: 'contents' }}>
              <PointCard projectId={projectId} p={p} selected={sel === p.id} />
              <span className={h.arrow} aria-hidden />
            </span>
          ))}
          <WorkCard head={head} selected={sel === WORK} same={same} />
        </div>
      </div>
      <div className={h.legendBar} aria-label="見分け方">
        <span>
          <i className={h.legendBox} style={{ borderStyle: 'dashed' }} /> いまの作業
        </span>
        <span>
          <i className={h.legendBox} />
          <Icon path={HICON.flag} size={11} /> 保存地点
        </span>
        <span>
          <i className={h.legendBox} style={{ borderColor: 'var(--s-accent)', borderWidth: 2 }} /> 選択中
        </span>
        <span>
          <Icon path={HICON.star} size={11} /> メイン
        </span>
        <span>
          <Icon path={HICON.pencil} size={11} /> 編集中
        </span>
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
  const points = pointsOf(head, plan.id)
    .filter((p) => matchPoint(p, q, kind, memoOnly))
    .reverse();
  const pageName = (f: string) => (f === 'index.html' ? 'ホーム' : f.replace(/\.html?$/, ''));
  const planCell = (
    <>
      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
        <span className={h.dot} /> {plan.name}
      </span>
    </>
  );
  return (
    <div className={h.tableWrap}>
      <table className={h.table}>
        <thead>
          <tr>
            <th>代表ページ</th>
            <th>名前</th>
            <th>制作案</th>
            <th>保存日時</th>
            <th>代表</th>
            <th>ページ・素材</th>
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
              {planCell}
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
              </td>
              <td>{planCell}</td>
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
      {!points.length && <div className={h.stateMsg}>条件に合う保存地点はありません。</div>}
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
        <h2>まだ保存地点はありません</h2>
        <span>いまの作業は自動保存で守られています。あとで見比べたり戻ったりしたい区切りで、名前を付けて「地点を保存」します。</span>
        <ol>
          <li>最初の地点を保存すると、この制作物の履歴が始まります。</li>
          <li>いまの作業は「メインの案」になります。</li>
          <li>開いただけでは、制作物は何も変わりません。</li>
        </ol>
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()}>
          <Icon path={HICON.flag} size={13} /> 最初の地点を保存
        </button>
      </div>
    </div>
  );
}

function RightPanel({ same }: { same: WorkSame }) {
  const head = useHistoryView((x) => x.head);
  const sel = useHistoryView((x) => x.sel);
  const point = head && sel !== WORK ? head.points.find((p) => p.id === sel) ?? null : null;
  return <aside className={`${m.panel} ${m.right}`} aria-label="詳細">{point ? <PointDetail key={point.id} head={head!} p={point} /> : <WorkDetail head={head} same={same} />}</aside>;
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
        <h3 className={m.title} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span className={h.dot} /> {plan?.name ?? 'メインの案'}
        </h3>
        <span className={h.planTags}>
          <PlanTags head={head} plan={plan} />
        </span>
        <dl className={m.stats}>
          <dt>状態</dt>
          <dd>{SAVE_LABEL[saveState]}</dd>
          <dt>元にした地点</dt>
          <dd>{base ? `${base.name}（${shortDate(base.createdAt)}）` : 'なし'}</dd>
          <dt>地点との違い</dt>
          <dd>{workText(same)}</dd>
          <dt>ページ数</dt>
          <dd>{pageList(project).length} ページ</dd>
          <dt>素材数</dt>
          <dd>{Object.keys(project.assets).length} 件</dd>
        </dl>
        <div className={h.btnCol}>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()} disabled={!!blocked} title={blocked ?? undefined}>
            <Icon path={HICON.flag} size={13} /> 地点を保存
          </button>
          <button type="button" className={s.btn} onClick={() => st().setWorkspace('editor')}>
            <Icon path={HICON.pencil} size={13} /> Editor で開く
          </button>
          <button type="button" className={s.btn} disabled title="比較は、このあとの段階で使えるようになります（開発中）">
            <Icon path={HICON.compare} size={13} /> ほかの案と比較（開発中）
          </button>
        </div>
        <div className={h.explain}>
          <b>自動保存</b>は作業中の内容を守るだけで、履歴マップのカードは増えません。<b>元に戻す</b>はこの案の直前の操作を戻します。あとで確認できる印を残すときは<b>地点を保存</b>を使います。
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
        <Icon path={HICON.flag} size={13} /> 保存地点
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
            <span className={h.muted}>名前とメモだけが変わります。地点の中身は変わりません。</span>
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
          <dt>保存日時</dt>
          <dd>{longDate(p.createdAt)}</dd>
          <dt>制作案</dt>
          <dd style={{ display: 'flex', flexWrap: 'wrap', gap: 4, alignItems: 'center' }}>
            {plan?.name}
            <PlanTags head={head} plan={plan} />
          </dd>
          <dt>代表ページ</dt>
          <dd>{project.files[p.page] !== undefined ? pageLabel(project, p.page) : p.page}</dd>
          <dt>ページ・素材</dt>
          <dd>
            {p.size?.pages ?? '—'} ページ・{p.size?.assets ?? '—'} 件
          </dd>
          <dt>このあと</dt>
          <dd>同じ案の地点 {after} 件</dd>
        </dl>
        <div className={h.btnCol}>
          <button type="button" className={s.btn} onClick={() => lookPoint(p.id)}>
            <Icon path={HICON.eye} size={13} /> この地点を確認する（見るだけ）
          </button>
          <button type="button" className={s.btn} disabled title="比較は、このあとの段階で使えるようになります（開発中）">
            <Icon path={HICON.compare} size={13} /> 「{plan?.name}」のいまの作業と比較（開発中）
          </button>
          <button type="button" className={s.btn} disabled title="別案は、次の段階で作れるようになります（開発中）">
            <Icon path={HICON.branch} size={13} /> この地点から別案を作る…（開発中）
          </button>
          <button type="button" className={s.btn} disabled title="メインの変更は、このあとの段階で使えるようになります（開発中）">
            <Icon path={HICON.star} size={13} /> この地点から新しい案を作ってメインにする…（開発中）
          </button>
          <button type="button" className={s.btn} disabled title="復元は、このあとの段階で使えるようになります（開発中）">
            <Icon path={HICON.restore} size={13} /> この地点に復元…（開発中）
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
  const lookP = looking && head ? head.points.find((p) => p.id === looking) : null;
  return (
    <footer className={s.status}>
      <span className={m.viewName}>
        History・<b>{looking ? '確認' : mode === 'map' ? '履歴マップ' : '一覧'}</b>
      </span>
      <span aria-live="polite">
        {lookP ? `確認中：${lookP.name}（${plan?.name ?? ''}・${shortDate(lookP.createdAt)}）` : point ? `選択中：${point.name}（${shortDate(point.createdAt)}）` : `選択中：${plan?.name ?? 'メインの案'}のいまの作業`}
      </span>
      {looking && (
        <span className={`${h.tag} ${h.ro}`}>
          <Icon path={HICON.lock} size={10} /> 読み取り専用：見ているだけで、制作物は変わりません
        </span>
      )}
      <span className={s.statusRight}>
        <span>
          <Icon path={HICON.pencil} size={11} /> 編集中：{plan?.name ?? 'メインの案'}
        </span>
        <span>
          <Icon path={HICON.star} size={11} /> メイン：{main?.name ?? 'メインの案'}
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
      if (s0.screen !== 'editor' || s0.workspace !== 'history' || hv().dialog) return;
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

export function HistoryWorkspace() {
  const project = useStudio((x) => x.project)!;
  const status = useHistoryView((x) => x.status);
  const reason = useHistoryView((x) => x.reason);
  const head = useHistoryView((x) => x.head);
  const mode = useHistoryView((x) => x.mode);
  const left = useHistoryView((x) => x.left);
  const right = useHistoryView((x) => x.right);
  const looking = useHistoryView((x) => x.looking);
  const same = useWorkSame(head);
  useHistoryShortcuts();
  useEffect(() => {
    void hv().load(project.id);
  }, [project.id]);
  const hasPoints = !!head && head.points.length > 0;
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
    return mode === 'list' ? <HistoryList projectId={project.id} head={head!} same={same} /> : <HistoryMap projectId={project.id} head={head!} same={same} />;
  }, [status, reason, hasPoints, mode, head, project.id, same]);
  return (
    <div className={s.studio}>
      <TopBar />
      <HistoryToolBar />
      <div className={m.body}>
        {left && <LeftPanel />}
        <section className={h.center} aria-label="履歴">
          {center}
          {looking && status === 'ready' && <PointLook key={looking} projectId={project.id} id={looking} />}
        </section>
        {right && <RightPanel same={same} />}
      </div>
      <HistoryStatus />
    </div>
  );
}
