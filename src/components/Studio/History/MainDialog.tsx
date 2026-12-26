// 「この案をメインにする」の確認（7 章）。今のメインと新しいメインの、いまの作業を左右に並べる
import { useEffect, useState } from 'react';
import type { HistoryHead, PlanInfo } from '../../../history/types';
import { useHistoryView, type MainAsk } from '../../../store/historyView';
import { Icon } from '../../common/Fields';
import { makeMain } from './adoptOps';
import { HICON, PlanWorkThumb, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

export function PlanWork({ head, plan }: { head: HistoryHead; plan: PlanInfo }) {
  return plan.id === head.editingPlanId ? <WorkThumb /> : <PlanWorkThumb projectId={head.projectId} plan={plan} />;
}

export function MainDialog() {
  const head = useHistoryView((x) => x.head);
  const ask = useHistoryView((x) => x.mainAsk);
  if (!head || !ask) return null;
  const plan = head.plans.find((p) => p.id === ask.planId);
  if (!plan) return null;
  return <MainForm key={ask.planId} head={head} ask={ask} plan={plan} />;
}

function MainForm({ head, ask, plan }: { head: HistoryHead; ask: MainAsk; plan: PlanInfo }) {
  const main = head.plans.find((p) => p.id === head.mainPlanId)!;
  const editing = head.plans.find((p) => p.id === head.editingPlanId)!;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const close = () => !busy && hv().set({ mainAsk: null });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hv().set({ mainAsk: null });
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const submit = async () => {
    setBusy(true);
    setError('');
    const err = await makeMain(ask);
    setBusy(false);
    if (err) setError(err);
    else hv().set({ mainAsk: null });
  };
  return (
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className={`${h.dialog} ${h.dialogWide}`} role="dialog" aria-modal="true" aria-label={`「${plan.name}」をメインにする`}>
        <h2>「{plan.name}」をメインの案にする</h2>
        <p className={h.dialogLead}>メインは、この制作物の代表の案です。通常の書き出しでは、はじめにメインの案が選ばれます。</p>
        <div className={h.pair}>
          <figure>
            <div className={h.pairThumb}>
              <PlanWork head={head} plan={main} />
            </div>
            <figcaption>
              今のメイン：<b>{main.name}</b>（いまの作業）
            </figcaption>
          </figure>
          <span className={h.pairArrow}>→</span>
          <figure>
            <div className={h.pairThumb}>
              <PlanWork head={head} plan={plan} />
            </div>
            <figcaption>
              新しいメイン：<b>{plan.name}</b>（いまの作業。確かめた中身のまま）
            </figcaption>
          </figure>
        </div>
        <div className={h.boxes} style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
          <div>
            <b>元の案は消えません</b>「{main.name}」は、メインではない案として残ります
          </div>
          <div>
            <b>保存地点は変わりません</b>どの案の地点も、そのまま残ります
          </div>
          <div>
            <b>案の全体を採用します</b>ページ・CSS・素材・サイト構成の情報をまとめて、メインにします
          </div>
          <div>
            <b>編集中の案はそのまま</b>「{editing.name}」の編集を続けられます（切り替えは別の操作です）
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
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void submit()} disabled={busy} data-primary>
            <Icon path={HICON.star} size={13} /> {busy ? 'メインにしています…' : 'メインにする'}
          </button>
        </div>
      </div>
    </div>
  );
}
