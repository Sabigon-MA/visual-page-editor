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
import { pickImageFiles, readAsDataUrl, readImage } from '../imageOps';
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
    toast[r.impact.unknown ? 'warn' : 'ok'](`${what.kind === 'point' ? '記録' : '案'}「${name ?? ''}」を削除しました。${r.impact.unknown ? '読めない・確かめられない記録や案の作業があるため、画像のデータは消していません' : `空いた容量 約 ${formatBytes(r.impact.freedBytes)}`}`);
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

// SVG は、同じ絵でも data URL の書き方（文字のまま・URL エンコード・Base64）で中身が変わる。
// 保存したときの書き方は分からないので、よく使われる書き方を候補にする（hash が完全に一致したものだけを使う）
export function svgVariants(text: string): string[] {
  const enc = encodeURIComponent(text);
  return [`data:image/svg+xml,${enc}`, `data:image/svg+xml;charset=utf-8,${enc}`, `data:image/svg+xml;utf8,${enc}`, `data:image/svg+xml,${text}`, `data:image/svg+xml;utf8,${text}`, `data:image/svg+xml;charset=utf-8,${text}`];
}

// 候補の中から、hash が壊れた素材のキーと完全に一致するものを探す（見た目が同じだけの画像は使わない）
export async function matchRepair(hash: AssetHash, candidates: string[]): Promise<string | null> {
  for (const c of [...new Set(candidates)]) if ((await assetHash(c)) === hash) return c;
  return null;
}

export type FileRepair = { kind: 'cancel' } | { kind: 'ok'; file: string; data: string } | { kind: 'bad'; file: string; reason: string };

// 画像ファイルを選んで、修復元にできるかを確かめる（段階 6-7・DH-13）。素材トレイには入れない。
// 読み込みは画像の取り込みと同じ（中身から形式を決め、データの種類をそろえ、画像として表示できるかを確かめる）
export async function repairFromFile(hash: AssetHash): Promise<FileRepair> {
  const files = await pickImageFiles(false);
  const f = files[0];
  if (!f) return { kind: 'cancel' };
  const r = await readImage(f);
  if (typeof r === 'string') return { kind: 'bad', file: f.name, reason: r };
  const cands = [r.dataUrl];
  try {
    cands.push(await readAsDataUrl(f)); // ファイルの種類の表示のままの書き方（以前の取り込み方で入った画像）
    if (r.ext === 'svg') cands.push(...svgVariants(await f.text()));
  } catch {
    // 追加の候補が作れなくても、取り込みと同じ書き方だけで確かめる
  }
  const data = await matchRepair(hash, cands);
  if (data) return { kind: 'ok', file: f.name, data };
  return {
    kind: 'bad',
    file: f.name,
    reason: `選んだ「${f.name}」は、保存したときの画像とデータが一致しないため、使えません。見た目が同じでも、縮小・圧縮・形式の変換をした画像や、${r.ext === 'svg' ? 'SVG の保存のしかた（文字のまま・Base64 など）が違うもの、' : ''}名前が同じで中身が違う画像では直せません。PageEdit に取り込む前の元の画像か、PageEdit で書き出した zip・バックアップの中の画像を選んでください`,
  };
}

// 直す（利用者が確かめたあと）。broken：確認のときに読んだ壊れた中身。picked：利用者が選んだファイルの中身（なければ編集中の案から探す）
export async function runRepair(hash: AssetHash, broken: string, picked?: string): Promise<string | null> {
  const projectId = st().project?.id;
  if (!projectId) return '制作物が開かれていません';
  const src = picked !== undefined ? { data: picked } : await repairSource(hash);
  if (!src || (await assetHash(src.data)) !== hash) return '正しい中身（修復元）が見つからないため、直していません。元の状態のままです';
  try {
    await projectSaves.serialize(projectId, () => writeRepair(projectId, hash, src.data, broken));
    resetViews(hash);
    return null;
  } catch (e) {
    return e instanceof HistoryError ? e.message : `直せませんでした。元の状態のままです（${classifySaveError(e).detail}）`;
  }
}
