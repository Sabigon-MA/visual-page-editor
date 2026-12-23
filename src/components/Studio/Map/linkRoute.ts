// Pages のリンクの線の通り道。カードの配置は変えず、線の曲げ方だけを選んで、関係のないカードの上を通りにくくする。
// いくつかの曲げ方を試し、ほかのカード（少し余白を足した範囲）に入る長さがいちばん短いものを使う
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}
type Pt = [number, number];
type Seg = [Pt, Pt, Pt, Pt];

// 線とカードの間にとる余白（Map の座標）
export const LINE_MARGIN = 12;
const CELL = 240;
const SAMPLES = 20;

// カードを升目に入れておき、点の近くのカードだけを調べる
export class Obstacles {
  private cells = new Map<string, { key: string; b: Box }[]>();
  constructor(boxes: { key: string; b: Box }[]) {
    for (const o of boxes) {
      const m = LINE_MARGIN;
      for (let cx = Math.floor((o.b.x - m) / CELL); cx <= Math.floor((o.b.x + o.b.w + m) / CELL); cx++)
        for (let cy = Math.floor((o.b.y - m) / CELL); cy <= Math.floor((o.b.y + o.b.h + m) / CELL); cy++) {
          const k = `${cx},${cy}`;
          const list = this.cells.get(k);
          if (list) list.push(o);
          else this.cells.set(k, [o]);
        }
    }
  }
  // 点が、skip 以外のカード（余白込み）に入っていれば true
  hit(x: number, y: number, skip: Set<string>): boolean {
    const list = this.cells.get(`${Math.floor(x / CELL)},${Math.floor(y / CELL)}`);
    if (!list) return false;
    const m = LINE_MARGIN;
    return list.some((o) => !skip.has(o.key) && x > o.b.x - m && x < o.b.x + o.b.w + m && y > o.b.y - m && y < o.b.y + o.b.h + m);
  }
  // x の範囲にかかるカードの上端・下端（通り道の候補）
  edgesIn(x0: number, x1: number, skip: Set<string>): number[] {
    const out = new Set<number>();
    for (const list of this.cells.values())
      for (const o of list) if (!skip.has(o.key) && o.b.x + o.b.w > x0 && o.b.x < x1) out.add(o.b.y - LINE_MARGIN - 8).add(o.b.y + o.b.h + LINE_MARGIN + 8);
    return [...out];
  }
}

const at = (s: Seg, t: number): Pt => {
  const u = 1 - t;
  const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
  return [a * s[0][0] + b * s[1][0] + c * s[2][0] + d * s[3][0], a * s[0][1] + b * s[1][1] + c * s[2][1] + d * s[3][1]];
};
// 線がカードに入る割合（0〜1）
function cost(segs: Seg[], obs: Obstacles, skip: Set<string>): number {
  let n = 0;
  for (const s of segs) for (let i = 1; i < SAMPLES; i++) if (obs.hit(...at(s, i / SAMPLES), skip)) n++;
  return n / (segs.length * (SAMPLES - 1));
}
const d = (segs: Seg[]) => `M${r(segs[0][0])} ` + segs.map((s) => `C${r(s[1])} ${r(s[2])} ${r(s[3])}`).join(' ');
const r = (p: Pt) => `${Math.round(p[0] * 10) / 10},${Math.round(p[1] * 10) / 10}`;

// 2 枚のカードの間の線（SVG の path）。avoid を渡すと、関係のないカードを避ける曲げ方を選ぶ
export const routeLink = (a: Box, b: Box, keys: [string, string], avoid?: Obstacles) => d(routeSegs(a, b, keys, avoid));
// 線がほかのカード（余白込み）に入る割合（試験用）
export const routeCost = (a: Box, b: Box, keys: [string, string], avoid: Obstacles, use: Obstacles | null = avoid) => cost(routeSegs(a, b, keys, use ?? undefined), avoid, new Set(keys));

