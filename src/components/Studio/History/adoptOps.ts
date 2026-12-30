// 採用（段階 6-6B）：案をメインにする・元のメインに戻す。メインにするのは「どの案を代表にするか」を変えるだけで、
// 編集中の案・ファイル・地点・元に戻すの記録は変えない（案の切り替えとは別の操作）。
// 採用する中身は、確かめた中身と同じものだけ（確かめたあとで変わっていたら止める）
import { HistoryError, writeMain } from '../../../history/historyDB';
import { classifySaveError } from '../../../store/saveQueue';
import { projectSaves, useStudio } from '../../../store/studio';
import { useHistoryView, type MainAsk } from '../../../store/historyView';
import { toast } from '../../common/Toast';
import { checkTab } from './planOps';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

// メインにできない理由（できるなら null）
export function mainBlocked(planId: string): string | null {
  const head = hv().head;
  if (!head) return '履歴を読み込み中です';
  if (hv().stale) return 'ほかのタブで編集中の案が切り替わったため、この画面からは変えられません。最新を開き直してください';
  const plan = head.plans.find((p) => p.id === planId);
  if (!plan) return 'この制作案が見つかりません';
  if (plan.id === head.mainPlanId) return 'すでにメインの案です';
  if (plan.archived) return 'しまってある案はメインにできません。先に「再表示」してください';
  return null;
}

// メインにする確認を開く。いま見せている中身の印を覚える（確かめた中身より新しいものを採用しないため）
export function askMain(planId: string) {
  const why = mainBlocked(planId);
  if (why) return void toast.warn(why);
  const head = hv().head!;
  const plan = head.plans.find((p) => p.id === planId)!;
  hv().set({ mainAsk: planId === head.editingPlanId ? { planId, stamp: st().project?.meta.updatedAt } : { planId, workUpdatedAt: plan.workUpdatedAt } });
}

// 成功したら null、失敗したら画面に出す理由
export async function makeMain(ask: MainAsk): Promise<string | null> {
  const projectId = st().project?.id;
  if (!projectId) return '制作物が開かれていません';
  const g = await checkTab();
  if (!g.ok) return g.reason;
  if (!g.head) return '履歴がない制作物です';
  const head = g.head;
  const plan = head.plans.find((p) => p.id === ask.planId);
  if (!plan) return new HistoryError('noPlan').message;
  if (plan.id === head.mainPlanId) return 'すでにメインの案です';
  let stamp: number | undefined;
  if (plan.id === head.editingPlanId) {
    // 確かめたあとで、この画面で編集していたら止める
    if (ask.stamp !== undefined && st().project?.meta.updatedAt !== ask.stamp) return new HistoryError('adoptChanged').message;
    const session = st().saveSession;
    if (!(await projectSaves.flush(session))) return `自動保存に失敗しているため、メインにしていません。${st().saveError?.message ?? ''}`;
    stamp = projectSaves.context(session)?.stamp;
  } else if (ask.workUpdatedAt === undefined) return new HistoryError('adoptChanged').message;
  const prev = head.mainPlanId;
  const prevName = head.plans.find((p) => p.id === prev)?.name ?? '';
  try {
    const next = await projectSaves.serialize(projectId, () => writeMain({ projectId, planId: plan.id, expectRev: head.rev, stamp, workUpdatedAt: plan.id === head.editingPlanId ? undefined : ask.workUpdatedAt }));
    if (hv().projectId === projectId) hv().setHead(next);
    toast.ok(`「${plan.name}」をメインの案にしました。編集中の案は変わっていません。通常の書き出しでは、はじめにこの案が選ばれます`, {
      label: '元のメインに戻す',
      run: () => void revertMain(prev, prevName, next.rev),
      alive: () => st().project?.id === projectId && hv().head?.mainPlanId === plan.id && hv().head?.rev === next.rev,
    });
    return null;
  } catch (e) {
    if (e instanceof HistoryError) {
      void hv().load(projectId, true);
      return e.message;
    }
    return `メインにできませんでした。何も変わっていません（${classifySaveError(e).detail}）`;
  }
}

// 元のメインに戻す（完了の通知から。メインのほかは何も変えていないので、メインだけを戻す）
export async function revertMain(planId: string, name: string, rev: number) {
  const projectId = st().project?.id;
  if (!projectId) return;
  try {
    const next = await projectSaves.serialize(projectId, () => writeMain({ projectId, planId, expectRev: rev }));
    if (hv().projectId === projectId) hv().setHead(next);
    toast.ok(`メインの案を「${name}」に戻しました`);
  } catch (e) {
    void hv().load(projectId, true);
    toast.warn(e instanceof HistoryError ? (e.why === 'headChanged' ? 'ほかのタブ（または画面）で履歴が変わったため、メインを戻していません。左の案のメニューから選び直してください' : e.message) : `メインを戻せませんでした（${classifySaveError(e).detail}）`);
  }
}
