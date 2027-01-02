// 自由配置 案D-3 改善版（UX-02.2-B）の計算。画面（DOM）には触らない、形と文字だけの計算。
// 試作 v2（FreeLayout-Plan-D-Prototype-v2 の js/gen.js）の方式を、本体の HTML・CSS を正とする仕組みに合わせて移したもの。
//
// - 座標は「基準の幅 1280px のときの、エリアの左上からの位置」（置いたときの位置＝設計の位置）。x・w は横、y・h は縦（px）
//   文章の h は「置いたときの高さ」。文字が増えて伸びた分はモデルに入れない（行が伸びて、下の要素を押し下げる）
// - エリア（section.pe-free.pe-XXXXX）は、ページの端から端までのグリッド。中央の列（最大 1080px）と左右の余白に、名前付きの線を引く
//   要素は grid-row: pe-x-t / pe-x-b、grid-column: pe-x-l / pe-x-r の線で置く
// - 独立した列の入れ物（<div class="pe-col pe-XXXXX">）は、PageEdit が作った要素の 2 つ以上のまとまりだけ。行は自分で持ち、列は subgrid
//   利用者が書いた HTML の要素は入れ物に入れない・並べ替えない
// - 配置の CSS は css/pageedit-layout.css（style.css より先に読み込む）。操作のたびに、変わったルールだけを書き換える（patchGridCss）
//   書き換えるルールが手で直されていたら、何も書かずに止める
// - 帯の記憶（境目の近くで入れ物を作り直さないため）は、編集中のメモリーだけに持つ。ファイルには残さない
import { classList, type HNode } from './html';
import { traitsOf } from './shapes';

export const LAYOUT_FILE = 'css/pageedit-layout.css';
export const REF_W = 1280;
export const CW = 1080;
export const CL = 100;
export const CR = CL + CW;
export const GRID_PAD = 40; // エリアの高さ：中身のいちばん下＋この余白
export const BLANK_H = 520;
export const HYST = 12; // 入れ物を作り直さない幅（px）
export const SP = '(max-width: 767px)';
export const WRAP_CLASS = 'pe-col';

export type GKind = 'heading' | 'text' | 'button' | 'image' | 'rect';
export const TEXT_KINDS = new Set<GKind>(['heading', 'text', 'button']);
const MEDIA_KINDS = new Set<GKind>(['image', 'rect']);

export interface GEl {
  id: string; // 配置用のクラス（pe-xxxxx）
  kind: GKind;
  x: number;
  y: number;
  w: number;
  h: number;
  z: number;
  keep?: boolean; // 縦横の比を保つ図形（丸・星など。kind は rect）
  hug?: boolean; // keep のうち、上に文字があるときは文字を包むことを優先する図形（吹き出し）
  user?: boolean; // 利用者が書いた HTML（入れ物に入れない・並べ替えない）
}

export interface GPage {
  els: GEl[];
  minH: number; // エリアの高さの下限（0：中身に合わせる）
}

// 前の形（少しの移動で入れ物や帯を作り直さないため）。wrapOf：要素 → 入れ物、bands：要素 → 帯（編集中だけ）
// fixed：入れ物を今のまま変えない（HTML の形を変えると手書きの CSS や JavaScript に影響するおそれがあるとき）
export interface GPrev {
  wrapOf?: Map<string, string> | null;
  bands?: Map<string, string> | null;
  fixed?: Map<string, string> | null;
  // 書き出す HTML の並び（要素のクラス）。スマホの行はこの順に置く（読み上げ・キーボードの順と、スマホの見た目の順を合わせる）。
  // ないときは、作った並び（order）の順
  htmlOrder?: string[] | null;
  legacyPhone?: boolean; // 前の版の書き方（スマホの行を要素ごとの読む順で置く）。それで書いたファイルを読み直すときだけ
  oldPhoto?: boolean; // UX-03 の仕上げより前の書き方（スマホで、上に文字のある写真の高さを決めていない）。それで書いたファイルを読み直すときだけ
}

export interface GRule {
  sel: string;
  media: string | null;
  decls: [string, string][];
}

export type GUnit = string | { wrap: string; ids: string[] };

export interface GOut {
  rules: GRule[];
  order: GUnit[]; // HTML の並び（読む順）
  wrappers: { key: string; ids: string[]; t: number; E: number[] }[];
  wrapOf: Map<string, string>;
  bandOf: Map<string, string>;
  rowsE: number[]; // エリアの行の線（設計の y）
  colsX: number[]; // エリアの列の線（設計の x）
  H: number;
}

const n1 = (v: number) => Math.round(v * 10) / 10;
const px = (v: number) => `${n1(v)}px`;

// --- 共通のルール（すべてのエリア） ---
export const BASE_RULES: GRule[] = [
  { sel: '.pe-free', media: null, decls: [['position', 'relative'], ['isolation', 'isolate']] },
  // 狭い幅で長い英単語や URL がはみ出さないよう、折り返す（:where で強さ 0。手書きの CSS が勝つ）
  { sel: '.pe-free :where(h1, h2, h3, h4, h5, h6, p, a, li, span)', media: null, decls: [['overflow-wrap', 'anywhere']] },
];

// 置いた場所の種類（基準の幅で）
export function region(e: { x: number; w: number }): 'full' | 'content' | 'left' | 'right' | 'wide' {
  if (e.x <= 2 && e.x + e.w >= REF_W - 2) return 'full';
  if (e.x >= CL - 2 && e.x + e.w <= CR + 2) return 'content';
  if (e.x < CL - 2 && e.x + e.w <= CR + 2) return 'left';
  if (e.x >= CL - 2) return 'right';
  return 'wide';
}

export const overlapBox = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }, t = 0.5) =>
  a.x < b.x + b.w - t && b.x < a.x + a.w - t && a.y < b.y + b.h - t && b.y < a.y + a.h - t;

// ボタンの文字を 1 行に入れる幅 w にするときの、位置と幅（縮めない。セクションの左右の端は超えない）。
// 1) 右へ広げる 2) 右に入りきらない・ほかのものに新しく重なるときは、左へも広げる（右に寄せられるだけ寄せる）
// 3) それでも新しく重なるときは広げない（null：今までどおり折り返す）。もともと重なっているもの（下の写真など）は数えない
export function widenButton(e: GEl, w: number, others: GEl[]): { x: number; w: number } | null {
  const nw = Math.round(w * 10) / 10;
  if (nw <= e.w + 0.5 || nw > REF_W + 0.05) return null;
  const hits = others.filter((o) => o.id !== e.id && !overlapBox(e, o));
  const free = (x: number) => !hits.some((o) => overlapBox({ x, y: e.y, w: nw, h: e.h }, o));
  // 置ける左の位置：今のボタンを覆うまま（right ≥ 今の右端）、セクションの中
  const hi = Math.min(e.x, REF_W - nw);
  const lo = Math.max(0, e.x + e.w - nw);
  if (hi === e.x && free(e.x)) return { x: e.x, w: nw };
  // 右に寄せられるだけ寄せる：右端か、ぶつかるものの左端に合わせる位置を、右から順に試す
  const at = [hi, ...hits.map((o) => o.x - nw)].map((x) => Math.floor(x * 10) / 10).filter((x) => x >= lo - 0.05 && x <= hi + 0.05).sort((p, q) => q - p);
  for (const x of at) if (free(x)) return { x: Math.max(0, x), w: nw };
  return null;
}

// 上に何かが重なっている写真・四角形（背景として、重なる行と一緒に伸ばす）
function backgrounds(els: GEl[]): Set<string> {
  const out = new Set<string>();
  for (const e of els) if (MEDIA_KINDS.has(e.kind) && els.some((o) => o !== e && o.z > e.z && overlapBox(o, e))) out.add(e.id);
  return out;
}
const overlapsAny = (e: GEl, els: GEl[]) => els.some((o) => o !== e && overlapBox(o, e));

