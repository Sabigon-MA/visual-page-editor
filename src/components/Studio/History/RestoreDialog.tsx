// 復元の確認と進み具合（UI デザイン仕様 8 章）。
// ほかの案の地点なら、先に切り替えの案内を出す（この時点では何も変えない）。確認では、前と後のサムネイル・行・事前の確認（✓／⚠）を並べ、
// ⚠ が 1 つでもあれば押せない。進み具合は 6 つの手順を 3 列 × 2 段で出し、失敗したら「閉じる」と「もう一度」を出す
import { useCallback, useEffect, useState } from 'react';
import { pointsOf } from '../../../history/head';
import type { HistoryHead, PointInfo } from '../../../history/types';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { backupName, checkRestore, runRestore, type Check, type RestoreCheck, type RestoreResult, type Step } from './restoreOps';
import { switchBlocked, switchToPlan } from './planOps';
import { PlanWork } from './MainDialog';
import { HICON, longDate, PointThumb, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

export function RestoreDialog() {
  const head = useHistoryView((x) => x.head);
  const id = useHistoryView((x) => x.restoreAsk);
  const p = head?.points.find((x) => x.id === id);
  if (!head || !id) return null;
  if (!p)
    return (
      <Shell title="復元" onClose={() => hv().set({ restoreAsk: null })}>
        <p>この保存地点が見つかりません（ほかの画面で変わった可能性があります）。</p>
        <div className={h.dialogFoot}>
          <button type="button" className={s.btn} onClick={() => hv().set({ restoreAsk: null })}>
            閉じる
          </button>
        </div>
      </Shell>
    );
  return p.planId !== head.editingPlanId ? <SwitchGuide head={head} p={p} /> : <RestoreForm key={p.id} head={head} p={p} />;
}

function Shell({ title, onClose, children, busy }: { title: string; onClose: () => void; children: React.ReactNode; busy?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!busy) onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);
  return (
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className={`${h.dialog} ${h.dialogWide}`} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

// 8.1：対象の案が、編集中の案と違うとき
function SwitchGuide({ head, p }: { head: HistoryHead; p: PointInfo }) {
  const target = head.plans.find((x) => x.id === p.planId)!;
  const editing = head.plans.find((x) => x.id === head.editingPlanId)!;
  const [busy, setBusy] = useState(false);
  useStudio((x) => x.saveState);
  const why = switchBlocked(target.id);
  const close = useCallback(() => hv().set({ restoreAsk: null }), []);
  return (
    <Shell title={`先に「${target.name}」へ切り替えてください`} onClose={close} busy={busy}>
      <p className={h.dialogLead}>
        地点「{p.name}」は「{target.name}」の地点です。復元は、編集中の案に対して行います。先に「{target.name}」に切り替えてから、復元の確認に進みます。この時点では、まだ何も変わっていません。
      </p>
      <div className={h.pair}>
        <figure>
          <div className={h.pairThumb}>
            <WorkThumb />
          </div>
          <figcaption>
            いま編集中：<b>{editing.name}</b>
          </figcaption>
        </figure>
        <span className={h.pairArrow}>→</span>
        <figure>
          <div className={h.pairThumb}>
            <PlanWork head={head} plan={target} />
          </div>
          <figcaption>
            切り替える先：<b>{target.name}</b>
          </figcaption>
        </figure>
      </div>
      <div className={h.explain}>切り替えても、どちらの案の作業と「元に戻す」の記録も、案ごとに残ります。</div>
      {why && <div className={h.error}>{why}</div>}
      <div className={h.dialogFoot}>
        <button type="button" className={s.btn} onClick={close} disabled={busy}>
          やめる
        </button>
        <button
          type="button"
          className={`${s.btn} ${s.primary}`}
          disabled={busy || !!why}
          onClick={async () => {
            setBusy(true);
            const ok = await switchToPlan(target.id);
            setBusy(false);
            if (!ok) return;
            // 切り替えたあとは、同じダイアログで復元の確認を出す（restoreAsk はそのまま）
          }}
          data-primary
        >
          <Icon path={HICON.pencil} size={13} /> {busy ? '切り替えています…' : `「${target.name}」に切り替えて続ける`}
        </button>
      </div>
    </Shell>
  );
}

const STEPS: { id: Step; label: string }[] = [
  { id: 'save', label: '保存の状態を確かめる' },
  { id: 'assets', label: '必要な素材を確かめる' },
  { id: 'space', label: '保存容量を確かめる' },
  { id: 'backup', label: 'いまの状態を退避する' },
  { id: 'restore', label: '復元して保存する' },
  { id: 'done', label: '完了' },
];

function CheckRow({ c, label }: { c: Check | null; label: string }) {
  const mark = !c ? '…' : c.state === 'ok' ? '✓' : c.state === 'unknown' ? '？' : c.state === 'wait' ? '…' : '⚠';
  return (
    <li data-state={c?.state ?? 'wait'}>
      <b aria-hidden>{mark}</b>
      <span>
        <b>{label}</b>
        <br />
        <span className={h.muted}>{c ? c.text : '確かめています…'}</span>
      </span>
    </li>
  );
}

function RestoreForm({ head, p }: { head: HistoryHead; p: PointInfo }) {
  const plan = head.plans.find((x) => x.id === p.planId)!;
  const main = head.plans.find((x) => x.id === head.mainPlanId)!;
  const later = pointsOf(head, p.planId).filter((x) => x.createdAt > p.createdAt).length;
  const saveState = useStudio((x) => x.saveState);
  const [check, setCheck] = useState<RestoreCheck | { error: string } | null>(null);
  const [phase, setPhase] = useState<'confirm' | 'run' | 'done' | 'fail'>('confirm');
  const [steps, setSteps] = useState<Partial<Record<Step, 'run' | 'ok' | 'skip' | 'fail'>>>({});
  const [result, setResult] = useState<RestoreResult | null>(null);
  const busy = phase === 'run';
  const close = useCallback(() => !busy && hv().set({ restoreAsk: null }), [busy]);
  // 確認を開いたとき・自動保存の状態が変わったとき（保存の途中なら、終わったら確かめ直す）
  useEffect(() => {
    if (phase !== 'confirm') return;
    let live = true;
    setCheck(null);
    void checkRestore(p.id).then((c) => live && setCheck(c));
    return () => {
      live = false;
    };
  }, [p.id, saveState, phase]);
  const ok = check && !('error' in check) ? check : null;
  const blocked = !ok || [ok.save, ok.assets, ok.space].some((c) => c.state === 'warn' || c.state === 'wait');
  const start = async () => {
    setPhase('run');
    setSteps({});
    setResult(null);
    let cur: Step | null = null;
    const r = await runRestore(p.id, (st, skipped) => {
      // 前の手順を「済み」にする（更新は後でまとめて行われるので、いまの値を取っておく）
      const prev = cur;
      setSteps((x) => ({ ...x, ...(prev ? { [prev]: x[prev] === 'skip' ? 'skip' : 'ok' } : {}), [st]: skipped ? 'skip' : st === 'done' ? 'ok' : 'run' }));
      cur = st;
    });
    if (!r.ok) setSteps((x) => ({ ...x, [r.step]: 'fail' }));
    setResult(r);
    setPhase(r.ok ? 'done' : 'fail');
  };
  const bkName = backupName(p.name);
  return (
    <Shell title={`地点「${p.name}」に復元する`} onClose={close} busy={busy}>
      {phase === 'confirm' ? (
        <>
          <p className={h.dialogLead}>いま編集中の「{plan.name}」の作業を、この地点の状態に戻します。ほかの案と地点は変わりません。</p>
          <div className={h.pair}>
            <figure>
              <div className={h.pairThumb}>
                <WorkThumb page={p.page} />
              </div>
              <figcaption>
                前：<b>いまの作業</b>
              </figcaption>
            </figure>
            <span className={h.pairArrow}>→</span>
            <figure>
              <div className={h.pairThumb}>
                <PointThumb projectId={head.projectId} info={p} />
              </div>
              <figcaption>
                後：<b>{p.name}</b>（{longDate(p.createdAt)}）
              </figcaption>
            </figure>
          </div>
          <dl className={h.info}>
            <dt>復元する案</dt>
            <dd>
              {plan.name}
              <span className={`${h.tag} ${h.editing}`}>編集中</span>
              {plan.id === head.mainPlanId && (
                <span className={`${h.tag} ${h.main}`}>
                  <Icon path={HICON.star} size={10} /> メイン
                </span>
              )}
            </dd>
            <dt>戻す先</dt>
            <dd>
              {p.name}（{longDate(p.createdAt)}）
            </dd>
            <dt>退避</dt>
            <dd>{!ok ? '確かめています…' : ok.backup.need ? `する（「${bkName}」として残します）。${ok.backup.reason}` : `しない（${ok.backup.reason}）`}</dd>
            <dt>残る地点</dt>
            <dd>
              すべての地点が残ります（この地点のあとの地点 {later} 件も残ります）。{ok?.backup.need ? '退避で 1 件増えます' : ''}
            </dd>
            <dt>ほかの案</dt>
            <dd>変わりません。メインの案は「{main.name}」です</dd>
            {plan.id === head.mainPlanId && (
              <>
                <dt>メイン</dt>
                <dd className={h.warnText}>この案はメインです。メインの中身も戻ります</dd>
              </>
            )}
            <dt>元に戻す</dt>
            <dd>この案の「元に戻す・やり直す」の記録はリセットされます。復元の前に戻るときは、退避の地点から復元します</dd>
          </dl>
          {check && 'error' in check ? (
            <div className={h.error} role="alert">
              {check.error}
            </div>
          ) : (
            <ul className={h.checks} aria-label="事前の確認">
              <CheckRow c={ok?.save ?? null} label="最新の変更が自動保存済みか" />
              <CheckRow c={ok?.assets ?? null} label="素材がそろっているか" />
              <CheckRow c={ok?.space ?? null} label="退避と復元に必要な空きがあるか" />
            </ul>
          )}
          <div className={h.dialogFoot}>
            <button type="button" className={s.btn} onClick={close}>
              やめる
            </button>
            {ok?.space.state === 'warn' && (
              <button type="button" className={s.btn} onClick={() => hv().set({ restoreAsk: null, capOpen: true })}>
                容量の内訳を見る
              </button>
            )}
            <button type="button" className={`${s.btn} ${s.primary}`} disabled={blocked} onClick={() => void start()} title={blocked ? '⚠ の項目があるため、復元できません' : undefined} data-primary>
              <Icon path={HICON.restore} size={13} /> この地点に復元する
            </button>
          </div>
        </>
      ) : (
        <>
          {result && (
            <div className={result.ok ? h.okBox : h.error} role="alert" ref={(el) => el?.scrollIntoView({ block: 'nearest' })}>
              {result.ok ? `地点「${p.name}」に戻しました。${result.backup ? `戻す前の作業は「${result.backup.name}」に退避しています。` : ''}この案の元に戻す・やり直すの記録は空になりました。` : result.message}
            </div>
          )}
          <ol className={h.steps} aria-label="復元の手順">
            {STEPS.map((x, i) => {
              const st = steps[x.id];
              return (
                <li key={x.id} data-state={st ?? 'wait'}>
                  <b>{st === 'ok' ? '✓' : st === 'fail' ? '⚠' : st === 'run' ? '…' : i + 1}</b>
                  <span>{x.id === 'backup' && st === 'skip' ? '退避（不要）' : x.label}</span>
                </li>
              );
            })}
          </ol>
          <div className={h.dialogFoot}>
            {phase === 'fail' && result && !result.ok && result.quota && (
              <button type="button" className={s.btn} onClick={() => hv().set({ restoreAsk: null, capOpen: true })}>
                容量の内訳を見る
              </button>
            )}
            {phase === 'done' && result?.ok && result.backup && (
              <button type="button" className={s.btn} onClick={() => hv().set({ restoreAsk: null, sel: result.backup!.id })}>
                退避を確認
              </button>
            )}
            {phase === 'fail' && (
              <button type="button" className={s.btn} onClick={() => setPhase('confirm')}>
                もう一度
              </button>
            )}
            <button type="button" className={`${s.btn} ${phase === 'done' ? s.primary : ''}`} onClick={() => hv().set({ restoreAsk: null })} disabled={busy}>
              閉じる
            </button>
          </div>
        </>
      )}
    </Shell>
  );
}
