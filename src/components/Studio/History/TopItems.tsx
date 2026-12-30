// 上の帯の History の部品（Editor・Map・History で共通）
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_PLAN_NAME, editingPlan, mainPlan } from '../../../history/head';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { openHistory, openSaveDialog } from './ops';
import { QUICK_FORK_TIP, quickFork, quickForkBlocked, switchBlocked, switchToPlan } from './planOps';
import { STALE_MESSAGE } from '../../../store/tabPlan';
import { HICON, planColor, shortDate } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

// 上の帯：編集中の案（押すと案を切り替えられる）と「地点を保存」（Editor・Map・History で共通）
export function HistoryTopItems() {
  const project = useStudio((x) => x.project)!;
  const status = useHistoryView((x) => x.status);
  const saving = useHistoryView((x) => x.saving);
  const hold = useStudio((x) => x.hold);
  // 自動保存の失敗中は地点を保存できないので、ボタンを出さず、上の帯の場所を「再試行」「控えを書き出す」などに譲る
  const saveFailed = useStudio((x) => x.saveState === 'error');
  useEffect(() => {
    void hv().load(project.id);
  }, [project.id]);
  const usable = status === 'ready';
  return (
    <>
      {usable && <PlanSwitcher />}
      {!saveFailed && (
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void openSaveDialog()} disabled={saving || !!hold || (status !== 'ready' && status !== 'loading' && status !== 'idle')} title={usable ? '名前を付けて、いまの作業を記録として残します' : useHistoryView.getState().reason || '履歴を読み込み中です'}>
          <Icon path={HICON.flag} size={13} /> 今の状態を記録
        </button>
      )}
    </>
  );
}

// 編集中の案の表示と、案の切り替え（メインと編集中を、印と文字で見分けられるようにする）
function PlanSwitcher() {
  const head = useHistoryView((x) => x.head);
  const stale = useHistoryView((x) => x.stale);
  const hold = useStudio((x) => x.hold);
  useStudio((x) => x.saveState); // 切り替えられるかの理由を出し直す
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
  const plan = head ? editingPlan(head) : null;
  const main = head ? mainPlan(head) : null;
  const isMain = !head || head.mainPlanId === head.editingPlanId;
  const plans = head ? head.plans.filter((p) => !p.archived) : [];
  const quickWhy = hold ?? quickForkBlocked();
  return (
    <span ref={ref} style={{ position: 'relative' }}>
      <button
        type="button"
        className={`${h.planChip} ${h.planChipBtn}`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`編集中の案：${plan?.name ?? DEFAULT_PLAN_NAME}${isMain ? '（メイン）' : `（メインは「${main?.name ?? ''}」）`}。押すと案を切り替えられます`}
        title={hold ?? (stale !== null ? STALE_MESSAGE : isMain ? `編集中の案（メイン）。押すと、ほかの案に切り替えられます` : `編集中の案。メインの案は「${main?.name ?? ''}」です。押すと、ほかの案に切り替えられます`)}
        onClick={() => setOpen(!open)}
      >
        <span className={h.dot} style={{ background: planColor(head, plan?.id) }} />
        <Icon path={HICON.pencil} size={12} />
        <span>{hold ? '切り替えています…' : plan?.name ?? DEFAULT_PLAN_NAME}</span>
        {stale !== null ? (
          <span className={`${h.tag} ${h.staleTag}`}>⚠ 古い内容</span>
        ) : isMain ? (
          <span className={`${h.tag} ${h.main}`}>
            <Icon path={HICON.star} size={10} /> メイン
          </span>
        ) : (
          <span className={`${h.tag} ${h.notMain}`} title="試す案：メインの案とは別に、試しに作っている案です。メインの案はそのまま残っています">試す案</span>
        )}
        <span className={h.chev} aria-hidden>
          ▾
        </span>
      </button>
      {open && (
        <div className={`${s.menu} ${h.planDrop}`} role="menu" aria-label="制作案">
          <div className={h.planDropHead}>制作案 {head ? `${plans.length} 案` : ''}・押すと切り替えます</div>
          {head ? (
            plans.map((p) => {
              const editing = p.id === head.editingPlanId;
              const why = editing ? null : switchBlocked(p.id);
              return (
                <button
                  key={p.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={editing}
                  disabled={editing || !!why}
                  title={editing ? 'いま編集している案です' : why ?? `いまの案を保存してから「${p.name}」に切り替えます`}
                  onClick={() => {
                    setOpen(false);
                    void switchToPlan(p.id);
                  }}
                  className={h.planDropItem}
                >
                  <span className={h.dot} style={{ background: planColor(head, p.id) }} />
                  <span className={h.planDropName}>
                    <b>{p.name}</b>
                    <small>{editing ? '編集中' : why ? why : `最後の作業 ${shortDate(p.workUpdatedAt)}`}</small>
                  </span>
                  {p.id === head.mainPlanId && (
                    <span className={`${h.tag} ${h.main}`}>
                      <Icon path={HICON.star} size={10} /> メイン
                    </span>
                  )}
                  {editing && (
                    <span className={`${h.tag} ${h.editing}`}>
                      <Icon path={HICON.pencil} size={10} /> 編集中
                    </span>
                  )}
                </button>
              );
            })
          ) : (
            <span className={h.planDropNote}>まだ案は 1 つです。「＋ 別案を試す」で、いまの作業を写した案をすぐ作れます（記録がなくても使えます）。</span>
          )}
          {head && plans.length === 1 && <span className={h.planDropNote}>「＋ 別案を試す」で、いまの作業を写した案をすぐ作れます。記録から作るときは、別案と履歴で記録を選び「この記録から別案を作る」を使います。</span>}
          <button
            type="button"
            role="menuitem"
            className={h.planDropQuick}
            disabled={!!quickWhy}
            title={quickWhy ?? QUICK_FORK_TIP}
            onClick={() => {
              setOpen(false);
              void quickFork();
            }}
          >
            ＋ 別案を試す
            <small>{quickWhy ?? '名前の入力なしで、すぐ切り替えます。元の案はそのまま'}</small>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              openHistory();
            }}
          >
            別案と履歴で案を管理する…
          </button>
        </div>
      )}
    </span>
  );
}
