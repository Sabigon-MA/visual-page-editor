// 上の帯の History の部品（Editor・Map・History で共通）
import { useEffect } from 'react';
import { editingPlan } from '../../../history/head';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { openSaveDialog } from './ops';
import { HICON } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

// 上の帯：編集中の案と「地点を保存」（Editor・Map・History で共通）
export function HistoryTopItems() {
  const project = useStudio((x) => x.project)!;
  const head = useHistoryView((x) => x.head);
  const status = useHistoryView((x) => x.status);
  const saving = useHistoryView((x) => x.saving);
  // 自動保存の失敗中は地点を保存できないので、ボタンを出さず、上の帯の場所を「再試行」「控えを書き出す」などに譲る
  const saveFailed = useStudio((x) => x.saveState === 'error');
  useEffect(() => {
    void hv().load(project.id);
  }, [project.id]);
  const plan = head ? editingPlan(head) : null;
  const usable = status === 'ready';
  return (
    <>
      {usable && (
        <span className={h.planChip} title="編集中の案。案の切り替えは、次の段階で使えるようになります（開発中）">
          <span className={h.dot} />
          <Icon path={HICON.pencil} size={12} />
          <span>{plan?.name ?? 'メインの案'}</span>
          {(!head || head.mainPlanId === head.editingPlanId) && (
            <span className={`${h.tag} ${h.main}`}>
              <Icon path={HICON.star} size={10} /> メイン
            </span>
          )}
        </span>
      )}
      {!saveFailed && (
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()} disabled={saving || (status !== 'ready' && status !== 'loading' && status !== 'idle')} title={usable ? '名前を付けて、いまの作業を保存地点として残します' : useHistoryView.getState().reason || '履歴を読み込み中です'}>
          <Icon path={HICON.flag} size={13} /> 地点を保存
        </button>
      )}
    </>
  );
}
