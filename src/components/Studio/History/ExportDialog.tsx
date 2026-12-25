// 書き出す案を選ぶダイアログ（案が 2 つ以上あるとき）。はじめはメインの案を選ぶ。
// 選んだ案のファイルと、その案で使っている素材だけを zip にする（履歴は入れない）
import { useEffect, useState } from 'react';
import { mainPlan } from '../../../history/head';
import type { HistoryHead } from '../../../history/types';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { toast } from '../../common/Toast';
import { exportPlan } from '../actions';
import { HICON, planColor, PlanWorkThumb, shortDate, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

export function ExportDialog() {
  const head = useHistoryView((x) => x.head);
  if (!head) return null;
  return <ExportForm head={head} />;
}

const fileName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_') || 'site';

function ExportForm({ head }: { head: HistoryHead }) {
  const project = useStudio((x) => x.project)!;
  const page = useStudio((x) => x.page);
  const plans = head.plans.filter((p) => !p.archived);
  const [sel, setSel] = useState(mainPlan(head).id);
  const [busy, setBusy] = useState(false);
  const close = () => !busy && hv().set({ exportOpen: false });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hv().set({ exportOpen: false });
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const chosen = head.plans.find((p) => p.id === sel)!;
  const file = `${fileName(project.name + (sel === head.mainPlanId ? '' : `-${chosen.name}`))}.zip`;
  // 壊れた素材の確認などのダイアログと重ならないように、先に閉じてから書き出す
  const submit = async () => {
    setBusy(true);
    hv().set({ exportOpen: false });
    const err = await exportPlan(sel);
    if (err) toast(err);
  };
  const archived = head.plans.length - plans.length;
  return (
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className={`${h.dialog} ${h.exportDialog}`}
        role="dialog"
        aria-modal="true"
        aria-label="書き出す案を選ぶ"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>書き出す案を選ぶ</h2>
        <p className={h.dialogLead}>選んだ案のファイル（HTML・CSS・JS）と、その案で使っている素材だけを zip にします。保存地点などの履歴は入りません。</p>
        <div className={h.exportList} role="radiogroup" aria-label="書き出す案">
          {plans.map((p) => {
            const editing = p.id === head.editingPlanId;
            const main = p.id === head.mainPlanId;
            return (
              <label key={p.id} className={h.exportCard} data-checked={sel === p.id || undefined}>
                <input type="radio" name="plan" checked={sel === p.id} onChange={() => setSel(p.id)} />
                <div className={h.exportThumb}>{editing ? <WorkThumb page={page} /> : <PlanWorkThumb projectId={head.projectId} plan={p} />}</div>
                <span className={h.exportInfo}>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span className={h.dot} style={{ background: planColor(head, p.id) }} />
                    <b>{p.name}</b>
                  </span>
                  <span className={h.planTags}>
                    {main && (
                      <span className={`${h.tag} ${h.main}`}>
                        <Icon path={HICON.star} size={10} /> メイン
                      </span>
                    )}
                    {editing && (
                      <span className={`${h.tag} ${h.editing}`}>
                        <Icon path={HICON.pencil} size={10} /> 編集中
                      </span>
                    )}
                  </span>
                  <small className={h.muted}>{editing ? '画面の最新（保存していない変更も入ります）' : `保存してある作業（${shortDate(p.workUpdatedAt)}）。切り替えなくても書き出せます`}</small>
                </span>
              </label>
            );
          })}
        </div>
        {archived > 0 && <span className={h.muted}>しまってある案（{archived} 件）は、ここには出ません。書き出すときは、先に History で「再表示」してください。</span>}
        <div className={h.exportFile}>
          ファイル名：<b>{file}</b>
        </div>
        <div className={h.dialogFoot}>
          <button type="button" className={s.btn} onClick={close} disabled={busy}>
            やめる
          </button>
          <button type="submit" className={`${s.btn} ${s.primary}`} disabled={busy} data-primary>
            {busy ? '書き出しています…' : '書き出す'}
          </button>
        </div>
      </form>
    </div>
  );
}
