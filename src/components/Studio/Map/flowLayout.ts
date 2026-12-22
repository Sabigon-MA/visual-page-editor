// Page Flow の全体図の配置。Pages の配置（列と上下の順）とグループをもとに、その場で計算する（保存しない・Pages の配置は変えない）。
// Page Flow のカードはリンクの行があるぶん高いので、同じ列の中で重ならないよう下へずらす
import { groupBox, type MapData, type MapNode } from '../../../doc/map';

export const FW = 236; // カードの幅
export const HEAD = 40; // 名前とファイル
export const THUMB = 70; // 縮小画像（下の余白を含む）
export const ROW = 26;
export const MAX_ROWS = 12; // これより多いリンクは「ほか N 件」にまとめる（一覧で見る）
const CONCEPT_H = 64;
const GAP_X = 96;
const GAP_Y = 28;

export interface FlowBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export const rowsShown = (n: number) => Math.min(n, MAX_ROWS);
export function cardHeight(node: MapNode, links: number): number {
  if (node.kind === 'concept') return CONCEPT_H;
  const rows = rowsShown(links) + (links > MAX_ROWS ? 1 : 0);
  return HEAD + THUMB + (rows ? rows * ROW + 7 : 0) + 4;
}
// 行の真ん中の高さ（カードの上からの距離）
export const rowY = (i: number) => HEAD + THUMB + 4 + Math.min(i, MAX_ROWS) * ROW + ROW / 2;

export function flowLayout(map: MapData, nodes: MapNode[], linkCount: (key: string) => number): { pos: Record<string, FlowBox>; groups: { id: string; name: string; box: FlowBox }[] } {
  const list = nodes.filter((n) => map.pos[n.key]).sort((a, b) => map.pos[a.key].x - map.pos[b.key].x || map.pos[a.key].y - map.pos[b.key].y);
  // Pages で左右の位置が近いカードを 1 つの列にまとめる
  const cols: MapNode[][] = [];
  let colX = -Infinity;
  for (const n of list) {
    const x = map.pos[n.key].x;
    if (x > colX + 140) {
      cols.push([]);
      colX = x;
    }
    cols[cols.length - 1].push(n);
  }
  const pos: Record<string, FlowBox> = {};
  let prevX = -Infinity;
  for (const col of cols) {
    const x0 = map.pos[col[0].key].x;
    const X = Math.max(Math.round(x0 * 1.2), prevX + FW + GAP_X);
    prevX = X;
    let bottom = -Infinity;
    for (const n of [...col].sort((a, b) => map.pos[a.key].y - map.pos[b.key].y)) {
      const h = cardHeight(n, linkCount(n.key));
      const Y = Math.max(map.pos[n.key].y, bottom + GAP_Y);
      pos[n.key] = { x: X, y: Y, w: FW, h };
      bottom = Y + h;
    }
  }
  // グループの枠（Pages と同じメンバー。Page Flow の配置で囲む）
  const fake = { ...map, pos: Object.fromEntries(Object.entries(pos).map(([k, b]) => [k, { x: b.x, y: b.y }])) };
  const groups = map.groups
    .map((g) => {
      const ms = g.members.filter((k) => pos[k]);
      if (!ms.length) return null;
      const b0 = groupBox(fake, { ...g, members: ms })!;
      const right = Math.max(...ms.map((k) => pos[k].x + pos[k].w)) + 14;
      const bottom = Math.max(...ms.map((k) => pos[k].y + pos[k].h)) + 14;
      return { id: g.id, name: g.name, box: { x: b0.x, y: b0.y, w: right - b0.x, h: bottom - b0.y } };
    })
    .filter((g): g is { id: string; name: string; box: FlowBox } => !!g);
  return { pos, groups };
}

export function flowBounds(pos: Record<string, FlowBox>): FlowBox | null {
  const bs = Object.values(pos);
  if (!bs.length) return null;
  const x = Math.min(...bs.map((b) => b.x)) - 30;
  const y = Math.min(...bs.map((b) => b.y)) - 60;
  return { x, y, w: Math.max(...bs.map((b) => b.x + b.w)) + 30 - x, h: Math.max(...bs.map((b) => b.y + b.h)) + 30 - y };
}
