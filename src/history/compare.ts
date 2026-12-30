// 比較（段階 6-6）：2 つの中身（ファイルと素材）の違いを調べる。画面にも IndexedDB にも依存しない。
// - ファイルは行ごとに比べ、続いて変わった行を 1 つのまとまり（hunk）にする
// - ページの HTML のまとまりは、その範囲をいちばん小さく囲む要素に結びつける。囲む要素が広すぎる（body など）・
//   複数にまたがるなど、どこか決められないときは結びつけない（コードだけで示す。間違った場所を指さない）
// - CSS のまとまりは、変わったルールのセレクターに結びつける。色・書体・大きさは、前と後の値を並べる
// - 番号は、ページごとに 1 から振る。番号とコードのまとまりは、いつも同じ対応になる（change.hunks・hunk.changes）
import { parseCss, splitSelectors, type CssRule, type CssSheet } from '../doc/css';
import { parseHtml, TAG_LABEL, type HDoc, type HNode } from '../doc/html';
import { isCss, isHtml, resolvePath } from '../doc/types';

// --- 行の比較 ---

export type Op = { o: '=' | '-' | '+'; a?: number; b?: number; h?: number }; // a・b：行の番号（0 から）。h：まとまりの番号
export interface Hunk {
  i: number;
  a0: number; // A の最初の行（追加だけなら、その位置）
  a1: number; // A の最後の行の次
  b0: number;
  b1: number;
  add: number;
  del: number;
  changes: number[]; // このまとまりに結びついた変わった所の番号（ページごと。結びつかなければ空）
}
export interface FileDiff {
  file: string;
  status: 'same' | 'changed' | 'added' | 'removed'; // added：B にだけある／removed：A にだけある
  a: string[];
  b: string[];
  ops: Op[];
  hunks: Hunk[];
  rough: boolean; // 大きすぎて、行の対応を細かく調べていない（まとめて削除・追加として出す）
}

const MAX_CELLS = 4_000_000;

export const splitLines = (s: string | undefined): string[] => (s === undefined || s === '' ? [] : s.replace(/\r\n?/g, '\n').split('\n'));

// 行の比較（共通の先頭・末尾を除いて、残りを最長共通部分列で比べる）
export function lineDiff(a: string[], b: string[]): { ops: Op[]; rough: boolean } {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  const ops: Op[] = [];
  for (let i = 0; i < p; i++) ops.push({ o: '=', a: i, b: i });
  const n = a.length - p - s;
  const m = b.length - p - s;
  let rough = false;
  if (n > 0 || m > 0) {
    if (n * m > MAX_CELLS || n > 65000 || m > 65000) {
      rough = true;
      for (let i = 0; i < n; i++) ops.push({ o: '-', a: p + i });
      for (let j = 0; j < m; j++) ops.push({ o: '+', b: p + j });
    } else {
      // L[i][j]：a[p+i..] と b[p+j..] の共通部分列の長さ
      const W = m + 1;
      const L = new Uint32Array((n + 1) * W);
      for (let i = n - 1; i >= 0; i--)
        for (let j = m - 1; j >= 0; j--) L[i * W + j] = a[p + i] === b[p + j] ? L[(i + 1) * W + j + 1] + 1 : Math.max(L[(i + 1) * W + j], L[i * W + j + 1]);
      let i = 0;
      let j = 0;
      let dels: Op[] = [];
      let adds: Op[] = [];
      const flush = () => {
        ops.push(...dels, ...adds);
        dels = [];
        adds = [];
      };
      while (i < n || j < m) {
        if (i < n && j < m && a[p + i] === b[p + j]) {
          flush();
          ops.push({ o: '=', a: p + i, b: p + j });
          i++;
          j++;
        } else if (j < m && (i === n || L[i * W + j + 1] >= L[(i + 1) * W + j])) adds.push({ o: '+', b: p + j++ });
        else dels.push({ o: '-', a: p + i++ });
      }
      flush();
    }
  }
  for (let i = 0; i < s; i++) ops.push({ o: '=', a: a.length - s + i, b: b.length - s + i });
  return { ops, rough };
}