function routeSegs(a: Box, b: Box, keys: [string, string], avoid?: Obstacles): Seg[] {
  // 行きと帰りの線が重ならないよう、右向きは少し上、左向きは少し下を通す。
  // 同じ列どうし（上下に並ぶカード）は右側に回り込む線にする
  const same = Math.abs(b.x - a.x) < a.w / 2;
  const right = same || b.x > a.x;
  const off = same ? (b.y > a.y ? -8 : 8) : right ? -8 : 8;
  // 線の端はカードの縁から少し離す（矢印の先がカードの縁に重ならないように）
  const x1 = right ? a.x + a.w + 2 : a.x - 2;
  const x2 = same ? b.x + b.w + 4 : right ? b.x - 4 : b.x + b.w + 4;
  const y1 = a.y + a.h / 2 + off;
  const y2 = b.y + b.h / 2 + off;
  const dir1 = right ? 1 : -1;
  const dir2 = same ? -1 : right ? 1 : -1;
  const c = same ? 48 + Math.abs(y2 - y1) / 6 : Math.max(40, Math.abs(x2 - x1) / 2);
  const plain: Seg[] = [[[x1, y1], [x1 + dir1 * c, y1], [x2 - dir2 * c, y2], [x2, y2]]];
  if (!avoid) return plain;
  const skip = new Set(keys);
  const base = cost(plain, avoid, skip);
  if (base === 0) return plain;
  // 候補：カードの上か下のすき間を通る線
  const lo = Math.min(x1, x2), hi = Math.max(x1, x2);
  const cands: Seg[][] = [];
  if (same) {
    // 上下に並ぶカード：列の右のすき間をまっすぐ縦に通る線と、右へのふくらみを大きくして間のカードの右を回る線
    const g = 30;
    const sg = y2 > y1 ? 1 : -1;
    const gx = Math.max(x1, x2) + g;
    cands.push([
      [[x1, y1], [x1 + g * 0.6, y1], [gx, y1], [gx, y1 + sg * g]],
      [[gx, y1 + sg * g], [gx, y1 + sg * g + (y2 - y1 - 2 * sg * g) / 3], [gx, y2 - sg * g - (y2 - y1 - 2 * sg * g) / 3], [gx, y2 - sg * g]],
      [[gx, y2 - sg * g], [gx, y2], [x2 + g * 0.6, y2], [x2, y2]],
    ]);
    for (const k of [1.6, 2.4, 3.4]) cands.push([[[x1, y1], [x1 + c * k, y1], [x2 + c * k, y2], [x2, y2]]]);
  } else {
    const midY = (y1 + y2) / 2;
    // 横に通る高さの候補：行き先・出どころと同じ高さ（すき間を縦に通ってから横へ）と、間のカードのすぐ上・すぐ下
    const ys = [y2, y1, ...avoid.edgesIn(lo, hi, skip).filter((y) => Math.abs(y - midY) < 260 + Math.abs(y2 - y1) / 2).sort((p, q) => Math.abs(p - midY) - Math.abs(q - midY)).slice(0, 10)];
    // カードの横のすき間（列の間）で曲がり、すき間を横に通って、行き先の手前でまた曲がる
    const sw = Math.min(44, (hi - lo) / 3);
    for (const wy of ys) {
      const p1: Pt = [x1 + dir1 * sw, wy];
      const p2: Pt = [x2 - dir2 * sw, wy];
      const k = sw * 0.6;
      cands.push([
        [[x1, y1], [x1 + dir1 * k, y1], [p1[0] - dir1 * k, wy], p1],
        [p1, [p1[0] + (p2[0] - p1[0]) / 3, wy], [p2[0] - (p2[0] - p1[0]) / 3, wy], p2],
        [p2, [p2[0] + dir2 * k, wy], [x2 - dir2 * k, y2], [x2, y2]],
      ]);
    }
  }
  let best = plain, bestCost = base, bestDev = 0;
  for (const s of cands) {
    const k = cost(s, avoid, skip);
    const dev = same ? (s.length > 1 ? 0 : Math.abs(s[0][1][0] - x1)) : Math.abs(s[0][3][1] - (y1 + y2) / 2);
    // 少しだけ良くなる程度なら、遠回りしない
    if (k < bestCost - 0.02 || (Math.abs(k - bestCost) <= 0.02 && k < base && dev < bestDev)) {
      best = s;
      bestCost = k;
      bestDev = dev;
    }
  }
  return best;
}
