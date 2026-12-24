// 地点・案の削除、壊れた共有素材の修復、容量の内訳（段階 6-6C）。
// 削除：確認を開いたときに影響（消える地点・素材・空く量）を調べ、その時点の rev・制作物の保存の印・記録のしるしを覚える（段階 6-6.1）。
// 削除のトランザクションで最新と比べ、1 つでも違えば消さずに、最新の影響で確かめ直してもらう。
// 素材は、残る地点・案の作業・いまの作業のどれからも使われていないものだけを消す（読めないものがあれば、1 つも消さない）。自動の削除・ごみ箱は作らない。
// 修復：利用者が「直す」を押したときだけ。修復元の中身の hash が blobs のキーと同じときだけ、blobs の中身だけを直す
import { assetHash } from '../../../history/hash';
import { HistoryError, readBlobUsers, readDeleteImpact, writeDelete, writeRepair, type DeleteImpact, type DeleteWhat } from '../../../history/historyDB';
import type { AssetHash } from '../../../history/types';
import { classifySaveError } from '../../../store/saveQueue';
import { projectSaves, useStudio } from '../../../store/studio';
import { useHistoryView } from '../../../store/historyView';
import { toast } from '../../common/Toast';
import { closeCompare } from './compareOps';
import { resetViews } from './pointData';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

export const formatBytes = (n: number) => (n < 1024 * 1024 ? `${Math.max(n ? 1 : 0, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

// 削除の影響。先に、このタブの変更を保存してから調べる（いまの作業が使う素材は、保存されている中身で数える）
export async function deleteImpact(what: DeleteWhat): Promise<DeleteImpact | { error: string }> {
  const projectId = st().project?.id;
  if (!projectId) return { error: '制作物が開かれていません' };
  try {
    if (!(await projectSaves.flush(st().saveSession))) return { error: `自動保存に失敗しているため、削除の影響を調べていません。何も消していません。${st().saveError?.message ?? ''}` };
    return await readDeleteImpact(projectId, what);
  } catch (e) {
    return { error: e instanceof HistoryError ? e.message : `削除の影響を調べられませんでした。何も消していません（${classifySaveError(e).detail}）` };
  }
}

// 削除する。confirmed：利用者が確かめた影響。changed：確認のあとで制作物か履歴が変わった（最新の影響を返すので、確かめ直してもらう）
export async function runDelete(what: DeleteWhat, confirmed: DeleteImpact): Promise<{ ok: true } | { ok: false; message: string; changed?: DeleteImpact }> {
  const projectId = st().project?.id;
  const head = hv().head;
  if (!projectId || !head) return { ok: false, message: '制作物が開かれていません' };
  if (hv().stale) return { ok: false, message: 'ほかのタブで編集中の案が切り替わったため、この画面からは削除できません。最新を開き直してください' };
  const name = what.kind === 'point' ? head.points.find((p) => p.id === what.id)?.name : head.plans.find((p) => p.id === what.id)?.name;
  try {
    if (confirmed.what.kind !== what.kind || confirmed.what.id !== what.id) return { ok: false, message: '確かめた内容と、削除するものが違います。何も消していません' };
    // いまの作業を保存してから消す（保存で中身が変わっていれば、確認のときと違うので止まる）
    const session = st().saveSession;
    if (!(await projectSaves.flush(session))) return { ok: false, message: `自動保存に失敗しているため、削除していません。${st().saveError?.message ?? ''}` };
    const r = await projectSaves.serialize(projectId, () => writeDelete(projectId, confirmed));
    resetViews();
    const c = hv().cmp;
    const gone = new Set(r.impact.points.map((p) => p.id));
    if (c && (gone.has(c.a) || gone.has(c.b) || c.a === `work:${what.id}` || c.b === `work:${what.id}`)) closeCompare();
    if (hv().projectId === projectId) hv().set({ head: r.head, status: 'ready', looking: gone.has(hv().looking ?? '') ? null : hv().looking });
    toast(`${what.kind === 'point' ? '地点' : '案'}「${name ?? ''}」を削除しました。${r.impact.unknown ? '読めない・確かめられない地点や案の作業があるため、画像のデータは消していません' : `空いた容量 約 ${formatBytes(r.impact.freedBytes)}`}`);
    return { ok: true };
  } catch (e) {
    if (e instanceof HistoryError && (e.why === 'deleteChanged' || e.why === 'unreadable')) {
      void hv().load(projectId, true);
      const latest = await deleteImpact(what);
      return { ok: false, message: e.message, changed: 'error' in latest ? undefined : latest };
    }
    if (e instanceof HistoryError) return { ok: false, message: e.message };
    const c = classifySaveError(e);
    return { ok: false, message: e instanceof Error && !(e instanceof DOMException) && c.kind === 'other' ? e.message : `削除できませんでした。何も消していません（${c.detail}）` };
  }
}

// 壊れた共有素材の修復元：編集中の案の素材のうち、中身の hash が壊れた素材のキーと同じもの（推測で別の画像にしない）
export async function repairSource(hash: AssetHash): Promise<{ name: string; data: string } | null> {
  const p = st().project;
  if (!p) return null;
  for (const [name, d] of Object.entries(p.assets)) if (typeof d === 'string' && (await assetHash(d)) === hash) return { name, data: d };
  return null;
}

export async function repairUsers(hash: AssetHash) {
  const projectId = st().project?.id;
  if (!projectId) return null;
  return readBlobUsers(projectId, hash);
}

// 直す（利用者が確かめたあと）。broken：確認のときに読んだ壊れた中身
export async function runRepair(hash: AssetHash, broken: string): Promise<string | null> {
  const projectId = st().project?.id;
  if (!projectId) return '制作物が開かれていません';
  const src = await repairSource(hash);
  if (!src || (await assetHash(src.data)) !== hash) return '正しい中身（修復元）が見つからないため、直していません。元の状態のままです';
  try {
    await projectSaves.serialize(projectId, () => writeRepair(projectId, hash, src.data, broken));
    resetViews(hash);
    return null;
  } catch (e) {
    return e instanceof HistoryError ? e.message : `直せませんでした。元の状態のままです（${classifySaveError(e).detail}）`;
  }
}