export function areaHeight(page: GPage): number {
  if (!page.els.length) return Math.max(page.minH || 0, BLANK_H);
  const bottom = Math.max(...page.els.map((e) => e.y + e.h));
  return Math.max(page.minH || 0, bottom + GRID_PAD);
}

function uniq(vals: number[]): number[] {
  const s = [...vals].sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of s) if (!out.length || v - out[out.length - 1] >= 0.5) out.push(v);
  return out;
}
const near = (E: number[], v: number) => {
  let best = 0;
  for (let i = 1; i < E.length; i++) if (Math.abs(E[i] - v) < Math.abs(E[best] - v)) best = i;
  return best;
};

interface RowItem { key: string; t: number; b: number; text: boolean; fluid?: boolean }
// 縦の行。文字の下で終わる行：minmax(置いたときの高さ, auto)（文字が増えたら伸び、戻ったら置いたときの高さに戻る）
// 縦横比で縮む画像の下で終わる行：auto
function buildRows(items: RowItem[], H: number): { E: number[]; value: string } {
  const E = uniq([0, H, ...items.flatMap((i) => [i.t, i.b])]);
  const names: string[][] = E.map(() => []);
  for (const it of items) {
    names[near(E, it.t)].push(`${it.key}-t`);
    names[near(E, it.b)].push(`${it.key}-b`);
  }
  for (const n of names) n.sort();
  const tracks: string[] = [];
  for (let i = 0; i < E.length - 1; i++) {
    const s = E[i + 1] - E[i];
    const ends = items.filter((it) => Math.abs(it.b - E[i + 1]) < 0.6);
    if (ends.some((it) => it.text)) tracks.push(`minmax(${px(s)}, auto)`);
    else if (ends.some((it) => it.fluid)) tracks.push('auto');
    else tracks.push(px(s));
  }
  return { E, value: trackList(tracks, names) };
}
function trackList(tracks: string[], names: string[][]): string {
  const parts: string[] = [];
  for (let i = 0; i < tracks.length; i++) parts.push(`${names[i]?.length ? `[${names[i].join(' ')}] ` : ''}${tracks[i]}`);
  const last = names[tracks.length];
  if (last?.length) parts.push(`[${last.join(' ')}]`);
  return parts.length > 3 ? `\n${parts.join('\n')}` : parts.join(' ');
}

// 列：ページ全体（0〜1280px）に線を作る。
//   中央の列の中：calc(var(--pe-cw) * Δ / 1080)（中央の列と一緒に伸び縮みする）
//   左右の余白の中：min(Δpx, 余白 × Δ/200)。余白が 100px 以上なら置いたとおりの距離。狭くなると同じ割合で縮む
//   いちばん外側：余白から内側の線の分を引いた残り（1fr だと左右に同じだけ分けられて、片側だけに線があるとずれる）
function buildCols(items: { key: string; l: number; r: number }[]): { X: number[]; value: string } {
  const snapX = (v: number) => (v <= 0.5 ? 0 : v >= REF_W - 0.5 ? REF_W : Math.abs(v - CL) < 0.5 ? CL : Math.abs(v - CR) < 0.5 ? CR : v);
  const X = uniq([0, CL, CR, REF_W, ...items.flatMap((i) => [snapX(i.l), snapX(i.r)])]);
  const names: string[][] = X.map(() => []);
  for (const it of items) {
    names[near(X, snapX(it.l))].push(`${it.key}-l`);
    names[near(X, snapX(it.r))].push(`${it.key}-r`);
  }
  for (const n of names) n.sort();
  const iCL = near(X, CL);
  const iCR = near(X, CR);
  const tag = (i: number) => [...(i === 0 ? ['full-start'] : []), ...(i === iCL ? ['content-start'] : []), ...(i === iCR ? ['content-end'] : []), ...(i === X.length - 1 ? ['full-end'] : []), ...names[i]];
  const M = '(100% - var(--pe-cw))';
  const outer = (D: number) => (D < 0.05 ? `calc(${M} / 2)` : `max(${M} / 2 - ${px(D)}, ${M} * ${n1(100 - D)} / 200)`);
  const parts: string[] = [];
  for (let i = 0; i < X.length - 1; i++) {
    const a = X[i];
    const b = X[i + 1];
    const d = b - a;
    let t: string;
    if (b <= CL + 0.01) t = i === 0 ? outer(CL - b) : `min(${px(d)}, ${M} * ${n1(d)} / 200)`;
    else if (a >= CR - 0.01) t = i === X.length - 2 ? outer(a - CR) : `min(${px(d)}, ${M} * ${n1(d)} / 200)`;
    else t = `calc(var(--pe-cw) * ${n1(d)} / ${CW})`;
    const nm = tag(i);
    parts.push(`${nm.length ? `[${nm.join(' ')}] ` : ''}${t}`);
  }
  parts.push(`[${tag(X.length - 1).join(' ')}]`);
  return { X, value: `\n${parts.join('\n')}` };
}

// --- 帯（縦に重ならない区切り）と、その中の独立した列（横に重ならないまとまり） ---
interface Box2 { id: string; t: number; b: number; l: number; r: number; e?: GEl; w?: { key: string } }
const idOf = (x: Box2) => (x.e ? x.e.id : x.w ? x.w.key : x.id);
const sameW = (prev: GPrev | null, a: Box2, b: Box2) => !!(prev?.wrapOf && prev.wrapOf.get(idOf(a)) && prev.wrapOf.get(idOf(a)) === prev.wrapOf.get(idOf(b)));
const diffW = (prev: GPrev | null, a: Box2, b: Box2) => !!(prev?.wrapOf && (prev.wrapOf.get(idOf(a)) || prev.wrapOf.get(idOf(b))) && prev.wrapOf.get(idOf(a)) !== prev.wrapOf.get(idOf(b)));
function bands(boxes: Box2[], prev: GPrev | null): Box2[][] {
  const s = [...boxes].sort((a, b) => a.t - b.t || a.l - b.l);
  const out: Box2[][] = [];
  let cur: Box2[] | null = null;
  let bottom = -Infinity;
  const B = prev?.bands ?? null;
  for (const b of s) {
    // 同じ帯（入れ物）だった要素とは HYST px 離れるまで分けない。違う帯（入れ物）だった要素とは HYST px 重なるまでまとめない
    const sameB = (x: Box2) => !!(B && B.get(idOf(x)) && B.get(idOf(x)) === B.get(idOf(b)));
    const diffB = (x: Box2) => !!(B && B.get(idOf(x)) && B.get(idOf(b)) && B.get(idOf(x)) !== B.get(idOf(b)));
    let th = -1;
    if (cur && B && cur.some(sameB)) th = HYST;
    else if (cur && B && cur.some(diffB)) th = -HYST;
    else if (cur && prev && cur.some((x) => sameW(prev, x, b))) th = HYST;
    else if (cur && prev && cur.some((x) => diffW(prev, x, b))) th = -HYST;
    if (!cur || b.t >= bottom + th) {
      cur = [];
      out.push(cur);
      bottom = b.b;
    } else bottom = Math.max(bottom, b.b);
    cur.push(b);
  }
  return out;
}
function groups(band: Box2[], prev: GPrev | null): Box2[][] {
  const s = [...band].sort((a, b) => a.l - b.l);
  const out: Box2[][] = [];
  let cur: Box2[] | null = null;
  let right = -Infinity;
  for (const b of s) {
    let th = -1;
    if (cur && prev) {
      if (cur.some((x) => sameW(prev, x, b))) th = HYST;
      else if (cur.some((x) => diffW(prev, x, b))) th = -HYST;
    }
    if (!cur || b.l >= right + th) {
      cur = [];
      out.push(cur);
      right = b.r;
    } else right = Math.max(right, b.r);
    cur.push(b);
  }
  return out.map((g) => g.sort((a, b) => a.t - b.t || a.l - b.l));
}
function gapsOf(band: Box2[]): [number, number][] {
  const s = band.map((b) => [b.l, b.r] as [number, number]).sort((a, b) => a[0] - b[0]);
  const out: [number, number][] = [];
  let r = s[0][1];
  for (const [l, rr] of s.slice(1)) {
    if (l > r + 0.5) out.push([r, l]);
    r = Math.max(r, rr);
  }
  return out;
}
function columnBands(boxes: Box2[], prev: GPrev | null): Box2[][] {
  const out: Box2[][] = [];
  for (const items of bands(boxes, prev)) {
    const last = out[out.length - 1];
    if (last && gapsOf(last).length && groups(items, prev).length === 1 && gapsOf([...last, ...items]).length) {
      last.push(...items);
      continue;
    }
    out.push([...items]);
  }
  return out;
}
function readingOrder(boxes: Box2[], prev: GPrev | null): Box2[] {
  const out: Box2[] = [];
  for (const band of columnBands(boxes, prev)) for (const g of groups(band, prev)) out.push(...g);
  return out;
}

