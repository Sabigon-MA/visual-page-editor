// このタブ（編集の回）が実際に編集している案の判定。History・書き出し・控え（6-6 の比較・復元・採用も）は、
// 履歴の editingPlanId をそのまま使わず、必ずここを通す。
// 最新の履歴の editingPlanId は「保存先の projects がどの案か」で、ほかのタブが切り替えると、このタブの中身とずれる
import type { HistoryHead, PlanBind } from '../history/types';
import { conflictError } from './saveQueue';
import { projectSaves, useStudio } from './studio';

export interface TabPlan {
  planId: string; // このタブの中身の案
  fresh: boolean; // 最新の履歴でも、その案のその回の作業か（false：ほかのタブで切り替わった。中身は古い）
}

export function tabPlanOf(head: HistoryHead, bind: PlanBind = useStudio.getState().planBind): TabPlan {
  if (bind.planId === null) {
    // 開いたときは履歴がなかった：一度も切り替わっていなければ（回 1）、編集中の案（＝最初の案）の作業
    return head.workEpoch === 1 ? { planId: head.editingPlanId, fresh: true } : { planId: head.plans[0]?.id ?? head.editingPlanId, fresh: false };
  }
  return { planId: bind.planId, fresh: head.editingPlanId === bind.planId && head.workEpoch === bind.epoch };
}

export const STALE_MESSAGE = 'ほかのタブ（または画面）で、この制作物の編集中の案が切り替わりました。この画面の内容は古いため、通常の書き出し・案の切り替え・状態の記録はできません。今の編集内容はこの画面に残っています。バックアップ（続きを編集するためのZIP）を保存してから、最新を開き直してください';

// 最新の履歴を読んだときに通す。このタブの中身と合わなければ保存を止め（古い内容で上書きしない）、
// 画面に出す履歴の「編集中の案」を、このタブの中身の案にそろえる（案の名前と中身を食い違わせない）。
// stale・staleId：ほかのタブで編集中になっている案の名前と ID（合っていれば null）
export function seenHead(head: HistoryHead | null): { head: HistoryHead | null; stale: string | null; staleId: string | null } {
  const s = useStudio.getState();
  if (!head || s.project?.id !== head.projectId) return { head, stale: null, staleId: null };
  // このタブが知っている回より前の履歴（切り替えの前に読み始めたもの）は、古くなった証拠にしない
  if (s.planBind.planId !== null && head.workEpoch < s.planBind.epoch) return { head: { ...head, editingPlanId: s.planBind.planId }, stale: null, staleId: null };
  const tp = tabPlanOf(head, s.planBind);
  if (tp.fresh) return { head, stale: null, staleId: null };
  if (s.saveError?.message !== conflictError('planSwitched').message) projectSaves.stop(s.saveSession, conflictError('planSwitched'));
  const other = head.plans.find((p) => p.id === head.editingPlanId)?.name ?? '';
  return { head: { ...head, editingPlanId: tp.planId }, stale: other, staleId: head.editingPlanId };
}