// 続いて変わった行を 1 つのまとまりにする（削除を先、追加を後に並べる）
export function toHunks(ops: Op[]): Hunk[] {
  const hunks: Hunk[] = [];
  let ai = 0;
  let bi = 0;
  let cur: Hunk | null = null;
  for (const op of ops) {
    if (op.o === '=') {
      cur = null;
      ai = op.a! + 1;
      bi = op.b! + 1;
      continue;
    }
    if (!cur) {
      cur = { i: hunks.length, a0: ai, a1: ai, b0: bi, b1: bi, add: 0, del: 0, changes: [] };
      hunks.push(cur);
    }
    op.h = cur.i;
    if (op.o === '-') {
      cur.del++;
      cur.a1 = op.a! + 1;
      ai = op.a! + 1;
    } else {
      cur.add++;
      cur.b1 = op.b! + 1;
      bi = op.b! + 1;
    }
  }
  return hunks;
}

export function diffFile(file: string, a: string | undefined, b: string | undefined): FileDiff {
  const la = splitLines(a);
  const lb = splitLines(b);
  const status: FileDiff['status'] = a === undefined ? 'added' : b === undefined ? 'removed' : a === b ? 'same' : 'changed';
  if (status === 'same') return { file, status, a: la, b: lb, ops: la.map((_, i) => ({ o: '=', a: i, b: i })), hunks: [], rough: false };
  const { ops, rough } = lineDiff(la, lb);
  return { file, status, a: la, b: lb, ops, hunks: toHunks(ops), rough };
}

// --- 変わった所 ---

export type Side = 'a' | 'b';
export type PropKind = 'color' | 'font' | 'size' | 'other';
export interface StyleProp {
  prop: string;
  label: string;
  kind: PropKind;
  before: string | null; // null：前はなかった
  after: string | null; // null：後はない
  selector?: string; // 配色・書体・大きさのまとめで、どのルールか（:root 以外のとき）
}

// デザインの上のどこか（data-pe の path）。ghost：片方にない部分（ない側の、あったはずの位置）
export type Target =
  | { kind: 'paths'; paths: string[] }
  | { kind: 'selector'; selector: string; media: string | null }
  | { kind: 'page' }
  | { kind: 'ghost'; path: string | null; where: 'before' | 'end' };

export type ChangeKind = 'theme' | 'style' | 'text' | 'element' | 'added' | 'removed' | 'image' | 'page' | 'head' | 'code';
export interface Change {
  n: number; // 番号（1 から）
  kind: ChangeKind;
  label: string;
  desc: string;
  file: string | null; // コードの場所（null：コードは同じ。画像の中身だけが違うなど）
  hunks: number[];
  a: Target | null;
  b: Target | null;
  props?: StyleProp[];
  onlyIn?: Side; // 片方にだけある（added：b／removed：a）
  mapped: boolean; // デザインの場所に結びついた（false：コードだけで示す）
}

export interface AssetChange {
  name: string;
  status: 'added' | 'removed' | 'changed';
}

export interface CompareResult {
  page: string;
  pageIn: { a: boolean; b: boolean };
  files: FileDiff[]; // 違いのあるファイル（名前順。ページのファイルと CSS を先に）
  changes: Change[]; // このページの変わった所
  others: { file: string; hunks: number }[]; // このページの見た目に出ない、ほかのファイルの違い
  assets: AssetChange[];
}

export interface Side3 {
  files: Record<string, string>;
  assets: Record<string, string>; // 名前 → 中身を見分ける値（data URL か hash）
}

const short = (s: string, n = 40) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function lineStarts(src: string): number[] {
  const out = [0];
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') out.push(i + 1);
  return out;
}

// 行の範囲 [l0, l1) の文字の範囲（前後の空白を除く）。空なら null
function charRange(src: string, starts: number[], l0: number, l1: number): [number, number] | null {
  if (l1 <= l0) return null;
  let s = starts[l0];
  let e = l1 < starts.length ? starts[l1] - 1 : src.length;
  while (s < e && /\s/.test(src[s])) s++;
  while (e > s && /\s/.test(src[e - 1])) e--;
  return e > s ? [s, e] : null;
}

