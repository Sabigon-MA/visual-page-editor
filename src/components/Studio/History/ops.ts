// History の操作（段階 6-4：保存地点の保存・名前とメモ・確認）。
// 手順：最新まで自動保存する → 保存済みの中身から地点を作る（トランザクションの外）→ 保存の順番待ちの中で、
// projects・histories・points・blobs を 1 つのトランザクションで確かめてから書く。失敗したら何も変わらない
import { hashAvailable } from '../../../history/hash';
import { newPointId } from '../../../history/head';
import { HistoryError, writePoint, writePointText, type PointDraft } from '../../../history/historyDB';
import { prepareSnapshot } from '../../../history/snapshot';
import { classifySaveError } from '../../../store/saveQueue';
import { projectSaves, useStudio } from '../../../store/studio';
import { useHistoryView, WORK } from '../../../store/historyView';
import { STALE_MESSAGE } from '../../../store/tabPlan';
import { toast } from '../../common/Toast';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

export function openHistory() {
  const p = st().project;
  if (!p) return;
  st().setWorkspace('history');
  void hv().load(p.id);
}

// 地点を保存できない理由（できるなら null）
export function savePointBlocked(): string | null {
  const s = st();
  const h = hv();
  if (!s.project) return '制作物が開かれていません';
  if (!hashAvailable()) return 'このブラウザー（または開き方）では、記録を使えません。https で開くか、デスクトップ版を使ってください';
  if (h.status === 'future' || h.status === 'broken' || h.status === 'error' || h.status === 'unavailable') return h.reason;
  if (h.saving) return '状態を記録しています。終わるまでお待ちください';
  if (h.stale !== null) return STALE_MESSAGE;
  if (s.saveState === 'error') return `自動保存に失敗しているため、状態を記録できません。${s.saveError?.message ?? ''}`;
  return null;
}

export async function openSaveDialog() {
  const p = st().project;
  if (!p) return;
  await hv().load(p.id);
  const why = savePointBlocked();
  if (why) return void toast.warn(why);
  hv().set({ dialog: true });
}

// 地点を保存する。成功したら null、失敗したら画面に出す理由
export async function savePoint(draft: PointDraft): Promise<string | null> {
  const why = savePointBlocked();
  if (why) return why;
  const session = st().saveSession;
  const projectId = st().project!.id;
  const expectRev = hv().head?.rev ?? null;
  hv().set({ saving: true });
  try {
    // 最新の変更まで保存する（保存できないときは地点を作らない）
    if (!(await projectSaves.flush(session))) return `自動保存に失敗しているため、状態を記録できませんでした。${st().saveError?.message ?? ''}`;
    if (st().saveSession !== session || st().project?.id !== projectId) return '制作物が変わったため、状態を記録しませんでした';
    const p = st().project!; // 保存済みの中身（このあと編集しても、地点はこの時点のもの）
    const prepared = await prepareSnapshot(p);
    if (st().saveSession !== session) return '制作物が変わったため、状態を記録しませんでした';
    const head = await projectSaves.serialize(projectId, () =>
      // 書く直前の保存の印で確かめる（この画面の自動保存のあとなら同じ。ほかのタブが保存していれば違う）
      writePoint({ projectId, stamp: projectSaves.context(session)?.stamp, expectRev, prepared, draft, pointId: newPointId(), now: Date.now() }),
    );
    if (hv().projectId === projectId) {
      const added = head.points[head.points.length - 1];
      hv().set({ head, status: 'ready', sel: added.id });
    }
    toast.ok(expectRev === null ? `最初の記録「${draft.name}」を保存しました。この制作物の履歴が始まりました` : `記録「${draft.name}」を保存しました`);
    return null;
  } catch (e) {
    if (e instanceof HistoryError) {
      if (e.why === 'initialized' || e.why === 'headChanged') void hv().load(projectId, true);
      return e.message;
    }
    const c = classifySaveError(e);
    return c.kind === 'quota'
      ? '保存先（このブラウザ）の容量が足りないため、状態を記録できませんでした。何も変わっていません。いまの作業は自動保存で守られています。使っていない制作物や大きな画像を削除してから、もう一度保存してください'
      : `状態を記録できませんでした。何も変わっていません（${c.detail}）`;
  } finally {
    hv().set({ saving: false });
  }
}

// 名前とメモを変える（地点の中身は変えない）。before：編集を始めたときの値。
// 成功したら null。ほかのタブが先に変えていたら、上書きせずに理由と最新の値を返す（入力した内容は画面に残す）
export async function savePointText(id: string, text: { name: string; memo: string }, before: { name: string; memo: string }): Promise<{ error: string; latest?: { name: string; memo: string } } | null> {
  const projectId = st().project?.id;
  if (!projectId) return { error: '制作物が開かれていません' };
  if (!text.name.trim()) return { error: '名前を入れてください' };
  try {
    const head = await projectSaves.serialize(projectId, () => writePointText(projectId, id, text, before));
    if (hv().projectId === projectId) hv().setHead(head);
    return null;
  } catch (e) {
    if (e instanceof HistoryError) {
      void hv().load(projectId, true);
      return { error: e.message, latest: e.latest };
    }
    return { error: `名前とメモを変えられませんでした（${classifySaveError(e).message}）` };
  }
}

// 過去の地点を確認する（読み取り専用。制作物も元に戻すの記録も変えない）
export function lookPoint(id: string) {
  hv().set({ looking: id, sel: id });
}

export function closeLook() {
  hv().set({ looking: null });
}

export function selectItem(id: string) {
  hv().set({ sel: id || WORK });
}
