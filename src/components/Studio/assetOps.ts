// 素材管理（設計書 AS-01〜14）の操作。
// 素材＝プロジェクトにある画像ファイル。置いた場所＝ページの要素（<img> や背景）からの参照。
// 素材を差し替える・名前を変える・消す操作と、置いた場所の見え方・説明を変える操作は分ける。
import { pagesUsingCss, placeCount, renamePlan, retarget, type AssetRef, type AssetStatus, type UnknownRef } from '../../doc/assetRefs';
import { currentScan, statusOf, usedInHistory } from './assetScan';
export { currentScan, statusOf } from './assetScan';
import { extOf, isImagePath } from '../../doc/images';
import { isHtml, pageLabel } from '../../doc/types';
import { useStudio } from '../../store/studio';
import { choiceDialog, confirmDialog, promptDialog } from '../Dialog/confirm';
import { toast } from '../common/Toast';
import { brokenAssets } from '../../doc/assetCheck';
import { editTicket, insertImages, pickImageFiles, readImage, replaceImage, sameSession, stale, type EditTicket } from './imageOps';

const st = () => useStudio.getState();

// 素材トレイからキャンバスへドラッグするときのデータの種類
export const ASSET_DRAG = 'application/x-pe-asset';
export const isAssetDrag = (dt: DataTransfer | null) => !!dt && [...dt.types].includes(ASSET_DRAG);

// --- 素材の情報（AS-03） ---

export interface AssetInfo {
  format: string;
  bytes: number;
  width: number | null;
  height: number | null;
}

const sizes = new Map<string, { w: number; h: number } | null>();
// 画像の縦横の大きさ（読み込んだら onReady を呼ぶ）
export function imageSize(dataUrl: string, onReady: () => void): { w: number; h: number } | null {
  if (sizes.has(dataUrl)) return sizes.get(dataUrl)!;
  sizes.set(dataUrl, null);
  const img = new Image();
  img.onload = () => {
    sizes.set(dataUrl, { w: img.naturalWidth, h: img.naturalHeight });
    onReady();
  };
  img.src = dataUrl;
  return null;
}