const real = (n: HNode) => !n.implied && n.start >= 0;
const BROAD = new Set(['html', 'body', 'head']);

// 範囲を囲む、いちばん内側の要素
function covering(doc: HDoc, s: number, e: number): HNode | null {
  let best: HNode | null = null;
  for (const n of doc.all) if (real(n) && n.start <= s && n.end >= e && (!best || n.start >= best.start)) best = n;
  return best;
}

// 範囲の中にまるごと入っている、いちばん外側の要素
function inside(doc: HDoc, s: number, e: number): HNode[] {
  const out: HNode[] = [];
  for (const n of doc.all) {
    if (!real(n) || n.start < s || n.end > e) continue;
    let p = n.parent;
    let nested = false;
    for (; p; p = p.parent) if (real(p) && p.start >= s && p.end <= e) nested = true;
    if (!nested) out.push(n);
  }
  return out;
}

// 範囲の中が、要素のほかは空白だけか（要素をまるごと足した・消したとき）
function onlyNodes(src: string, s: number, e: number, nodes: HNode[]): boolean {
  let rest = '';
  let at = s;
  for (const n of nodes) {
    rest += src.slice(at, n.start);
    at = n.end;
  }
  rest += src.slice(at, e);
  return !rest.replace(/<!--[\s\S]*?-->/g, '').trim();
}

function inHead(n: HNode | null): boolean {
  for (let p = n; p; p = p.parent) if (p.tag === 'head') return true;
  return false;
}