interface Wrap { key: string; members: Box2[]; t: number; b: number; l: number; r: number; rows?: { E: number[]; value: string } }
// 入れ物：PageEdit が作った要素の 2 つ以上のまとまりだけ。前の入れ物を覚えて、少しの移動では作り直さない
function wrappersOf(boxes: Box2[], prev: GPrev | null, newKey: () => string): { wrappers: Wrap[]; wrapped: Map<string, Wrap> } {
  const wrappers: Wrap[] = [];
  const wrapped = new Map<string, Wrap>();
  const make = (key: string, g: Box2[]) => {
    const w: Wrap = { key, members: g, t: Math.min(...g.map((b) => b.t)), b: Math.max(...g.map((b) => b.b)), l: Math.min(...g.map((b) => b.l)), r: Math.max(...g.map((b) => b.r)) };
    wrappers.push(w);
    for (const b of g) wrapped.set(b.e!.id, w);
  };
  if (prev?.fixed) {
    // 入れ物を今のまま（中の要素も今のまま）
    const by = new Map<string, Box2[]>();
    for (const b of boxes) {
      const k = prev.fixed.get(b.e!.id);
      if (k) by.set(k, [...(by.get(k) ?? []), b]);
    }
    for (const [k, g] of by) make(k, g.sort((a, b) => a.t - b.t || a.l - b.l));
    return { wrappers, wrapped };
  }
  for (const band of columnBands(boxes, prev)) {
    const gs = groups(band, prev);
    if (gs.length < 2 || !gs.some((g) => g.length > 1)) continue;
    if (band.some((b) => region(b.e!) === 'full' || b.e!.user)) continue;
    for (const g of gs) {
      if (g.length < 2) continue; // 1 つだけの列は入れ物にしない（HTML を変えない）
      const used = new Set(wrappers.map((w) => w.key));
      const old = prev?.wrapOf ? g.map((b) => prev.wrapOf!.get(b.e!.id)).find((k): k is string => !!k && !used.has(k)) : undefined;
      make(old ?? newKey(), g);
    }
  }
  return { wrappers, wrapped };
}

// エリアの配置のルールと、HTML の並び。area：エリアの配置用のクラス
export function generateGrid(area: string, page: GPage, prev: GPrev | null, newKey: () => string): GOut {
  const els = page.els;
  const H = areaHeight(page);
  const bgs = backgrounds(els);
  const R: GRule[] = [];
  const boxes: Box2[] = els.map((e) => ({ id: e.id, e, l: e.x, r: e.x + e.w, t: e.y, b: e.y + e.h }));
  const { wrappers, wrapped } = wrappersOf(boxes, prev, newKey);
  const cols = buildCols([...boxes.map((b) => ({ key: b.id, l: b.l, r: b.r })), ...wrappers.map((w) => ({ key: w.key, l: w.l, r: w.r }))]);
  const fluid = (e: GEl) => (e.kind === 'image' || !!e.keep) && !bgs.has(e.id);
  const direct = boxes.filter((b) => !wrapped.has(b.id));
  const rowItems: RowItem[] = [
    ...direct.map((b) => ({ key: b.id, t: b.t, b: b.b, text: TEXT_KINDS.has(b.e!.kind), fluid: fluid(b.e!) })),
    ...wrappers.map((w) => ({ key: w.key, t: w.t, b: w.b, text: true })),
  ];
  const rows = els.length ? buildRows(rowItems, H) : null;
  const areaDecls: [string, string][] = [['display', 'grid'], ['align-content', 'start'], ['--pe-cw', 'min(1080px, 100% - 48px)'], ['grid-template-columns', cols.value]];
  if (rows) areaDecls.push(['grid-template-rows', rows.value]);
  else areaDecls.push(['min-height', px(H)]);
  R.push({ sel: `.${area}`, media: null, decls: areaDecls });
  for (const w of wrappers) {
    w.rows = buildRows(w.members.map((b) => ({ key: b.id, t: b.t - w.t, b: b.b - w.t, text: TEXT_KINDS.has(b.e!.kind), fluid: fluid(b.e!) })), w.b - w.t);
    R.push({ sel: `.${w.key}`, media: null, decls: [['grid-column', `${w.key}-l / ${w.key}-r`], ['grid-row', `${w.key}-t / ${w.key}-b`], ['display', 'grid'], ['grid-template-columns', 'subgrid'], ['grid-template-rows', w.rows.value], ['align-content', 'start']] });
  }
  for (const b of boxes) {
    const e = b.e!;
    const d: [string, string][] = [['grid-row', `${e.id}-t / ${e.id}-b`], ['grid-column', `${e.id}-l / ${e.id}-r`], ['margin', '0']];
    if (bgs.has(e.id) && e.keep && !e.hug) {
      // 上に文字のある丸・星など：列が縮んでも比を保つ（上下に伸ばすと、タブレットの幅で丸がつぶれる）。
      // 縮んだ分の半分だけ下げて、上の文字と中心をそろえる（100% は列の幅。PC の幅では 0）
      d.push(['width', '100%'], ['align-self', 'start'], ['margin-top', `calc((${px(e.h)} - 100% * ${n1(e.h)} / ${n1(e.w)}) / 2)`], ['height', 'auto'], ['aspect-ratio', `${n1(e.w)} / ${n1(e.h)}`], ['contain', 'size']);
    } else if (bgs.has(e.id)) {
      d.push(['width', '100%'], ['align-self', 'stretch'], ['height', 'auto'], ['contain', 'size']);
      if (e.kind === 'image') d.push(['object-fit', 'cover']);
    } else if (e.kind === 'image') d.push(['width', '100%'], ['height', 'auto'], ['aspect-ratio', `${n1(e.w)} / ${n1(e.h)}`], ['object-fit', 'cover'], ['align-self', 'start']);
    else if (e.keep) d.push(['width', '100%'], ['height', 'auto'], ['aspect-ratio', `${n1(e.w)} / ${n1(e.h)}`], ['align-self', 'start']);
    else if (e.kind === 'rect') d.push(['height', px(e.h)], ['align-self', 'start']);
    else d.push(['align-self', 'start']);
    if (overlapsAny(e, els)) d.push(['z-index', String(e.z)]);
    R.push({ sel: `.${e.id}`, media: null, decls: d });
  }
  const units: Box2[] = [...direct, ...wrappers.map((w) => ({ id: w.key, t: w.t, b: w.b, l: w.l, r: w.r, w }))];
  let order: GUnit[] = readingOrder(units, prev).map((u) => (u.w ? { wrap: u.w.key, ids: (u.w as Wrap).members.map((m) => m.id) } : u.id));
  // 帯の記憶（次の操作で、境目の近くの小さな移動で帯が分かれたりまとまったりしないため）
  const bandOf = new Map<string, string>();
  for (const band of columnBands(boxes, prev)) for (const x of band) bandOf.set(idOf(x), `b-${idOf(band[0])}`);
  for (const band of columnBands(units, prev)) for (const x of band) if (!bandOf.has(idOf(x))) bandOf.set(idOf(x), `u-${idOf(band[0])}`);
  // 利用者が書いた HTML の要素は、もとの並びの位置から動かさない
  const users = els.map((e, i) => [e, i] as const).filter(([e]) => e.user && !wrapped.has(e.id));
  if (users.length) {
    order = order.filter((x) => typeof x !== 'string' || !els.find((e) => e.id === x)!.user);
    for (const [e, i] of users) order.splice(Math.min(i, order.length), 0, e.id);
  }
  R.push(...phoneRules(area, boxes, bgs, wrappers, prev?.legacyPhone ? null : (prev?.htmlOrder ?? orderIds(order)), !!prev?.oldPhoto));
  const wrapOf = new Map<string, string>();
  for (const w of wrappers) for (const m of w.members) wrapOf.set(m.id, w.key);
  return { rules: [...BASE_RULES, ...R], order, wrappers: wrappers.map((w) => ({ key: w.key, ids: w.members.map((m) => m.id), t: w.t, E: w.rows!.E })), wrapOf, bandOf, rowsE: rows ? rows.E : [0, H], colsX: cols.X, H };
}

