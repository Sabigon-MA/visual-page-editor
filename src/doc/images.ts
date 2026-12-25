// 画像の挿入・編集（設計書 IM-01〜14）のための計算。画面には依存しない。
// 元の画像ファイルはそのまま残し、見え方は CSS（object-fit・object-position・aspect-ratio など）で変える（非破壊）。

// 取り込める形式（拡張子 → MIME）
export const IMAGE_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  avif: 'image/avif',
};
export const IMAGE_ACCEPT = Object.values(IMAGE_TYPES).filter((v, i, a) => a.indexOf(v) === i).join(',');
export const IMAGE_FOLDER = 'images';
// ファイルの先頭の中身から、画像の本当の形式を調べる（名前や種類の表示ではなく、中身で判断する）。
// 見分けられないときは null。拡張子と同じ書き方で返す（JPEG は jpg）
export const SNIFF_BYTES = 4096;
export function sniffImage(head: Uint8Array): string | null {
  const at = (i: number, bytes: number[]) => bytes.every((b, k) => head[i + k] === b);
  const ascii = (i: number, text: string) => at(i, [...text].map((c) => c.charCodeAt(0)));
  if (at(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (at(0, [0xff, 0xd8, 0xff])) return 'jpg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'webp';
  if (ascii(4, 'ftyp')) {
    // AVIF：主な種類か、対応する種類の一覧に avif / avis がある
    const size = ((head[0] << 24) | (head[1] << 16) | (head[2] << 8) | head[3]) >>> 0;
    for (let i = 8; i + 4 <= Math.min(size || 32, head.length); i += 4) if (i !== 12 && (ascii(i, 'avif') || ascii(i, 'avis'))) return 'avif';
    return null;
  }
  // SVG：文字のファイルで、最初の要素が <svg（前に XML 宣言・コメント・DOCTYPE があってもよい）
  const text = new TextDecoder('utf-8', { fatal: false }).decode(head).replace(/^\uFEFF/, '');
  const rest = text.replace(/^(\s|<\?xml[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>]*>)*/i, '');
  return /^<svg[\s>/]/i.test(rest) ? 'svg' : null;
}

// これより大きいファイルは、取り込む前に知らせる（表示が遅くなるため）
export const LARGE_IMAGE_BYTES = 5 * 1024 * 1024;

export const isImagePath = (path: string) => /\.(png|jpe?g|gif|webp|svg|avif)$/i.test(path);

// MIME から拡張子（分からなければ null）
export function extOf(type: string, name = ''): string | null {
  const byName = name.split('.').pop()?.toLowerCase() ?? '';
  if (IMAGE_TYPES[byName] && (!type || IMAGE_TYPES[byName] === type)) return byName === 'jpeg' ? 'jpg' : byName;
  const hit = Object.entries(IMAGE_TYPES).find(([, t]) => t === type);
  return hit ? hit[0] : null;
}

// 素材の置き場所（images/朝のカフェ.jpg）。同じ名前があれば -2, -3 … を付ける
export function assetPath(existing: Iterable<string>, fileName: string, ext: string): string {
  const taken = new Set([...existing].map((p) => p.toLowerCase()));
  const stem = fileName.replace(/\.[^.]+$/, '').trim().replace(/[\\/:*?"<>|#%{}^~[\]`\s]+/g, '-').replace(/^-+|-+$/g, '') || 'image';
  let path = `${IMAGE_FOLDER}/${stem}.${ext}`;
  for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${IMAGE_FOLDER}/${stem}-${n}.${ext}`;
  return path;
}

// 同じ中身の素材のパス（二重に取り込まない）。名前を変えたあとは、古い名前と新しい名前の両方が見つかる
export function sameAssets(assets: Record<string, string>, dataUrl: string): string[] {
  return Object.entries(assets).filter(([, d]) => d === dataUrl).map(([p]) => p);
}

// 画像の要素の HTML
export function imgHtml(src: string, alt: string | null): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  return `<img src="${esc(src)}"${alt === null ? '' : ` alt="${esc(alt)}"`}>`;
}

// 縦横比の候補（切り抜き IM-10）。null は元の画像の比率
export const RATIOS: { id: string; label: string; value: string | null }[] = [
  { id: 'original', label: '元の比率', value: null },
  { id: '1-1', label: '1:1', value: '1 / 1' },
  { id: '4-3', label: '4:3', value: '4 / 3' },
  { id: '3-2', label: '3:2', value: '3 / 2' },
  { id: '16-9', label: '16:9', value: '16 / 9' },
  { id: '3-4', label: '3:4', value: '3 / 4' },
  { id: '2-3', label: '2:3', value: '2 / 3' },
  { id: '9-16', label: '9:16', value: '9 / 16' },
];

// aspect-ratio の値 → 数（幅 / 高さ）。読めなければ null
export function ratioNumber(v: string | null | undefined): number | null {
  if (!v) return null;
  const m = /(-?[\d.]+)\s*(?:\/\s*([\d.]+))?/.exec(v.replace(/^auto\s*/, ''));
  if (!m) return null;
  const a = parseFloat(m[1]);
  const b = m[2] ? parseFloat(m[2]) : 1;
  return a > 0 && b > 0 ? a / b : null;
}

// 枠の比率に近い候補（なければ null）
export function ratioId(v: string | null | undefined): string | null {
  const n = ratioNumber(v);
  if (n === null) return 'original';
  const hit = RATIOS.find((r) => r.value && Math.abs(ratioNumber(r.value)! - n) < 0.01);
  return hit?.id ?? null;
}

// object-position（計算済みの値。'50% 50%'・'10px 20px'・'left top' など）→ 割合（0〜100）。
// px は、はみ出している分（slack）に対する割合にする
export function parsePosition(value: string, slackX = 0, slackY = 0): [number, number] {
  const KW: Record<string, number> = { left: 0, top: 0, center: 50, right: 100, bottom: 100 };
  const parts = (value || '50% 50%').trim().split(/\s+/);
  const one = (s: string | undefined, slack: number): number => {
    if (!s) return 50;
    if (s in KW) return KW[s];
    if (s.endsWith('%')) return parseFloat(s);
    if (s.endsWith('px')) return slack ? (parseFloat(s) / slack) * 100 : 50;
    return 50;
  };
  const vertical = (s: string | undefined) => s === 'top' || s === 'bottom';
  // 'top'（縦だけ）・'top left'（縦が先）の書き方
  if (parts.length === 1 && vertical(parts[0])) parts.unshift('center');
  if (parts.length === 2 && (vertical(parts[0]) || parts[1] === 'left' || parts[1] === 'right')) parts.reverse();
  return [one(parts[0], slackX), one(parts[1], slackY)];
}

export const formatPosition = (x: number, y: number) => `${round(x)}% ${round(y)}%`;
const round = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;

export interface CoverBox {
  w: number; // 枠に合わせて拡大・縮小した画像の大きさ
  h: number;
  x: number; // 枠の左上からの位置（はみ出した分は負）
  y: number;
  slackX: number; // 横にはみ出している量（動かせる幅）
  slackY: number;
}

// object-fit: cover のとき、元の画像全体が枠に対してどこにあるか（切り抜きで元画像と表示範囲を同時に示す）
export function coverBox(frameW: number, frameH: number, natW: number, natH: number, posX: number, posY: number): CoverBox {
  const s = Math.max(frameW / natW, frameH / natH);
  const w = natW * s;
  const h = natH * s;
  const slackX = Math.max(0, w - frameW); // はみ出している量
  const slackY = Math.max(0, h - frameH);
  return { w, h, x: (-slackX * posX) / 100 + 0, y: (-slackY * posY) / 100 + 0, slackX, slackY };
}

// ドラッグで動かした量 → 新しい位置（割合）。画像を右へ動かすと、左側が見える（位置の割合は小さくなる）
export function dragPosition(start: [number, number], dx: number, dy: number, box: CoverBox): [number, number] {
  const nx = box.slackX > 0.5 ? start[0] - (dx / box.slackX) * 100 : start[0];
  const ny = box.slackY > 0.5 ? start[1] - (dy / box.slackY) * 100 : start[1];
  return [round(nx), round(ny)];
}

// 枠の中でクリックした所を中心にしたい（被写体の中心を指定 IM-11）→ 位置の割合
export function focusPosition(px: number, py: number, box: CoverBox, frameW: number, frameH: number): [number, number] {
  // 画像の上の点（0〜1）
  const u = (px - box.x) / box.w;
  const v = (py - box.y) / box.h;
  const want = (slack: number, size: number, t: number, frame: number) => {
    if (slack <= 0.5) return 50;
    // その点が枠の中央に来るときの左上の位置 → 割合
    const off = frame / 2 - t * size; // 負の値
    return (-off / slack) * 100;
  };
  return [round(want(box.slackX, box.w, u, frameW)), round(want(box.slackY, box.h, v, frameH))];
}

// 影の候補（IM-13）
export const SHADOWS: { id: string; label: string; value: string | null }[] = [
  { id: 'none', label: 'なし', value: null },
  { id: 'soft', label: '弱', value: '0 2px 8px rgba(0, 0, 0, 0.12)' },
  { id: 'strong', label: '強', value: '0 12px 32px rgba(0, 0, 0, 0.25)' },
];

// 反転（scale プロパティ）の読み書き。'-1 1' → 左右反転
export function parseFlip(scale: string | undefined | null): { x: boolean; y: boolean } {
  if (!scale || scale === 'none') return { x: false, y: false };
  const [a, b] = scale.trim().split(/\s+/).map(parseFloat);
  return { x: a < 0, y: (b ?? a) < 0 };
}
export function flipValue(x: boolean, y: boolean): string | null {
  if (!x && !y) return null;
  return `${x ? -1 : 1} ${y ? -1 : 1}`;
}

// 回転（rotate プロパティ）。'90deg' → 90
export function parseRotate(v: string | undefined | null): number {
  if (!v || v === 'none') return 0;
  const m = /(-?[\d.]+)\s*(deg|turn|rad)?/.exec(v);
  if (!m) return 0;
  const n = parseFloat(m[1]);
  return m[2] === 'turn' ? n * 360 : m[2] === 'rad' ? (n * 180) / Math.PI : n;
}