// 要素の中の文字（タグを除く）
function textOf(src: string, n: HNode): string {
  return src
    .slice(n.tagEnd, n.closeStart ?? n.tagEnd)
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

export function partName(n: HNode): string {
  const base = TAG_LABEL[n.tag] ?? `<${n.tag}>`;
  return n.tag === 'h1' || n.tag === 'h2' || n.tag === 'h3' ? '見出し' : base;
}

// 要素の次の兄弟（ないなら親の末尾）。片方にない部分の位置に使う
function ghostAt(doc: HDoc, offset: number): Target | null {
  const parent = covering(doc, offset, offset);
  if (!parent || parent.tag === 'html' || inHead(parent)) return null;
  const next = parent.children.find((c) => real(c) && c.start >= offset);
  return { kind: 'ghost', path: next ? next.path : parent.path, where: next ? 'before' : 'end' };
}

interface Draft extends Omit<Change, 'n'> {
  key: string;
  order: number;
}

// ページの HTML のまとまり → 変わった所
function htmlChanges(fd: FileDiff, srcA: string, srcB: string, docA: HDoc, docB: HDoc): Draft[] {
  const sa = lineStarts(srcA);
  const sb = lineStarts(srcB);
  const out: Draft[] = [];
  for (const h of fd.hunks) {
    const ra = charRange(srcA, sa, h.a0, h.a1);
    const rb = charRange(srcB, sb, h.b0, h.b1);
    const atA = h.a0 < sa.length ? sa[h.a0] : srcA.length;
    const atB = h.b0 < sb.length ? sb[h.b0] : srcB.length;
    const order = rb ? rb[0] : atB;
    const base = { file: fd.file, hunks: [h.i], order };
    // 空白だけの違い
    if (!ra && !rb) {
      out.push({ ...base, key: `ws:${h.i}`, kind: 'code', label: '空白・改行', desc: '見た目に出ない空白や改行の違い', a: null, b: null, mapped: false });
      continue;
    }
    const cA = ra ? covering(docA, ra[0], ra[1]) : covering(docA, atA, atA);
    const cB = rb ? covering(docB, rb[0], rb[1]) : covering(docB, atB, atB);
    const headA = !!docA.head && (ra ? ra[0] : atA) >= docA.head.start && (ra ? ra[1] : atA) <= (docA.head.closeStart ?? docA.head.tagEnd);
    const headB = !!docB.head && (rb ? rb[0] : atB) >= docB.head.start && (rb ? rb[1] : atB) <= (docB.head.closeStart ?? docB.head.tagEnd);
    if (inHead(cA) || inHead(cB) || (headA && headB) || (cA?.tag === 'html' && cB?.tag === 'html')) {
      const title = docA.title?.text !== docB.title?.text;
      const style = /<style/i.test(fd.a.slice(h.a0, h.a1).join('\n') + fd.b.slice(h.b0, h.b1).join('\n'));
      out.push({
        ...base,
        key: `head:${h.i}`,
        kind: 'head',
        label: title ? 'ページの題名' : style ? 'ページの中の CSS' : 'ページの情報（head）',
        desc: title ? `「${short(docA.title?.text ?? '')}」→「${short(docB.title?.text ?? '')}」` : style ? 'ページの中に書いた CSS の違い。デザインの場所は、コードで確かめてください' : 'ブラウザーのタブや検索に使う情報の違い。ページの見た目には直接出ません',
        a: null,
        b: null,
        mapped: false,
      });
      continue;
    }
    // 要素をまるごと足した
    if (!ra && rb) {
      const nodes = inside(docB, rb[0], rb[1]);
      if (nodes.length && onlyNodes(srcB, rb[0], rb[1], nodes)) {
        const n0 = nodes[0];
        out.push({ ...base, key: `add:${n0.path}`, kind: 'added', label: partName(n0), desc: nodes.length > 1 ? `${nodes.length} つの部分を追加` : `「${short(textOf(srcB, n0) || n0.tag, 24)}」を追加`, a: ghostAt(docA, atA), b: { kind: 'paths', paths: nodes.map((x) => x.path) }, onlyIn: 'b', mapped: true });
        continue;
      }
    }
    // 要素をまるごと消した
    if (ra && !rb) {
      const nodes = inside(docA, ra[0], ra[1]);
      if (nodes.length && onlyNodes(srcA, ra[0], ra[1], nodes)) {
        const n0 = nodes[0];
        out.push({ ...base, key: `del:${n0.path}`, kind: 'removed', label: partName(n0), desc: nodes.length > 1 ? `${nodes.length} つの部分を削除` : `「${short(textOf(srcA, n0) || n0.tag, 24)}」を削除`, a: { kind: 'paths', paths: nodes.map((x) => x.path) }, b: ghostAt(docB, atB), onlyIn: 'a', order: atB, mapped: true });
        continue;
      }
    }
    // 変えた：両方で、その範囲を囲む要素を探す。広すぎるときは、まるごと入っている 1 つの要素を使う
    let nA = cA;
    let nB = cB;
    if (nA && BROAD.has(nA.tag) && ra) {
      const x = inside(docA, ra[0], ra[1]);
      nA = x.length === 1 ? x[0] : null;
    }
    if (nB && BROAD.has(nB.tag) && rb) {
      const x = inside(docB, rb[0], rb[1]);
      nB = x.length === 1 ? x[0] : null;
    }
    if (!nA || !nB || BROAD.has(nA.tag) || BROAD.has(nB.tag)) {
      out.push({ ...base, key: `code:${h.i}`, kind: 'code', label: 'ページの構成', desc: 'いくつかの部分にまたがる違いです。デザインの場所は特定できないため、コードで確かめてください', a: null, b: null, mapped: false });
      continue;
    }
    const tA = textOf(srcA, nA);
    const tB = textOf(srcB, nB);
    const attrs = [...new Set([...Object.keys(nA.attrs), ...Object.keys(nB.attrs)])].filter((k) => nA!.attrs[k] !== nB!.attrs[k]);
    const label = partName(nB);
    let kind: ChangeKind = 'element';
    let desc: string;
    if (nA.tag !== nB.tag) desc = `${partName(nA)}（${nA.tag}）→ ${label}（${nB.tag}）`;
    else if (!attrs.length && tA !== tB) {
      kind = 'text';
      desc = `「${short(tA)}」→「${short(tB)}」`;
    } else if (attrs.includes('src') && (nB.tag === 'img' || nB.tag === 'source' || nB.tag === 'video')) desc = `${short(nA.attrs.src ?? 'なし', 30)} → ${short(nB.attrs.src ?? 'なし', 30)}`;
    else if (attrs.includes('href')) desc = `リンク先 ${short(nA.attrs.href ?? 'なし', 30)} → ${short(nB.attrs.href ?? 'なし', 30)}`;
    else if (attrs.length) desc = `${attrs.slice(0, 3).join('・')} を変更${tA !== tB ? '・文字も変更' : ''}`;
    else desc = '中身を変更';
    out.push({ ...base, key: `el:${nA.path}>${nB.path}`, kind, label, desc, a: { kind: 'paths', paths: [nA.path] }, b: { kind: 'paths', paths: [nB.path] }, mapped: true });
  }
  return out;
}

// --- CSS ---

const COLOR_PROPS = /^(color|background|background-color|border(-top|-right|-bottom|-left)?-color|outline-color|fill|stroke|accent-color|caret-color|text-decoration-color|column-rule-color)$/;
const COLOR_VALUE = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|hwb|lab|lch|oklab|oklch|color)\([^)]*\)|transparent|currentcolor|white|black|red|green|blue|gray|grey|orange|yellow|purple|pink|brown|navy|teal)$/i;
const SIZE_VALUE = /^-?[\d.]+(px|rem|em|%|vh|vw|pt|ch|vmin|vmax)?(\s+-?[\d.]+(px|rem|em|%|vh|vw|pt|ch)?){0,3}$/;
const PROP_LABEL: Record<string, string> = {
  'background-color': '背景の色',
  background: '背景',
  color: '文字の色',
  'font-family': '書体',
  'font-size': '文字の大きさ',
  'font-weight': '文字の太さ',
  'line-height': '行の高さ',
  'letter-spacing': '文字の間隔',
  margin: '外側の余白',
  padding: '内側の余白',
  gap: '間隔',
  'border-radius': '角丸',
  border: '枠線',
  'border-color': '枠線の色',
  width: '幅',
  'max-width': '最大の幅',
  height: '高さ',
  'min-height': '最小の高さ',
  'box-shadow': '影',
  'text-align': '文字の配置',
  display: '並べ方',
};