// スマホ（767px 以下）：1 列に並べる。写真の上の文字は、写真を何行にもまたがらせて、文字を 1 行ずつ置く
function phoneRules(area: string, boxes: Box2[], bgs: Set<string>, wrappers: Wrap[], flat: string[] | null, oldPhoto: boolean): GRule[] {
  const R: GRule[] = [];
  R.push({ media: SP, sel: `.${area}`, decls: [['grid-template-columns', '[full-start] 16px [content-start] minmax(0, 1fr) [content-end] 16px [full-end]'], ['grid-template-rows', 'none'], ['row-gap', '16px'], ['padding-block', '24px']] });
  for (const w of wrappers) R.push({ media: SP, sel: `.${w.key}`, decls: [['display', 'contents']] });
  const inBg = new Map<string, string>();
  for (const b of boxes) {
    const e = b.e!;
    if (bgs.has(e.id)) continue;
    const cx = e.x + e.w / 2;
    const cy = e.y + e.h / 2;
    const host = boxes.filter((h) => bgs.has(h.id) && h.e!.z < e.z && cx >= h.e!.x && cx <= h.e!.x + h.e!.w && cy >= h.e!.y && cy <= h.e!.y + h.e!.h).sort((p, q) => p.e!.w * p.e!.h - q.e!.w * q.e!.h)[0];
    if (host) inBg.set(e.id, host.id);
  }
  const units: (Box2 & { box: Box2; items: Box2[] })[] = [];
  for (const b of boxes) {
    if (inBg.has(b.id)) continue;
    const items = boxes.filter((x) => inBg.get(x.id) === b.id).sort((p, q) => p.e!.y - q.e!.y || p.e!.x - q.e!.x);
    units.push({ ...b, box: b, items });
  }
  let k = 1;
  // HTML の並びの順（写真の上の文字は、写真の位置）。並びにないものは最後に、読む順で
  const read = readingOrder(units, null) as typeof units;
  const pos = new Map((flat ?? []).map((id, i) => [id, i]));
  const seq = flat ? read.map((u, i) => ({ u, k: pos.get(u.id) ?? 1e6 + i })).sort((a, b) => a.k - b.k).map((x) => x.u) : read;
  for (const u of seq) {
    const e = u.box.e!;
    const full = region(e) === 'full';
    if (u.items.length) {
      const n = u.items.length;
      const d: [string, string][] = [['grid-row', `${k} / ${k + n + 2}`], ['grid-column', e.keep ? 'content' : 'full']];
      // 写真（背景の四角形）の高さ：PC の「大きさを中身で決めない（contain: size）」を外し、PC と同じ縦横の比にする。
      // 文字が多くて比の高さに入りきらないときは、文字に合わせて伸びる（align-self: stretch は PC のルールのまま）
      if (e.keep && !e.hug) d.push(['margin-top', '0']);
      if (!oldPhoto) d.push(['contain', 'none'], ['height', 'auto'], ['aspect-ratio', `${Math.round(e.w)} / ${Math.round(e.h)}`]);
      R.push({ media: SP, sel: `.${e.id}`, decls: d });
      u.items.forEach((it, i) => R.push({ media: SP, sel: `.${it.id}`, decls: [...phoneItem(it.e!, k + 1 + i, false), ...(e.keep ? insideShape(it.e!, e) : [])] }));
      k += n + 2;
    } else {
      R.push({ media: SP, sel: `.${e.id}`, decls: phoneItem(e, k, full) });
      k += 1;
    }
  }
  return R;
}
// 図形の上の文字：スマホでも、図形の中の同じ場所に収める（左右のすき間を、図形の幅に対する割合で写す）
function insideShape(it: GEl, host: GEl): [string, string][] {
  const side = (v: number) => `${n1(Math.max(0, Math.min(40, (v / host.w) * 100)))}%`;
  return [['margin-left', side(it.x - host.x)], ['margin-right', side(host.x + host.w - it.x - it.w)]];
}
function phoneItem(e: GEl, row: number, full: boolean): [string, string][] {
  const d: [string, string][] = [['grid-row', `${row} / ${row + 1}`], ['grid-column', full ? 'full' : 'content']];
  if (e.kind === 'image') d.push(['width', '100%'], ['height', 'auto'], ['aspect-ratio', `${Math.round(e.w)} / ${Math.round(e.h)}`]);
  else if (e.keep) d.push(['width', `min(100%, ${px(e.w)})`], ['height', 'auto'], ['aspect-ratio', `${Math.round(e.w)} / ${Math.round(e.h)}`]);
  else if (e.kind === 'rect') d.push(['width', '100%'], ['height', px(Math.min(e.h, 200))]);
  else if (e.kind === 'button') d.push(['width', 'auto'], ['justify-self', 'start']);
  else d.push(['width', 'auto'], ['justify-self', 'stretch']);
  return d;
}

// 前後の順（z）：重なっていない要素の z は CSS に書かれない。開き直すと HTML の順になるので、編集中も同じ決まりにそろえる
export function normZ(page: GPage, order: GUnit[]) {
  const els = page.els;
  const written = els.filter((e) => els.some((o) => o !== e && overlapBox(o, e)));
  const ids: string[] = [];
  for (const x of order) {
    if (typeof x === 'string') ids.push(x);
    else ids.push(...x.ids);
  }
  let z = Math.max(0, ...written.map((e) => e.z)) + 1;
  for (const id of ids) {
    const e = els.find((x) => x.id === id);
    if (e && !written.includes(e)) e.z = z++;
  }
}

