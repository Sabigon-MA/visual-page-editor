// 図形（UX-06）。中身は、色を塗った空の <div>。形は普通の CSS（clip-path・border-radius）で決める。
// 数字は % なので、大きさを変えても形はそのまま伸び縮みする。どの図形かは data-shape に書く（四角形は書かない。今までの四角形と同じ）
import type { HNode } from './html';

export interface Shape {
  id: string;
  name: string;
  w: number; // 置いたときの大きさ
  h: number;
  radius?: string;
  clip?: string;
  line?: 'x' | 'y'; // 線（太さは右のパネルで変える）
  keep?: boolean; // 狭い画面でも、縦横の比を保つ（丸がつぶれない）
  hug?: boolean; // 上に文字を置いたときは、比を保つより、文字を包むことを優先する（吹き出し。文字が増えたら縦に伸びる）
}

const n1 = (v: number) => Math.round(v * 10) / 10;
const poly = (pts: [number, number][]) => `polygon(${pts.map(([x, y]) => `${n1(x)}% ${n1(y)}%`).join(', ')})`;

const star: [number, number][] = (() => {
  const raw = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const r = i % 2 ? 0.4 : 1;
    return [Math.cos(a) * r, Math.sin(a) * r] as [number, number];
  });
  return fit(raw);
})();
const heart: [number, number][] = fit(
  Array.from({ length: 56 }, (_, i) => {
    const t = (Math.PI * 2 * i) / 56;
    return [16 * Math.sin(t) ** 3, -(13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t))] as [number, number];
  }),
);
// 枠いっぱい（0〜100%）に広げる
function fit(p: [number, number][]): [number, number][] {
  const xs = p.map((q) => q[0]);
  const ys = p.map((q) => q[1]);
  const [l, r, t, b] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return p.map(([x, y]) => [((x - l) / (r - l)) * 100, ((y - t) / (b - t)) * 100]);
}
// 吹き出し：角を少し丸めた四角と、左下のしっぽ
const bubble: [number, number][] = [
  [3, 0], [97, 0], [99.2, 1.4], [100, 5], [100, 75], [99.2, 78.6], [97, 80], [36, 80], [18, 100], [20, 80], [3, 80], [0.8, 78.6], [0, 75], [0, 5], [0.8, 1.4],
];
const right: [number, number][] = [[0, 28], [58, 28], [58, 0], [100, 50], [58, 100], [58, 72], [0, 72]];
const turn = (f: (x: number, y: number) => [number, number]) => poly(right.map(([x, y]) => f(x, y)));

export const SHAPES: Shape[] = [
  { id: 'rect', name: '四角形', w: 240, h: 160, radius: '12px' },
  { id: 'pill', name: 'カプセル', w: 240, h: 80, radius: '999px' },
  { id: 'circle', name: '丸', w: 200, h: 200, radius: '50%', keep: true },
  { id: 'triangle', name: '三角', w: 220, h: 190, clip: 'polygon(50% 0%, 100% 100%, 0% 100%)', keep: true },
  { id: 'diamond', name: 'ひし形', w: 200, h: 200, clip: 'polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%)', keep: true },
  { id: 'hexagon', name: '六角形', w: 220, h: 190, clip: 'polygon(25% 0%, 75% 0%, 100% 50%, 75% 100%, 25% 100%, 0% 50%)', keep: true },
  { id: 'star', name: '星', w: 200, h: 190, clip: poly(star), keep: true },
  { id: 'heart', name: 'ハート', w: 200, h: 180, clip: poly(heart), keep: true },
  { id: 'bubble', name: '吹き出し', w: 300, h: 190, clip: poly(bubble), keep: true, hug: true },
  { id: 'arrow-right', name: '右の矢印', w: 200, h: 120, clip: turn((x, y) => [x, y]), keep: true },
  { id: 'arrow-left', name: '左の矢印', w: 200, h: 120, clip: turn((x, y) => [100 - x, y]), keep: true },
  { id: 'arrow-up', name: '上の矢印', w: 120, h: 200, clip: turn((x, y) => [y, 100 - x]), keep: true },
  { id: 'arrow-down', name: '下の矢印', w: 120, h: 200, clip: turn((x, y) => [y, x]), keep: true },
  { id: 'line', name: '横の線', w: 320, h: 4, line: 'x' },
  { id: 'vline', name: '縦の線', w: 4, h: 200, line: 'y', keep: true },
];
const BY_ID = new Map(SHAPES.map((s) => [s.id, s]));
export const shapeById = (id: string | null | undefined): Shape => BY_ID.get(id ?? '') ?? SHAPES[0];
export const shapeAttr = (id: string) => (id === 'rect' ? '' : ` data-shape="${id}"`);

// この要素が図形なら、その形。data-shape のない空の <div class="pe-…"> は四角形
export function shapeOf(n: HNode | null | undefined): Shape | null {
  if (!n || n.tag !== 'div' || n.children.length || n.text.trim()) return null;
  const id = n.attrs['data-shape'];
  if (id) return BY_ID.get(id) ?? null;
  return (n.attrs.class ?? '').split(/\s+/).some((c) => c.startsWith('pe-')) ? SHAPES[0] : null;
}
// 配置の計算に渡す、図形の性質
export const shapeTraits = (s: Shape | null | undefined): { keep?: true; hug?: true } => ({ ...(s?.keep ? { keep: true as const } : {}), ...(s?.hug ? { hug: true as const } : {}) });
export const traitsOf = (id: string | null | undefined) => shapeTraits(id ? BY_ID.get(id) : null);

// 形を決める CSS（どの図形からどの図形へ替えても、前の形が残らないよう、同じ項目を書く）
export const shapeCss = (s: Shape): [string, string][] => [['border-radius', s.radius ?? '0'], ['clip-path', s.clip ?? 'none']];
// 枠線や影が形に沿わない図形（切り抜いて作るもの・線）。色だけを選ばせる
export const colorOnly = (s: Shape) => !!s.clip || !!s.line;