export function propLabel(prop: string): string {
  if (PROP_LABEL[prop]) return PROP_LABEL[prop];
  if (/^margin-/.test(prop)) return '外側の余白';
  if (/^padding-/.test(prop)) return '内側の余白';
  return prop;
}

export function propKind(prop: string, before: string | null, after: string | null): PropKind {
  const vals = [before, after].filter((v): v is string => v !== null).map((v) => v.trim());
  if (prop === 'font-family' || (prop.startsWith('--') && /font/i.test(prop))) return 'font';
  if (COLOR_PROPS.test(prop) && vals.every((v) => COLOR_VALUE.test(v))) return 'color';
  if (prop.startsWith('--') && vals.length && vals.every((v) => COLOR_VALUE.test(v))) return 'color';
  if (vals.length && vals.every((v) => SIZE_VALUE.test(v))) return 'size';
  return 'other';
}

const ruleKey = (r: CssRule) => `${r.media ?? ''}|${r.selector}`;

function declMap(r: CssRule | undefined): Map<string, string> {
  const m = new Map<string, string>();
  if (r) for (const d of r.decls) if (!d.disabled) m.set(d.prop, d.value.trim() + (d.important ? ' !important' : ''));
  return m;
}

// 全体にかかるルール（配色・書体・大きさのまとめに入れる）
const GLOBAL = new Set([':root', 'html', 'body', '*', 'html, body', ':root, body']);