// --- CSS を、ルール・コメント・@media のかたまりに分ける（コメントや手書きのルールを文字のまま残し、変わったルールだけ書き換えるため） ---
interface Chunk {
  type: 'ws' | 'comment' | 'junk' | 'media' | 'at' | 'rule' | 'removed';
  raw: string;
  media?: string;
  children?: Chunk[];
  open?: string;
  close?: string;
  sel?: string;
  decls?: [string, string][];
}
function chunks(text: string): Chunk[] {
  const out: Chunk[] = [];
  let i = 0;
  const n = text.length;
  const block = (start: number) => {
    let d = 0;
    let j = start;
    for (; j < n; j++) {
      if (text[j] === '/' && text[j + 1] === '*') {
        const e = text.indexOf('*/', j + 2);
        j = e < 0 ? n : e + 1;
        continue;
      }
      if (text[j] === '"' || text[j] === "'") {
        const q = text[j];
        j++;
        while (j < n && text[j] !== q) {
          if (text[j] === '\\') j++;
          j++;
        }
        continue;
      }
      if (text[j] === '{') d++;
      else if (text[j] === '}') {
        d--;
        if (!d) return j + 1;
      }
    }
    return n;
  };
  while (i < n) {
    const s = i;
    while (i < n && /\s/.test(text[i])) i++;
    if (i > s) out.push({ type: 'ws', raw: text.slice(s, i) });
    if (i >= n) break;
    if (text[i] === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2);
      const end = e < 0 ? n : e + 2;
      out.push({ type: 'comment', raw: text.slice(i, end) });
      i = end;
      continue;
    }
    const ob = text.indexOf('{', i);
    if (ob < 0) {
      out.push({ type: 'junk', raw: text.slice(i) });
      break;
    }
    const end = block(ob);
    const head = text.slice(i, ob).trim();
    const raw = text.slice(i, end);
    if (/^@media/i.test(head)) out.push({ type: 'media', raw, media: head.replace(/^@media\s*/i, '').trim(), children: chunks(text.slice(ob + 1, end - 1)), open: text.slice(i, ob + 1), close: '}' });
    else if (head.startsWith('@')) out.push({ type: 'at', raw });
    else out.push({ type: 'rule', raw, sel: head.replace(/\s+/g, ' '), decls: declsOf(text.slice(ob + 1, end - 1)) });
    i = end;
  }
  return out;
}
function declsOf(body: string): [string, string][] {
  const out: [string, string][] = [];
  const s = body.replace(/\/\*[\s\S]*?\*\//g, '');
  let depth = 0;
  let cur = '';
  const push = (t: string) => {
    const k = t.indexOf(':');
    if (k < 0) return;
    const p = t.slice(0, k).trim();
    const v = t.slice(k + 1).trim().replace(/\s+/g, ' ');
    if (p) out.push([p, v]);
  };
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ';' && !depth) {
      push(cur);
      cur = '';
    } else cur += ch;
  }
  push(cur);
  return out;
}
const norm = (v: string) => String(v).replace(/\s+/g, ' ').trim();
export const ruleKey = (r: { media: string | null; sel: string }) => `${r.media ? norm(r.media) : ''}|${norm(r.sel)}`;
// 値を比べるときは、線の名前の [ ] の中の順を気にしない（意味は同じ。複製で名前を付け替えると、並びが作り直したときと変わる）
const normV = (v: string) => norm(v).replace(/\[([^\]]*)\]/g, (_m, x: string) => `[${x.trim().split(/\s+/).sort().join(' ')}]`);
const declsEq = (a: [string, string][], b: [string, string][]) => a.length === b.length && a.every(([p, v], i) => b[i][0] === p && normV(b[i][1]) === normV(v));
// 手で直したかを見るとき：px の数が 0.5px 未満しか違わないものは同じとみなす（行を 0.1px ずつ丸めるため、入れ物の外と中の合計がわずかに違うことがある）。
// それ以外の違い（ほかの値・宣言の追加・!important・単位）は、そのまま手で直したとみなす
const PX_TOL = 0.5;
function valueNear(a: string, b: string): boolean {
  const x = normV(a);
  const y = normV(b);
  if (x === y) return true;
  const num = /-?\d+(?:\.\d+)?px/g;
  if (x.replace(num, '#') !== y.replace(num, '#')) return false;
  const nx = x.match(num) ?? [];
  const ny = y.match(num) ?? [];
  return nx.length === ny.length && nx.every((v, i) => Math.abs(parseFloat(v) - parseFloat(ny[i])) < PX_TOL);
}
const declsNear = (a: [string, string][], b: [string, string][]) => a.length === b.length && a.every(([p, v], i) => b[i][0] === p && valueNear(b[i][1], v));
function ruleText(r: GRule, ind: string): string {
  return `${ind}${r.sel} {\n${r.decls.map(([p, v]) => `${ind}  ${p}:${String(v).startsWith('\n') ? '' : ' '}${String(v).replace(/\n/g, `\n${ind}    `)};`).join('\n')}\n${ind}}\n`;
}
// コメントのあるルールを書き換える：変わった値だけを、その場で置き換える（宣言のあいだ・値の頭や終わりのコメントは、文字のまま残す）
// 残せないとき（値の途中にコメントがある値を変える・宣言の並びが変わる）は null
function patchInPlace(raw: string, now: [string, string][], next: [string, string][], ind: string): string | null {
  const ob = raw.indexOf('{');
  const cb = raw.lastIndexOf('}');
  if (ob < 0 || cb < ob) return null;
  const body = raw.slice(ob + 1, cb);
  // 宣言の区切り（コメントと括弧の外の ;）
  const segs: { a: number; b: number }[] = [];
  let depth = 0;
  let at = 0;
  for (let i = 0; i < body.length; i++) {
    if (body.startsWith('/*', i)) {
      const e = body.indexOf('*/', i + 2);
      i = e < 0 ? body.length : e + 1;
      continue;
    }
    const ch = body[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ';' && !depth) {
      segs.push({ a: at, b: i });
      at = i + 1;
    }
  }
  segs.push({ a: at, b: body.length });
  const noComment = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '');
  const decls: { prop: string; va: number; vb: number }[] = [];
  for (const g of segs) {
    const t = body.slice(g.a, g.b);
    let colon = -1;
    for (let i = 0; i < t.length; i++) {
      if (t.startsWith('/*', i)) {
        const e = t.indexOf('*/', i + 2);
        i = e < 0 ? t.length : e + 1;
        continue;
      }
      if (t[i] === ':') {
        colon = i;
        break;
      }
    }
    if (colon < 0) continue;
    const prop = noComment(t.slice(0, colon)).trim();
    if (prop) decls.push({ prop, va: g.a + colon + 1, vb: g.b });
  }
  if (decls.length !== now.length || decls.length !== next.length || decls.some((d, i) => d.prop !== now[i][0] || d.prop !== next[i][0])) return null;
  let out = body;
  for (let i = decls.length - 1; i >= 0; i--) {
    const [, v] = next[i];
    if (normV(v) === normV(now[i][1])) continue;
    const d = decls[i];
    const text = body.slice(d.va, d.vb);
    const lead = /^(\s*(?:\/\*[\s\S]*?\*\/\s*)*)/.exec(text)![1];
    const rest = text.slice(lead.length);
    const trail = /((?:\s*\/\*[\s\S]*?\*\/)*\s*)$/.exec(rest)![1];
    const core = rest.slice(0, rest.length - trail.length);
    if (core.includes('/*')) return null;
    const value = String(v).startsWith('\n') ? String(v).replace(/\n/g, `\n${ind}    `) : ` ${v}`;
    const head = lead.includes('/*') ? lead.trimEnd() : '';
    out = out.slice(0, d.va) + head + value + trail + out.slice(d.vb);
  }
  return raw.slice(0, ob + 1) + out + raw.slice(cb);
}
function serialize(list: Chunk[]): string {
  return list.map((c) => (c.type === 'media' ? `${c.open}${serialize(c.children!)}${c.close}` : c.raw)).join('');
}
export function gridRulesOf(text: string): GRule[] {
  const out: GRule[] = [];
  for (const c of chunks(text)) {
    if (c.type === 'rule') out.push({ sel: c.sel!, media: null, decls: c.decls! });
    else if (c.type === 'media') for (const x of c.children!) if (x.type === 'rule') out.push({ media: c.media!, sel: x.sel!, decls: x.decls! });
  }
  return out;
}

// 配置の CSS のファイル全体を、ルールの並びから作る（新しく作るときだけ）
export function gridCssText(rules: GRule[], head = ''): string {
  const top = rules.filter((r) => !r.media);
  const med = new Map<string, GRule[]>();
  for (const r of rules) if (r.media) med.set(r.media, [...(med.get(r.media) ?? []), r]);
  let s = head + top.map((r) => ruleText(r, '')).join('\n');
  for (const [m, rs] of med) s += `\n@media ${m} {\n${rs.map((r) => ruleText(r, '  ')).join('\n')}}\n`;
  return s;
}
export const LAYOUT_HEAD = '/* PageEdit が書く自由配置の CSS（配置専用）。手で直したルールは、PageEdit は書き換えません */\n';
// subgrid が使えない古いブラウザーでは、書き出したサイトを 1 列に並べる（HTML の順＝読む順。重ねた文字は画像の下に並ぶ。四角形は置いた高さのまま）。
// 新しく配置の CSS を作るときに 1 回だけ書く。あとの書き換えは、このかたまりに触れない
export const LAYOUT_FALLBACK = `@supports not (grid-template-columns: subgrid) {
  .pe-free.pe-free {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 24px 16px;
  }
  .pe-free.pe-free .pe-col {
    display: contents;
  }
  .pe-free.pe-free > [class],
  .pe-free.pe-free > .pe-col > [class] {
    width: auto;
    max-width: 100%;
    contain: none;
    margin: 0;
    align-self: stretch;
  }
  .pe-free.pe-free > img[class],
  .pe-free.pe-free > .pe-col > img[class] {
    height: auto;
  }
  .pe-free.pe-free > a[class],
  .pe-free.pe-free > .pe-col > a[class] {
    align-self: flex-start;
  }
}

`;

