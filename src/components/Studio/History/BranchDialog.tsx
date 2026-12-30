// この地点から別案を作るダイアログ（元の案・地点・編集中の案は変わらない。作っても切り替えない）。
// branchMain のときは「この地点から新しい案を作ってメインにする」（7 章。編集中の案は変えない）
import { useEffect, useRef, useState } from 'react';
import { editingPlan, mainPlan, pointsOf } from '../../../history/head';
import type { HistoryHead, PointInfo } from '../../../history/types';
import { useHistoryView } from '../../../store/historyView';
import { Icon } from '../../common/Fields';
import { createBranch } from './planOps';
import { PlanWork } from './MainDialog';
import { HICON, longDate, PointThumb } from './Thumbs';
import s from '../Studio.module.css';
import m from '../Map/Map.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

export function BranchDialog() {
  const head = useHistoryView((x) => x.head);
  const from = useHistoryView((x) => x.branchFrom);
  const main = useHistoryView((x) => x.branchMain);
  const p = head?.points.find((x) => x.id === from);
  if (!head || !p) return null;
  return <BranchForm key={`${p.id}:${main}`} head={head} p={p} main={main} />;
}

function BranchForm({ head, p, main }: { head: HistoryHead; p: PointInfo; main: boolean }) {
  const plan = head.plans.find((x) => x.id === p.planId);
  const editing = editingPlan(head);
  const [name, setName] = useState(`「${p.name}」からの案`);
  const [memo, setMemo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const close = () => {
    if (!busy) hv().set({ branchFrom: null, branchMain: false });
  };
  const curMain = mainPlan(head);
  const later = pointsOf(head, p.planId).filter((x) => x.createdAt > p.createdAt).length;
  const title = main ? 'この記録から新しい案を作ってメインにする' : 'この記録から別案を作る';
  useEffect(() => {
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hv().set({ branchFrom: null, branchMain: false });
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const submit = async () => {
    if (!name.trim()) return setError('案の名前を入れてください');
    setError('');
    setBusy(true);
    const err = await createBranch(p.id, { name: name.trim(), memo }, main);
    setBusy(false);
    if (err) setError(err);
    else hv().set({ branchFrom: null, branchMain: false });
  };
  return (
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className={h.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{title}</h2>
        <p className={h.dialogLead}>{main ? `記録「${p.name}」と同じ中身で新しい案を作り、それをメインの案（この制作物の代表）にします。` : `記録「${p.name}」と同じ中身で、新しい案を始めます。元の案で続けながら、別の方向を試せます。`}</p>
        <label className={m.field}>
          <b style={{ color: 'var(--s-text)' }}>新しい案の名前</b>
          <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-autofocus />
        </label>
        <label className={m.field}>
          <b style={{ color: 'var(--s-text)' }}>メモ（なくてもかまいません）</b>
          <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="この案で何を試すかなど" style={{ minHeight: 56 }} />
        </label>
        {main && (
          <div className={h.pair}>
            <figure>
              <div className={h.pairThumb}>
                <PlanWork head={head} plan={curMain} />
              </div>
              <figcaption>
                今のメイン：<b>{curMain.name}</b>（いまの作業）
              </figcaption>
            </figure>
            <span className={h.pairArrow}>→</span>
            <figure>
              <div className={h.pairThumb}>
                <PointThumb projectId={head.projectId} info={p} />
              </div>
              <figcaption>
                新しいメイン：記録「<b>{p.name}</b>」と同じ中身
              </figcaption>
            </figure>
          </div>
        )}
        <div className={h.summary}>
          <div className={h.thumbBox}>
            <PointThumb projectId={head.projectId} info={p} />
          </div>
          <dl className={m.stats} style={{ flex: 1 }}>
            <dt>元にする記録</dt>
            <dd>
              {p.name}（{longDate(p.createdAt)}）
            </dd>
            <dt>元の案</dt>
            <dd>{plan?.name}</dd>
            <dt>新しい案の中身</dt>
            <dd>この記録と同じ（ページ {p.size?.pages ?? '—'}・画像 {p.size?.assets ?? '—'} 件・「サイト全体」の情報）</dd>
          </dl>
        </div>
        <div className={h.boxes}>
          <div>
            <b>元の案と記録</b>
            {main ? `「${plan?.name ?? ''}」と、この記録のあとの記録 ${later} 件は、そのまま残ります` : '何も変わりません'}
          </div>
          {main && (
            <div>
              <b>今のメイン</b>「{curMain.name}」は、メインではない案として残ります
            </div>
          )}
          <div>
            <b>編集中の案</b>「{editing.name}」のままです。作ったあとで切り替えられます
          </div>
          <div>
            <b>元に戻す</b>新しい案の記録は、空から始まります
          </div>
        </div>
        {error && (
          <div className={h.error} role="alert">
            {error}
          </div>
        )}
        <div className={h.dialogFoot}>
          <button type="button" className={s.btn} onClick={close} disabled={busy}>
            やめる
          </button>
          <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy} data-primary>
            <Icon path={main ? HICON.star : HICON.branch} size={13} /> {busy ? '作っています…' : main ? '新しい案を作ってメインにする' : '別案を作る'}
          </button>
        </div>
      </form>
    </div>
  );
}