// CSS のまとまり → 変わったルールごとの違い
function cssChanges(fd: FileDiff, a: CssSheet, b: CssSheet, srcA: string, srcB: string): { rules: { key: string; selector: string; media: string | null; props: StyleProp[]; hunks: number[]; order: number }[]; loose: number[] } {
  const sa = lineStarts(srcA);
  const sb = lineStarts(srcB);
  const lineA = (off: number) => upper(sa, off);
  const lineB = (off: number) => upper(sb, off);
  const byKey = new Map<string, { hunks: Set<number>; order: number }>();
  const loose: number[] = [];
  for (const h of fd.hunks) {
    const keys = new Set<string>();
    const hit = (r: CssRule, line: (o: number) => number, l0: number, l1: number, empty: boolean) => {
      const r0 = line(r.selStart);
      const r1 = line(r.close) + 1;
      return empty ? r0 < l0 && l0 < r1 : r0 < l1 && l0 < r1;
    };
    for (const r of a.rules) if (hit(r, lineA, h.a0, h.a1, h.a1 === h.a0)) keys.add(ruleKey(r));
    for (const r of b.rules) if (hit(r, lineB, h.b0, h.b1, h.b1 === h.b0)) keys.add(ruleKey(r));
    let used = false;
    for (const k of keys) {
      const ra = a.rules.filter((r) => ruleKey(r) === k);
      const rb = b.rules.filter((r) => ruleKey(r) === k);
      const ma = declMap(ra[ra.length - 1]);
      const mb = declMap(rb[rb.length - 1]);
      // 同じセレクターのルールが複数あるときは、まとめて比べる
      for (const r of ra.slice(0, -1)) for (const [p, v] of declMap(r)) if (!ma.has(p)) ma.set(p, v);
      for (const r of rb.slice(0, -1)) for (const [p, v] of declMap(r)) if (!mb.has(p)) mb.set(p, v);
      const same = ma.size === mb.size && [...ma].every(([p, v]) => mb.get(p) === v);
      if (same) continue;
      used = true;
      const e = byKey.get(k) ?? { hunks: new Set<number>(), order: (rb[0] ?? ra[0]).selStart };
      e.hunks.add(h.i);
      byKey.set(k, e);
    }
    if (!used) loose.push(h.i);
  }
  const rules = [...byKey].map(([key, e]) => {
    const ra = a.rules.filter((r) => ruleKey(r) === key);
    const rb = b.rules.filter((r) => ruleKey(r) === key);
    const ma = new Map<string, string>();
    const mb = new Map<string, string>();
    for (const r of ra) for (const [p, v] of declMap(r)) ma.set(p, v);
    for (const r of rb) for (const [p, v] of declMap(r)) mb.set(p, v);
    const props: StyleProp[] = [];
    for (const p of new Set([...ma.keys(), ...mb.keys()])) {
      const before = ma.get(p) ?? null;
      const after = mb.get(p) ?? null;
      if (before !== after) props.push({ prop: p, label: propLabel(p), kind: propKind(p, before, after), before, after });
    }
    const r0 = rb[0] ?? ra[0];
    return { key, selector: r0.selector, media: r0.media, props, hunks: [...e.hunks].sort((x, y) => x - y), order: e.order };
  });
  return { rules, loose };
}

// offset が何行目か（0 から）
function upper(starts: number[], off: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= off) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

function pageSheets(files: Record<string, string>, page: string, doc: HDoc | null): string[] {
  if (!doc) return [];
  const out: string[] = [];
  for (const s of doc.stylesheets) {
    const f = resolvePath(page, s.href);
    if (f && isCss(f) && f in files && !out.includes(f)) out.push(f);
  }
  return out;
}

// 画像を使っている要素（src が、その素材を指す）
function assetPaths(doc: HDoc | null, page: string, name: string): string[] {
  if (!doc) return [];
  const out: string[] = [];
  for (const n of doc.all) {
    if (!real(n)) continue;
    for (const k of ['src', 'poster', 'href']) {
      const v = n.attrs[k];
      if (v && (k !== 'href' || n.tag === 'image') && resolvePath(page, v) === name) out.push(n.path);
    }
  }
  return out;
}