export type PatchResult = { text: string; changed: string[]; conflict?: undefined } | { conflict: string; why: 'dup' | 'edited' | 'hand' | 'removed' | 'comment'; text?: undefined };
// 配置の CSS のファイルに、変わったルールだけを当てる（ほかのルール・コメント・手書きのルールは、文字のまま残す）
//   before：変更前のモデルから作ったルール、after：変更後のモデルから作ったルール
//   書き換える必要のあるルールが、ファイルの中で before と違う（手で直されている）ときは、何も書かずに止める
export function patchGridCss(text: string, before: GRule[], after: GRule[]): PatchResult {
  const list = chunks(text);
  const map = new Map<string, { c: Chunk; media: string | null } | true>();
  const dup = new Set<string>();
  const add = (c: Chunk, media: string | null) => {
    const k = `${media ? norm(media) : ''}|${c.sel}`;
    if (map.has(k)) dup.add(k);
    map.set(k, { c, media });
  };
  for (const c of list) {
    if (c.type === 'rule') add(c, null);
    else if (c.type === 'media') for (const x of c.children!) if (x.type === 'rule') add(x, c.media!);
  }
  const B = new Map(before.map((r) => [ruleKey(r), r]));
  const A = new Map(after.map((r) => [ruleKey(r), r]));
  const changed: string[] = [];
  for (const k of new Set([...B.keys(), ...A.keys()])) {
    const b = B.get(k);
    const a = A.get(k);
    if (b && a && declsEq(b.decls, a.decls)) continue;
    changed.push(k);
  }
  for (const k of changed) {
    const cur = map.get(k);
    const b = B.get(k);
    if (dup.has(k)) return { conflict: k, why: 'dup' };
    if (cur && cur !== true && b && !declsNear(cur.c.decls!, b.decls)) return { conflict: k, why: 'edited' };
    if (cur && !b) return { conflict: k, why: 'hand' };
    if (!cur && b) return { conflict: k, why: 'removed' };
  }
  // コメントのあるルール：先に、残せるかを確かめる（残せなければ何も書かずに止める）
  const inPlace = new Map<string, string>();
  for (const k of changed) {
    const cur = map.get(k);
    const a = A.get(k);
    if (!cur || cur === true || !a || !cur.c.raw.includes('/*')) continue;
    const next = patchInPlace(cur.c.raw, cur.c.decls!, a.decls, a.media ? '  ' : '');
    if (next === null) return { conflict: k, why: 'comment' };
    inPlace.set(k, next);
  }
  for (const k of changed) {
    const cur = map.get(k);
    const a = A.get(k);
    if (!cur || cur === true) continue;
    if (a) {
      cur.c.raw = inPlace.get(k) ?? ruleText(a, a.media ? '  ' : '').replace(/^\s+/, '').replace(/\n$/, '');
      cur.c.decls = a.decls;
    } else {
      // 消すルールの中に手で書いたコメントがあれば、コメントだけ残す
      const notes = cur.c.raw.match(/\/\*[\s\S]*?\*\//g);
      if (notes) {
        cur.c.type = 'comment';
        cur.c.raw = notes.join('\n');
      } else {
        cur.c.type = 'removed';
        cur.c.raw = '';
      }
    }
  }
  // 足すルール：PC は最後の PC のルールのあと（@media より前）、@media のルールは同じ条件の @media の最後（なければ最後に作る）
  for (const k of changed) {
    if (map.get(k)) continue;
    const a = A.get(k);
    if (!a) continue;
    if (!a.media) {
      let at = -1;
      for (let i = 0; i < list.length; i++) if (list[i].type === 'rule' || list[i].type === 'removed' || list[i].type === 'comment') at = i;
      const firstMedia = list.findIndex((c) => c.type === 'media');
      if (firstMedia >= 0 && at > firstMedia) at = firstMedia - 1;
      list.splice(at + 1, 0, { type: 'ws', raw: at < 0 && !list.length ? '' : '\n\n' }, { type: 'rule', raw: ruleText(a, '').replace(/\n$/, ''), sel: a.sel, decls: a.decls });
    } else {
      let m = list.find((c) => c.type === 'media' && norm(c.media!) === norm(a.media!));
      if (!m) {
        m = { type: 'media', raw: '', media: a.media, open: `@media ${a.media} {`, close: '}', children: [] };
        list.push({ type: 'ws', raw: '\n\n' }, m, { type: 'ws', raw: '\n' });
      }
      const ch = m.children!;
      let tail = '';
      while (ch.length && ch[ch.length - 1].type === 'ws') tail = ch.pop()!.raw + tail;
      ch.push({ type: 'ws', raw: ch.length ? '\n\n  ' : '\n  ' }, { type: 'rule', raw: ruleText(a, '  ').replace(/^\s+/, '').replace(/\n$/, ''), sel: a.sel, decls: a.decls }, { type: 'ws', raw: tail || '\n' });
    }
    map.set(k, true);
  }
  const s = serialize(list.filter((c) => c.type !== 'removed')).replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
  return { text: s.endsWith('\n') ? s : `${s}\n`, changed };
}

// 動かす要素の配置のルールが、手で直されている・2 つあるか（そのルールは書き換えなくても、表示の位置が設計の位置と違い、動かした量が読めない）
export function editedRule(text: string, before: GRule[], ids: string[]): string | null {
  const file = gridRulesOf(text);
  const medias = [null, ...new Set(before.filter((r) => r.media).map((r) => r.media))];
  for (const id of ids) {
    for (const media of medias) {
      const same = (r: GRule) => norm(r.sel) === `.${id}` && norm(r.media ?? '') === norm(media ?? '');
      const f = file.filter(same);
      const g = before.find(same);
      if (f.length > 1) return `配置の CSS に「.${id}」が 2 つあります`;
      if (f.length && g && !declsNear(f[0].decls, g.decls)) return `配置の CSS の「.${id}」が手で直されています（PageEdit は書き換えません）`;
    }
  }
  return null;
}

// 2 つのルールの並びの違い（変わったルールの数）
export function gridDiff(a: GRule[], b: GRule[]): { rules: number; sels: string[] } {
  const map = (rules: GRule[]) => new Map(rules.map((r) => [ruleKey(r), r.decls.map(([p, v]) => `${p}:${norm(v)}`).join(';')]));
  const A = map(a);
  const B = map(b);
  const sels: string[] = [];
  for (const k of new Set([...A.keys(), ...B.keys()])) if (A.get(k) !== B.get(k)) sels.push(k);
  return { rules: sels.length, sels };
}

// --- HTML と CSS から、編集できる形（モデル）に戻す ---

const ID5 = /^pe-[a-z0-9]{5}$/;
export const isWrapNode = (n: HNode) => classList(n).includes(WRAP_CLASS);
export const wrapKeyOf = (n: HNode) => classList(n).find((c) => ID5.test(c)) ?? null;

interface Track { names: string[]; size: string | null }
function parseTracks(v: string): Track[] {
  const out: Track[] = [];
  let i = 0;
  let names: string[] = [];
  const s = String(v || '').trim();
  while (i < s.length) {
    if (/\s/.test(s[i])) {
      i++;
      continue;
    }
    if (s[i] === '[') {
      const e = s.indexOf(']', i);
      if (e < 0) break;
      names.push(...s.slice(i + 1, e).trim().split(/\s+/).filter(Boolean));
      i = e + 1;
      continue;
    }
    let j = i;
    let d = 0;
    for (; j < s.length; j++) {
      if (s[j] === '(') d++;
      else if (s[j] === ')') d--;
      else if (d === 0 && /\s/.test(s[j])) break;
    }
    out.push({ names, size: s.slice(i, j) });
    names = [];
    i = j;
  }
  out.push({ names, size: null });
  return out;
}
function lineMapCols(v: string): Map<string, number> | null {
  const T = parseTracks(v);
  const iCL = T.findIndex((t) => t.names.includes('content-start'));
  const iCR = T.findIndex((t) => t.names.includes('content-end'));
  if (iCL < 0 || iCR < 0) return null;
  const pos: number[] = new Array(T.length);
  let bad = false;
  const sz = (t: Track) => {
    const s = t.size ?? '';
    let m = s.match(/^min\(([\d.]+)px/);
    if (m) return +m[1];
    m = s.match(/^calc\(var\(--pe-cw\) \* ([\d.]+) \/ ([\d.]+)\)$/);
    if (m) return (+m[1] * CW) / +m[2];
    if (/^(max\(|calc\(\(100% - var\(--pe-cw\)\) \/ 2\))/.test(s)) return 0;
    bad = true;
    return 0;
  };
  pos[iCL] = CL;
  pos[iCR] = CR;
  for (let i = iCL + 1; i < iCR; i++) pos[i] = pos[i - 1] + sz(T[i - 1]);
  for (let i = iCL - 1; i >= 1; i--) pos[i] = pos[i + 1] - sz(T[i]);
  for (let i = iCR + 1; i < T.length - 1; i++) pos[i] = pos[i - 1] + sz(T[i - 1]);
  pos[0] = 0;
  pos[T.length - 1] = REF_W;
  if (bad) return null;
  const map = new Map<string, number>();
  T.forEach((t, i) => {
    for (const nm of t.names) map.set(nm, pos[i]);
  });
  return map;
}
function lineMapRows(v: string, autoSize: (names: string[], map: Map<string, number>) => number | null): { map: Map<string, number>; unknown: string[]; total: number } {
  const T = parseTracks(v);
  const map = new Map<string, number>();
  const unknown: string[] = [];
  let y = 0;
  for (let i = 0; i < T.length; i++) {
    for (const nm of T[i].names) map.set(nm, y);
    if (T[i].size === null) break;
    const m = T[i].size!.match(/^([\d.]+)px$/) || T[i].size!.match(/^minmax\(([\d.]+)px, auto\)$/);
    if (m) {
      y += +m[1];
      continue;
    }
    const s = autoSize(T[i + 1]?.names ?? [], map); // auto：この行で終わる要素の高さで決める（画像は縦横比）
    if (s === null) unknown.push((T[i + 1]?.names ?? []).join(' ') || '?');
    else y = s;
  }
  return { map, unknown, total: y };
}

// 生成したと見なせる HTML（利用者が書いた HTML でない）：PageEdit が足す形の要素
const GEN_TAGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'a', 'img', 'div', 'button']);
const GEN_ATTRS = new Set(['class', 'data-shape', 'data-md', 'src', 'alt', 'href', 'width', 'height', 'loading', 'decoding', 'srcset', 'sizes']);
const INLINE = new Set(['br', 'strong', 'em', 'b', 'i', 'u', 's', 'small', 'span', 'a', 'mark', 'sup', 'sub', 'code']);
const MD_BLOCKS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'li', 'blockquote', 'hr', 'pre']);
export function looksGenerated(n: HNode): boolean {
  if (!GEN_TAGS.has(n.tag)) return false;
  if (Object.keys(n.attrs).some((a) => !GEN_ATTRS.has(a))) return false;
  if (!classList(n).every((c) => ID5.test(c))) return false;
  // マークダウンで書いた文章（data-md）は、見出し・段落・箇条書きなどをまとめて持つ
  const md = n.attrs['data-md'] !== undefined;
  const inl = (x: HNode): boolean => x.children.every((c) => (INLINE.has(c.tag) || (md && MD_BLOCKS.has(c.tag))) && inl(c));
  return inl(n);
}
export function gridKindOf(n: HNode): GKind {
  if (n.tag === 'img' || n.tag === 'picture' || n.tag === 'video') return 'image';
  if (/^h[1-6]$/.test(n.tag)) return 'heading';
  if (n.tag === 'a' || n.tag === 'button') return 'button';
  if (n.tag === 'div' && !n.children.length && !n.hasText) return 'rect';
  return 'text';
}