export function bytesOf(dataUrl: string): number {
  const i = dataUrl.indexOf(',');
  const body = dataUrl.slice(i + 1);
  if (!/;base64/.test(dataUrl.slice(0, i))) {
    // 文字の書き方が壊れているデータでも、画面を止めずに大まかな大きさを返す
    try {
      return decodeURIComponent(body).length;
    } catch {
      return body.length;
    }
  }
  return Math.max(0, Math.floor((body.length * 3) / 4) - (body.endsWith('==') ? 2 : body.endsWith('=') ? 1 : 0));
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(n < 10 * 1024 ? 1 : 0)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

export const formatOf = (asset: string) => (asset.split('.').pop() ?? '').toUpperCase().replace('JPEG', 'JPG');

// --- 置く・差し替える（AS-09・AS-13） ---

// 選んでいる要素の後ろに置く。ピン留めしていなければ、置いたらトレイを閉じる
export async function placeAsset(asset: string) {
  await insertImages(null, asset);
  if (!st().trayPin) st().setLayout({ trayOpen: false });
}

// 選んでいる画像（この箇所だけ）を、この素材に替える。ほかの場所の同じ素材と元のファイルはそのまま
export async function replaceHere(path: string, asset: string) {
  await replaceImage(path, asset);
  if (!st().trayPin) st().setLayout({ trayOpen: false });
}

// --- 使用箇所へ移動（AS-04・AS-14） ---

// ページの要素を選ぶ。コードを開いているときはその位置も見せる（閉じているときは自動で開かない）
export function goToRef(ref: AssetRef) {
  const s = st();
  if (isHtml(ref.file)) {
    if (ref.file !== s.page) s.setPage(ref.file);
    if (ref.path) st().select([ref.path]);
  }
  if (st().codeOpen) {
    st().openFile(ref.file, ref.start);
  }
}

// コードで見る（押したときだけコードを開く）
export function showInCode(file: string, offset: number) {
  const s = st();
  if (isHtml(file) && file !== s.page) s.setPage(file);
  st().openCode(file);
  st().openFile(file, offset);
}

// 参照を書いた場所の説明（ページ名・要素）
export function refPlace(ref: AssetRef): string {
  const p = st().project!;
  if (isHtml(ref.file)) return `${pageLabel(p, ref.file)}（${ref.file}）`;
  const pages = pagesUsingCss(p.files, ref.file).map((f) => pageLabel(p, f));
  return `${ref.file}${pages.length ? `（${pages.join('・')} で使用）` : '（読み込んでいるページなし）'}`;
}

export function unknownPlace(u: UnknownRef): string {
  return `${u.file} ${u.line}行`;
}

// --- 名前を変える（AS-05） ---

export async function renameAsset(asset: string) {
  const s = st();
  const p = s.project;
  if (!p || p.assets[asset] === undefined) return;
  const ext = asset.split('.').pop()!;
  const input = await promptDialog({
    title: '画像の名前を変える',
    message: '使っている場所（HTML の src・CSS の url()）のパスも、まとめて書き換えます。拡張子は変えられません。',
    ok: '名前を変える',
    input: { label: 'パス', value: asset },
  });
  if (input === null) return;
  let to = input.trim().replace(/^\/+/, '');
  if (!to || to === asset) return;
  if (!to.toLowerCase().endsWith(`.${ext.toLowerCase()}`)) to = `${to.replace(/\.[^./]+$/, '')}.${ext}`;
  // 空白は使える（パスを書くときに %20 にする）。かっこ・引用符などは、コードの書き方と紛れるので使わない
  if (!isImagePath(to) || /[\\:*?"'<>|#%()]/.test(to) || to.split('/').some((x) => x === '..' || x === '.' || !x.trim())) return toast.warn('使えない文字が入っています。英数字・日本語・空白・ - _ / などで名前を付けてください');
  const cur = st().project!;
  if (cur.assets[to] !== undefined || cur.files[to] !== undefined) return toast.warn(`${to} はもうあります。別の名前にしてください`);

  const scan = currentScan()!;
  const refs = scan.refs.filter((r) => r.asset === asset);
  const unknown = scan.unknown.filter((u) => u.asset === asset);
  for (const f of new Set(refs.map((r) => r.file))) {
    if (cur.files[f] !== undefined && st().errors[f]) return toast.warn(`${f} にエラーがあるため、名前を変えられません。コードを直すと続けられます`);
  }
  // 確実に書き換えられない参照があれば、始める前に知らせる（やめれば何も変えない）
  if (unknown.length) {
    const list = unknown.slice(0, 5).map((u) => `・${unknownPlace(u)}：${u.snippet}`).join('\n');
    const go = await choiceDialog({
      title: '書き換えられない参照があります',
      message: `次の ${unknown.length} か所は、使い方が分からないため自動では書き換えません。\n${list}${unknown.length > 5 ? '\n…' : ''}\n\n続けると、ここは古い名前のまま残ります（古いファイルも残します）。${placeCount(refs)} か所の確かな参照は新しい名前に書き換えます。`,
      ok: '続ける',
    });
    if (go !== 'ok') return;
  }
  // 新しい名前で素材を登録してから、参照を1回の操作で書き換える。
  // 古い名前のファイルも残す（元に戻すと古い名前の参照に戻るため。素材は履歴に入れないので消さない）
  const plan = renamePlan(cur.files, cur.assets, cur.meta.retiredAssets, asset, to, refs);
  st().setAssets(plan.assets, plan.retired);
  if (refs.length) st().applyFiles(plan.files, { origin: 'canvas' });
  if (st().trayAsset === asset) st().set({ trayAsset: to });
  toast.ok(refs.length ? `名前を ${to} に変えて、${placeCount(refs)} か所の参照を書き換えました（元に戻すこともできます）` : `名前を ${to} に変えました`);
}

// --- 削除（AS-06） ---

export async function deleteAsset(asset: string) {
  const scan = currentScan();
  if (!scan) return;
  const status = statusOf(asset, scan);
  const refs = scan.refs.filter((r) => r.asset === asset);
  // 使っている素材と、元に戻す／やり直すで必要になる素材は消さない（AS-06）
  if (status === 'used') {
    await confirmDialog({
      title: 'この画像は使われているため削除できません',
      message: `${placeCount(refs)} か所に置いています。ページの画像を消す・別の画像に替えてから削除してください。置いた場所は、画像の詳しい情報から選べます。`,
      ok: '閉じる',
    });
    return;
  }
  if (usedInHistory(asset)) {
    await confirmDialog({
      title: 'この画像は元に戻すために必要なため削除できません',
      message: '今は使っていませんが、元に戻す（Ctrl + Z）・やり直すと、この画像を使う状態に戻ります。プロジェクトを開き直して履歴がなくなると削除できます。',
      ok: '閉じる',
    });
    return;
  }
  const note: Record<AssetStatus, string> = {
    used: '',
    unknown: 'スクリプトなどに、この名前が書かれています。削除すると、その部分で画像が表示されなくなるかもしれません。',
    history: '',
    retired: '名前を変える前の古い名前です。同じ画像は新しい名前で残っています。',
    unused: 'どのページでも使っていません。',
  };
  const ok = await confirmDialog({
    title: `画像「${asset.split('/').pop()}」を削除しますか`,
    message: `${note[status]}\n画像の削除は、元に戻す（Ctrl + Z）では戻せません。`,
    ok: '削除する',
    danger: true,
  });
  if (!ok) return;
  st().setAsset(asset, null);
  if (st().trayAsset === asset) st().set({ trayAsset: null });
  toast.ok(`画像 ${asset} を削除しました`);
}

// --- 壊れた素材を直す ---

// 壊れた素材の中身だけを、選び直した画像に入れ替える。名前と、ページからの参照（置いた場所）はそのまま。
// 拡張子と中身の形式がずれないよう、元と同じ形式の画像だけを受け付ける。元に戻す履歴には入れない（素材なので）
// prev：通知の「選び直す」からやり直すときの、最初の操作の回（別の制作物・開き直した後なら何もしない）
export async function refillAsset(asset: string, prev?: EditTicket) {
  if (prev && !sameSession(prev)) return stale();
  const t = editTicket();
  if (!t) return;
  // 直すのは、今もデータが壊れている素材だけ（正常な素材を上書きしない）
  if (!stillBroken(asset)) return void toast.info(prev ? `${asset.split('/').pop()} はもう直っているか、ありません。入れ替えはしていません` : `${asset.split('/').pop()} は壊れていません`);
  const want = extOf('', asset);
  const again = () => void refillAsset(asset, t);
  const files = await pickImageFiles(false);
  if (!files.length || !sameSession(t)) return;
  const r = await readImage(files[0]);
  if (!sameSession(t)) return; // 読み込んでいる間に別の制作物に移ったら、何もしない
  if (typeof r === 'string') return void toast.warn(r, { label: '選び直す', run: again });
  // 形式は中身で比べる（名前が .png でも中身が JPEG なら受け付けない。.jpg と .jpeg は同じ）
  if (want && r.ext !== want) {
    return void toast.warn(`元と同じ形式（${formatOf(asset)}）の画像を選んでください（選んだ画像の中身は ${r.ext.toUpperCase().replace('JPEG', 'JPG')} です）。名前（${asset.split('/').pop()}）とページからの参照をそのまま使うためです`, { label: '選び直す', run: again });
  }
  if (!stillBroken(asset)) return void toast.info(`${asset.split('/').pop()} はもう直っているか、ありません。入れ替えはしていません`);
  st().setAsset(asset, r.dataUrl);
  toast.ok(`${asset.split('/').pop()} の中身を入れ替えました。置いた場所はそのままです`);
}

function stillBroken(asset: string): boolean {
  const assets = st().project?.assets;
  return !!assets && assets[asset] !== undefined && !!brokenAssets(assets)[asset];
}

// --- 参照切れの再指定（AS-08） ---

// 見つからないパスを、選んだ素材に書き換える（この1か所だけ。推測で別の素材を当てない）
export function fixBroken(ref: AssetRef, asset: string) {
  const files = st().project?.files;
  if (!files || st().errors[ref.file]) return toast.warn(`${ref.file} にエラーがあるため書き換えられません`);
  st().applyFiles(retarget(files, [ref], asset), { origin: 'canvas' });
  toast.ok(`${ref.label} の画像を ${asset} にしました`);
}