// PageEdit が自動で付けた名前（.pe-xxxx）だけのルールは、クラス名ではなく、当たるものの呼び名で示す（例：見出し「喫茶ひだまり」）
const STATE_NAME: Record<string, string> = { ':hover': 'マウスを乗せたとき', ':active': '押している間', ':focus': 'キーで選んだとき', ':focus-visible': 'キーで選んだとき' };
function ruleName(selector: string, docs: (HDoc | null)[]): string {
  const m = /^\.(pe-[a-z0-9]+)(:[a-z-]+)?$/.exec(selector.trim());
  if (m && (!m[2] || STATE_NAME[m[2]])) {
    for (const d of docs) {
      const n = d?.all.find((x) => (x.attrs.class ?? '').split(/\s+/).includes(m[1]));
      if (!n) continue;
      const t = short(textOf(d!.src, n), 16);
      return `${partName(n)}${t ? `「${t}」` : ''}${m[2] ? `（${STATE_NAME[m[2]]}）` : ''}`;
    }
  }
  return `「${short(selector, 28)}」`;
}

// 2 つの中身の違いを、ページについて調べる。diffs：ファイルごとの違い（使い回すとき）
export function compareSides(A: Side3, B: Side3, page: string, diffs?: FileDiff[]): CompareResult {
  const names = [...new Set([...Object.keys(A.files), ...Object.keys(B.files)])];
  const all = diffs ?? names.map((f) => diffFile(f, A.files[f], B.files[f]));
  const changed = all.filter((d) => d.status !== 'same');
  for (const d of changed) for (const h of d.hunks) h.changes = [];
  const pageIn = { a: A.files[page] !== undefined, b: B.files[page] !== undefined };
  const docA = pageIn.a ? parseHtml(A.files[page]) : null;
  const docB = pageIn.b ? parseHtml(B.files[page]) : null;
  const sheets = [...new Set([...pageSheets(A.files, page, docA), ...pageSheets(B.files, page, docB)])];
  const drafts: Draft[] = [];
  const pd = changed.find((d) => d.file === page);
  if (pageIn.a !== pageIn.b) {
    drafts.push({ key: 'page', kind: 'page', label: 'ページ', desc: `このページは ${pageIn.a ? 'B' : 'A'} の案にはありません`, file: page, hunks: pd ? pd.hunks.map((h) => h.i) : [], a: pageIn.a ? { kind: 'page' } : null, b: pageIn.b ? { kind: 'page' } : null, onlyIn: pageIn.a ? 'a' : 'b', mapped: true, order: -2 });
  } else if (pd && docA && docB) drafts.push(...htmlChanges(pd, A.files[page], B.files[page], docA, docB));
  // 配色・書体・大きさ（全体にかかるルール）は 1 つにまとめる
  const theme: StyleProp[] = [];
  const themeHunks: { file: string; h: number }[] = [];
  for (const f of sheets) {
    const fd = changed.find((d) => d.file === f);
    if (!fd) continue;
    const srcA = A.files[f] ?? '';
    const srcB = B.files[f] ?? '';
    const { rules } = cssChanges(fd, parseCss(srcA), parseCss(srcB), srcA, srcB);
    for (const r of rules) {
      const global = (!r.media && GLOBAL.has(r.selector.replace(/\s+/g, ' '))) || r.props.every((p) => p.prop.startsWith('--'));
      if (global && r.props.some((p) => p.kind !== 'other')) {
        for (const p of r.props) theme.push(r.selector === ':root' ? p : { ...p, selector: r.selector });
        for (const h of r.hunks) themeHunks.push({ file: f, h });
        continue;
      }
      drafts.push({ key: `css:${f}:${r.key}`, kind: 'style', label: `${ruleName(r.selector, [docB, docA])}の見た目`, desc: r.props.slice(0, 3).map((p) => `${p.label} ${p.before ?? 'なし'} → ${p.after ?? 'なし'}`).join('・') + (r.props.length > 3 ? ` ほか ${r.props.length - 3} 件` : '') + (r.media ? `（${short(r.media, 30)} のとき）` : ''), file: f, hunks: r.hunks, a: { kind: 'selector', selector: r.selector, media: r.media }, b: { kind: 'selector', selector: r.selector, media: r.media }, props: r.props, mapped: true, order: 1e9 + sheets.indexOf(f) * 1e7 + r.order });
    }
  }
  if (theme.length) {
    const f = themeHunks[0].file;
    drafts.push({ key: 'theme', kind: 'theme', label: '配色・書体・大きさ', desc: theme.slice(0, 3).map((p) => p.label).join('・'), file: f, hunks: [...new Set(themeHunks.filter((x) => x.file === f).map((x) => x.h))], a: { kind: 'page' }, b: { kind: 'page' }, props: theme, mapped: true, order: -1 });
  }
  // 画像：同じ名前で中身が違う（コードは同じ）
  const assets: AssetChange[] = [];
  for (const n of [...new Set([...Object.keys(A.assets), ...Object.keys(B.assets)])].sort()) {
    const x = A.assets[n];
    const y = B.assets[n];
    if (x === y) continue;
    assets.push({ name: n, status: x === undefined ? 'added' : y === undefined ? 'removed' : 'changed' });
    if (x !== undefined && y !== undefined) {
      const pa = assetPaths(docA, page, n);
      const pb = assetPaths(docB, page, n);
      if (pa.length || pb.length) drafts.push({ key: `img:${n}`, kind: 'image', label: '画像の中身', desc: `${n}（ファイルの名前は同じで、画像が違います）`, file: null, hunks: [], a: pa.length ? { kind: 'paths', paths: pa } : null, b: pb.length ? { kind: 'paths', paths: pb } : null, mapped: true, order: 2e9 });
    }
  }
  // 同じ場所の違いは 1 つにまとめる（同じ要素に結びついた、いくつかのまとまり）
  const merged: Draft[] = [];
  for (const d of drafts) {
    const same = merged.find((x) => x.key === d.key);
    if (same) same.hunks = [...new Set([...same.hunks, ...d.hunks])].sort((x, y) => x - y);
    else merged.push(d);
  }
  merged.sort((x, y) => x.order - y.order);
  const changes: Change[] = merged.map(({ key: _k, order: _o, ...d }, i) => ({ ...d, n: i + 1 }));
  for (const c of changes) {
    const fd = c.file ? changed.find((d) => d.file === c.file) : undefined;
    if (fd) for (const h of c.hunks) fd.hunks[h]?.changes.push(c.n);
  }
  const related = new Set([page, ...sheets]);
  const others = changed.filter((d) => !related.has(d.file)).map((d) => ({ file: d.file, hunks: Math.max(1, d.hunks.length) }));
  const rank = (f: string) => (f === page ? 0 : sheets.includes(f) ? 1 : isHtml(f) ? 2 : isCss(f) ? 3 : 4);
  const files = changed.slice().sort((x, y) => rank(x.file) - rank(y.file) || x.file.localeCompare(y.file));
  return { page, pageIn, files, changes, others, assets };
}