export interface ParsedArea {
  page: GPage;
  wrapOf: Map<string, string>; // 要素 → 入れ物（HTML の今の形）
  nodeOf: Map<string, HNode>; // 要素 → HTML の要素
  wrapNode: Map<string, HNode>;
  unplaced: HNode[]; // 配置のルールがない子（コードで足した要素など）
  ghosts: string[]; // 配置の CSS にだけ残っている要素（コードで消した要素）
  problems: string[]; // 編集できる形に戻せない理由
  frozen: string[]; // HTML の形を変えられない理由（手書きの入れ物・エリアの中のコメントや文字）
}

// area：エリアの HTML の要素、layout：配置の CSS の文字、areaCls：エリアの配置用のクラス、src：ページの HTML
export function parseGridArea(area: HNode, areaCls: string, layout: string, src: string): ParsedArea {
  const rules = gridRulesOf(layout);
  const R = new Map<string, Map<string, string>>();
  for (const r of rules) if (!r.media) R.set(r.sel, new Map(r.decls));
  const problems: string[] = [];
  const frozen: string[] = [];
  const out: ParsedArea = { page: { els: [], minH: 0 }, wrapOf: new Map(), nodeOf: new Map(), wrapNode: new Map(), unplaced: [], ghosts: [], problems, frozen };
  const ar = R.get(`.${areaCls}`);
  const cols = ar?.get('grid-template-columns');
  if (!ar || !cols) {
    problems.push('セクションの配置のルールがありません');
    return out;
  }
  const X = lineMapCols(cols);
  if (!X) {
    problems.push('セクションの列の指定が、PageEdit の書く形ではありません');
    return out;
  }
  const placed = (n: HNode) => classList(n).find((c) => ID5.test(c) && R.get(`.${c}`)?.get('grid-row') === `${c}-t / ${c}-b`) ?? null;
  const gaps = (parent: HNode) => {
    const kids = parent.children.filter((c) => !c.implied);
    if (parent.closeStart === null) return;
    let at = parent.tagEnd;
    for (const k of kids) {
      if (src.slice(at, k.start).trim()) frozen.push('セクションの中に、置いたもののほかに文字やコメントがあります');
      at = k.end;
    }
    if (src.slice(at, parent.closeStart).trim()) frozen.push('セクションの中に、置いたもののほかに文字やコメントがあります');
  };
  gaps(area);
  const items: { id: string; n: HNode; wrap: string | null }[] = [];
  for (const c of area.children) {
    if (c.implied) continue;
    if (isWrapNode(c)) {
      const key = wrapKeyOf(c);
      if (!key || !R.get(`.${key}`)?.get('grid-template-rows')) {
        problems.push('入れ物の配置のルールがありません');
        continue;
      }
      if (classList(c).some((x) => x !== WRAP_CLASS && x !== key) || Object.keys(c.attrs).some((a) => a !== 'class')) frozen.push('入れ物に、手で書いたクラスや属性があります');
      gaps(c);
      out.wrapNode.set(key, c);
      for (const m of c.children) {
        if (m.implied) continue;
        const id = placed(m);
        if (!id) {
          problems.push('入れ物の中に、配置のルールがない要素があります');
          continue;
        }
        items.push({ id, n: m, wrap: key });
      }
      continue;
    }
    const id = placed(c);
    if (!id) out.unplaced.push(c);
    else items.push({ id, n: c, wrap: null });
  }
  const elR = (id: string) => R.get(`.${id}`) ?? new Map<string, string>();
  const ratio = (id: string) => {
    const ar2 = elR(id).get('aspect-ratio');
    if (!ar2) return null;
    const [aw, ah] = ar2.split('/').map((s) => parseFloat(s));
    return aw > 0 && ah > 0 ? ah / aw : null;
  };
  const aspectBottom = (id: string, map: Map<string, number>) => {
    const k = ratio(id);
    if (k === null || !map.has(`${id}-t`) || !X.has(`${id}-r`) || !X.has(`${id}-l`)) return null;
    return map.get(`${id}-t`)! + (X.get(`${id}-r`)! - X.get(`${id}-l`)!) * k;
  };
  const wrapRows = new Map<string, ReturnType<typeof lineMapRows>>();
  const autoSize = (names: string[], map: Map<string, number>) => {
    for (const nm of names) {
      if (!nm.endsWith('-b')) continue;
      const id = nm.slice(0, -2);
      if (wrapRows.has(id) && map.has(`${id}-t`)) return map.get(`${id}-t`)! + wrapRows.get(id)!.total;
      const h = aspectBottom(id, map);
      if (h !== null) return h;
    }
    return null;
  };
  for (const [key] of out.wrapNode) wrapRows.set(key, lineMapRows(R.get(`.${key}`)!.get('grid-template-rows')!, autoSize));
  const rowsV = ar.get('grid-template-rows');
  const rowsA = rowsV ? lineMapRows(rowsV, autoSize) : { map: new Map<string, number>(), unknown: [], total: parseFloat(ar.get('min-height') ?? '') || BLANK_H };
  const Y = new Map(rowsA.map);
  const unknown = [...rowsA.unknown];
  for (const [key, rr] of wrapRows) {
    const top = Y.get(`${key}-t`);
    if (top === undefined) {
      problems.push('入れ物の位置が、セクションの行にありません');
      continue;
    }
    for (const [k, v] of rr.map) Y.set(k, top + v);
    unknown.push(...rr.unknown);
  }
  if (unknown.length) problems.push('行の高さを CSS から読み取れません');
  const elOf = (id: string, kind: GKind): GEl | null => {
    const l = X.get(`${id}-l`);
    const r = X.get(`${id}-r`);
    const t = Y.get(`${id}-t`);
    const b = Y.get(`${id}-b`);
    if (l === undefined || r === undefined || t === undefined || b === undefined) return null;
    const d = elR(id);
    const e: GEl = { id, kind, x: n1(l), w: n1(r - l), y: n1(t), h: n1(b - t), z: d.has('z-index') ? +d.get('z-index')! : NaN };
    const k = ratio(id);
    if (kind === 'image' && k !== null) e.h = n1(e.w * k);
    if (kind === 'rect' && k !== null) e.h = n1(e.w * k);
    else if (kind === 'rect' && /px$/.test(d.get('height') ?? '')) e.h = parseFloat(d.get('height')!);
    return e;
  };
  for (const it of items) {
    const kind = gridKindOf(it.n);
    const e = elOf(it.id, kind);
    if (!e) {
      problems.push(`「.${it.id}」の線がセクションにありません`);
      continue;
    }
    if (kind === 'rect') Object.assign(e, traitsOf(it.n.attrs['data-shape']));
    if (!looksGenerated(it.n)) e.user = true;
    out.page.els.push(e);
    out.nodeOf.set(it.id, it.n);
    if (it.wrap) out.wrapOf.set(it.id, it.wrap);
  }
  // 配置の CSS にだけ残っている要素（コードで消した）：線の名前がこのエリアの行にあり、ルールの形が PageEdit のもの
  const present = new Set(items.map((i) => i.id));
  const rowNames = new Set<string>([...Y.keys()]);
  for (const [sel, d] of R) {
    const m = /^\.(pe-[a-z0-9]{5})$/.exec(sel);
    if (!m || present.has(m[1]) || out.wrapNode.has(m[1]) || m[1] === areaCls) continue;
    const id = m[1];
    if (d.get('grid-row') !== `${id}-t / ${id}-b` || !rowNames.has(`${id}-t`)) continue;
    const spd = new Map(rules.find((r) => r.media && r.sel === sel)?.decls ?? []);
    const shape = d.has('aspect-ratio') && !d.has('object-fit');
    const kind: GKind = shape ? 'rect' : d.has('aspect-ratio') || d.get('object-fit') ? 'image' : /px$/.test(d.get('height') ?? '') ? 'rect' : spd.get('justify-self') === 'start' ? 'button' : 'text';
    const e = elOf(id, kind);
    if (!e) continue;
    if (shape) e.keep = true;
    for (const [key, rr] of wrapRows) if (rr.map.has(`${id}-t`)) out.wrapOf.set(id, key);
    // 入れ物の中にあったものは PageEdit が作った要素（入れ物に入るのはそれだけ）。外にあったものは、分からないので利用者の要素として扱う
    if (!out.wrapOf.has(id)) e.user = true;
    out.page.els.push(e);
    out.ghosts.push(id);
  }
  // 前後の順（z）：CSS に書かれるのは重なる要素だけ。書かれていない要素は HTML の順
  let next = Math.max(0, ...out.page.els.filter((e) => !Number.isNaN(e.z)).map((e) => e.z)) + 1;
  for (const e of out.page.els) if (Number.isNaN(e.z)) e.z = next++;
  // エリアの高さ：今の高さを下限にする（要素を上に動かしても、勝手に縮めない）
  out.page.minH = n1(rowsA.total);
  return out;
}