// ファイルごとの違い（ページを変えても使い回す。まとまりの番号の対応は compareSides が振り直す）
export function diffAll(A: Side3, B: Side3): FileDiff[] {
  const names = [...new Set([...Object.keys(A.files), ...Object.keys(B.files)])];
  return names.map((f) => diffFile(f, A.files[f], B.files[f]));
}

// デザインの番号 → コードの場所（6.6：いまのファイル → 比べているページのファイル → 変更のあるファイル）
export function codeFor(r: CompareResult, n: number, curFile: string | null): { file: string; hunk: number } | null {
  const c = r.changes.find((x) => x.n === n);
  if (!c) return null;
  const has = (f: string | null) => !!f && r.files.some((d) => d.file === f && d.hunks.some((h) => h.changes.includes(n)));
  const file = has(curFile) ? curFile! : has(r.page) ? r.page : (r.files.find((d) => d.hunks.some((h) => h.changes.includes(n)))?.file ?? null);
  if (!file) return null;
  const fd = r.files.find((d) => d.file === file)!;
  return { file, hunk: fd.hunks.find((h) => h.changes.includes(n))!.i };
}

// セレクターから、ページの中で当てはまる要素を探すための形（:hover などを外す）。探せない形なら null
export function selectorForMatch(sel: string): string | null {
  const parts = splitSelectors(sel)
    .map((s) => s.replace(/::?(hover|focus|focus-visible|focus-within|active|visited|before|after|placeholder|selection|marker|first-line|first-letter)\b/g, '').trim())
    .filter((s) => s && s !== ':root');
  return parts.length ? parts.join(', ') : null;
}