// 入れ物の形（どの入れ物にどの要素があるか。並びの順は比べない）
export function structureOf(wrapOf: Map<string, string>): string {
  const by = new Map<string, string[]>();
  for (const [id, k] of wrapOf) by.set(k, [...(by.get(k) ?? []), id]);
  return [...by].map(([k, ids]) => `${k}:${ids.sort().join(',')}`).sort().join('|');
}
export const orderIds = (order: GUnit[]) => order.flatMap((x) => (typeof x === 'string' ? [x] : x.ids));

// 帯の記憶はファイルに残らない。ファイルと同じ入れ物になる帯の分け方を探す（見つからなければ undefined）
export function inferBands(area: string, page: GPage, wrapOf: Map<string, string>, newKey: () => string): Map<string, string> | null | undefined {
  const want = structureOf(wrapOf);
  const ids = [...page.els.map((e) => e.id), ...new Set(wrapOf.values())];
  const same = new Map(ids.map((id) => [id, 'x']));
  const diff = new Map(ids.map((id) => [id, id]));
  for (const cand of [null, same, diff]) {
    const g = generateGrid(area, page, { wrapOf, bands: cand }, newKey);
    if (structureOf(g.wrapOf) !== want) continue;
    const g2 = generateGrid(area, page, { wrapOf, bands: g.bandOf }, newKey);
    if (structureOf(g2.wrapOf) === want) return g.bandOf;
  }
  return undefined;
}

// エリアの中の HTML を、並び（order）どおりに組み直す。raw：要素 → その HTML の文字。indent：エリアの子の字下げ
export function areaInnerHtml(order: GUnit[], raw: Map<string, string>, indent: string, unit: string, areaIndent: string): string {
  const lines: string[] = [];
  // 字下げを整えるのは、要素の前（外側）だけ。要素の中の文字・改行・空白・タブ・コメントは、書いてあるまま写す
  // （white-space: pre などでは、中の空白を変えると見た目が変わる。利用者の書いた内容は整形し直さない）
  for (const x of order) {
    if (typeof x === 'string') lines.push(`${indent}${raw.get(x)!}`);
    else {
      lines.push(`${indent}<div class="${WRAP_CLASS} ${x.wrap}">`);
      for (const id of x.ids) lines.push(`${indent}${unit}${raw.get(id)!}`);
      lines.push(`${indent}</div>`);
    }
  }
  return lines.length ? `\n${lines.join('\n')}\n${areaIndent}` : '';
}

// 新しく作るエリアのルール（中身なし）
export function emptyAreaRules(area: string, minH = BLANK_H): GRule[] {
  return generateGrid(area, { els: [], minH }, null, () => 'pe-zzzzz').rules;
}
