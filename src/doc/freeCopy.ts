// 自由配置（UX-02）の複製・コピー・貼り付け・削除で、HTML と CSS を安全に扱うための計算（画面には触らない）。
// - 「配置用のクラス」：PageEdit が位置を書くために付けた pe-<英数字5文字>。名前だけでは利用者のクラス（pe-title など）と
//   見分けられないので、付いている場所（エリアか、その直接の子）・CSS の書き方・ほかからの参照を合わせて判断する。
//   判断できないときは、利用者のクラスとして扱い、書き換えも削除もしない
// - 複製では、配置用のクラスに新しい名前を付け、その名前のルールだけを写す（共通のデザインのセレクターは写さない）
// - 削除では、どこからも使われなくなった配置用のクラスの、PageEdit の書き方のルールだけを片付ける
import { parseCss, splitSelectors, type CssSheet } from './css';
import { cutRange, FREE_CLASS, newPeClass, SP_MEDIA, TABLET_MEDIA, takenPeClasses, upsertRule } from './free';
import { classList, escapeAttr, parseHtml, type HNode } from './html';
import { LAYOUT_FILE, patchGridCss, WRAP_CLASS, type GRule } from './freeGrid';
import { isCss, isHtml, isJs, relativePath, resolvePath, urlPath } from './types';

const ID5 = /^pe-[a-z0-9]{5}$/;
// 配置用のクラスになりうる名前（pe- と英数字 5 文字）。これだけでは PageEdit が付けたものとは決めない
export const isIdClass = (c: string) => ID5.test(c) && c !== FREE_CLASS;
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const classRe = (c: string, flags = '') => new RegExp(`\\.${esc(c)}(?![\\w-])`, flags);
const idRe = (id: string, flags = '') => new RegExp(`#${esc(id)}(?![\\w-])`, flags);

// --- PageEdit が書くセレクターの形 ---

export type ShapeKind = 'pc' | 'tablet' | 'sp' | 'area' | 'area-tablet' | 'area-sp';
const PE = 'pe-[a-z0-9]{5}';
const SHAPES: [ShapeKind, RegExp][] = [
  ['pc', new RegExp(`^\\.(${PE})$`)],
  ['tablet', new RegExp(`^\\.pe-free\\s*>\\s*\\.(${PE})$`)],
  ['sp', new RegExp(`^\\.pe-free\\.(${PE})\\s*>\\s*\\.(${PE})$`)],
  ['area-tablet', new RegExp(`^\\.pe-free\\.(${PE})$`)],
  ['area-sp', new RegExp(`^body\\s+\\.pe-free\\.(${PE})$`)],
];
// セレクターの 1 つ（a, b の a）が PageEdit の書く形なら、その種類と、出てくるクラス（エリア → 要素の順）
export function shapeOf(part: string): { kind: ShapeKind; classes: string[] } | null {
  const p = part.trim();
  for (const [kind, re] of SHAPES) {
    const m = re.exec(p);
    if (m) return { kind, classes: m.slice(1) };
  }
  return null;
}
const isChildShape = (k: ShapeKind) => k === 'pc' || k === 'tablet' || k === 'sp';

// 配置のルールに PageEdit が書くプロパティ（これ以外を含むルールは、利用者が手を入れたものとして丸ごと残す）
export const PLACE_PROPS = new Set([
  'position', 'left', 'top', 'right', 'bottom', 'margin', 'width', 'height', 'min-height', 'max-width', 'z-index', 'aspect-ratio', 'object-fit',
  'isolation', 'display', 'grid-template-columns', 'row-gap', 'align-content', 'padding', 'grid-row', 'grid-column', 'justify-self', 'align-self',
  // 案D-3（配置専用の CSS）
  'contain', '--pe-cw', 'grid-template-rows', 'padding-block',
]);

// スマホの並び（spRules）が要素に書くプロパティ。要素だけを写すときは写さず、計算し直す
const SP_LAYOUT_PROPS = new Set(['position', 'left', 'top', 'margin', 'grid-row', 'grid-column', 'width', 'max-width', 'height', 'min-height', 'object-fit', 'justify-self', 'align-self']);

// --- プロジェクトの中での使われ方 ---

export interface Ctx {
  sheets: { file: string; src: string; sheet: CssSheet }[];
  htmlCount: Map<string, number>; // クラス → それを付けている要素の数（すべての HTML）
  js: string; // JavaScript（.js と、HTML の <script> の中）
}

const CLASS_ATTR = /\sclass\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
const EVENT_ATTR = /\son[a-z]+\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
export function makeCtx(files: Record<string, string>): Ctx {
  const sheets: Ctx['sheets'] = [];
  const htmlCount = new Map<string, number>();
  const js: string[] = [];
  for (const [file, src] of Object.entries(files)) {
    if (isCss(file)) {
      const sheet = parseCss(src);
      if (!sheet.error) sheets.push({ file, src, sheet });
    } else if (isHtml(file)) {
      for (const m of src.matchAll(CLASS_ATTR)) {
        for (const c of new Set((m[1] ?? m[2] ?? m[3] ?? '').split(/\s+/).filter(Boolean))) htmlCount.set(c, (htmlCount.get(c) ?? 0) + 1);
      }
      for (const m of src.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) js.push(m[1]);
      // イベント属性（onclick など）と javascript: のリンクの中も JavaScript として見る
      for (const m of src.matchAll(EVENT_ATTR)) js.push(m[1] ?? m[2] ?? m[3] ?? '');
      for (const m of src.matchAll(/\s(?:href|action|formaction)\s*=\s*(["'])\s*javascript:([\s\S]*?)\1/gi)) js.push(m[2]);
    } else if (isJs(file)) js.push(src);
  }
  return { sheets, htmlCount, js: js.join('\n') };
}

// ページが読み込む CSS ファイル（<link rel="stylesheet"> の順。あとのものほど優先される）
export function pageSheets(page: string, files: Record<string, string>): string[] {
  const src = files[page];
  if (src === undefined) return [];
  const out: string[] = [];
  for (const l of parseHtml(src).stylesheets) {
    const f = resolvePath(page, l.href);
    if (f && files[f] !== undefined && isCss(f) && !out.includes(f)) out.push(f);
  }
  return out;
}
// ctx の CSS を、そのページが読み込むものだけ（読み込む順）にする
export const ctxForPage = (ctx: Ctx, page: string, files: Record<string, string>): Ctx => ({ ...ctx, sheets: pageSheets(page, files).map((f) => ctx.sheets.find((s) => s.file === f)).filter((s): s is Ctx['sheets'][number] => !!s) });

// JavaScript から名前で使われている（classList.add('pe-x') など）
export const usedByJs = (ctx: Ctx, c: string) => new RegExp(`(^|[^\\w-])${esc(c)}(?![\\w-])`).test(ctx.js);

// PageEdit が位置を書いた跡があるか。left・top・grid-row のどれか 1 つだけでは決めず、PageEdit が書く宣言の組み合わせがそろったルールだけを跡とする
// - 要素（PC・タブレット）：position: absolute ＋ left（%）＋ top（px）（動かす・置くと、いつも 3 つを一緒に書く）
// - 要素（スマホ）：position: relative ＋ grid-row ＋ grid-column ＋ justify-self ＋ align-self（スマホの並びで、いつも一緒に書く）
// - エリア：body .pe-free.pe-A に display: grid（スマホの並び）、または .pe-free.pe-A > … にスマホの形がそろったルール
// 利用者が同じ組み合わせを手で書いたときは見分けられない（既知の制限）
export function hasEvidence(ctx: Ctx, c: string, role: 'area' | 'child'): boolean {
  for (const { sheet } of ctx.sheets) {
    for (const r of sheet.rules) {
      if (!classRe(c).test(r.selector)) continue;
      const live = new Map(r.decls.filter((d) => !d.disabled).map((d) => [d.prop, d.value.trim().toLowerCase()]));
      // 案D-3：要素・入れ物は grid-row: pe-x-t / pe-x-b、エリアは列の線（content-start）。どちらも名前付きの線で、PageEdit だけが書く形
      if (r.selector.trim() === `.${c}` && !r.media) {
        if (role === 'child' && live.get('grid-row') === `${c}-t / ${c}-b`) return true;
        if (role === 'area' && /\bcontent-start\b/.test(live.get('grid-template-columns') ?? '')) return true;
      }
      const placed = live.get('position') === 'absolute' && /%$/.test(live.get('left') ?? '') && /px$/.test(live.get('top') ?? '');
      const spPlaced = live.get('position') === 'relative' && ['grid-row', 'grid-column', 'justify-self', 'align-self'].every((p) => live.has(p));
      for (const part of splitSelectors(r.selector)) {
        const s = shapeOf(part);
        if (!s) continue;
        if (role === 'child' && isChildShape(s.kind) && s.classes[s.classes.length - 1] === c && (s.kind === 'sp' ? spPlaced : placed)) return true;
        if (role === 'area') {
          if (s.kind === 'sp' && s.classes[0] === c && spPlaced) return true;
          if (s.kind === 'area-sp' && s.classes[0] === c && live.get('display') === 'grid') return true;
        }
      }
    }
  }
  return false;
}

// このクラスが出てくるセレクターが、すべて PageEdit の書く形か（手書きのセレクター .hero .pe-x などがない）
export function onlyOurShapes(ctx: Ctx, c: string): boolean {
  const re = classRe(c);
  for (const { sheet } of ctx.sheets) {
    for (const r of sheet.rules) {
      if (!re.test(r.selector)) continue;
      for (const part of splitSelectors(r.selector)) if (re.test(part) && !shapeOf(part)) return false;
    }
  }
  return true;
}

export type Role = 'area' | 'child';
// 入れ物（案D-3 の独立した列）の中の子も、エリアの子として扱う
const inWrap = (n: HNode) => !!n.parent && classList(n.parent).includes(WRAP_CLASS) && !!n.parent.parent && classList(n.parent.parent).includes(FREE_CLASS);
export const roleOf = (n: HNode): Role | null => (classList(n).includes(FREE_CLASS) ? 'area' : (n.parent && classList(n.parent).includes(FREE_CLASS)) || inWrap(n) ? 'child' : null);

// 位置を書いてよい、配置用のクラス。trusted：この操作で新しく付けた名前
// 跡があり、その要素 1 つだけが使い、JavaScript から使われていないものだけ。なければ null（新しい名前を付ける）
export function placementClass(ctx: Ctx, n: HNode, role: Role, trusted: Set<string> = new Set()): string | null {
  const cands = classList(n).filter(isIdClass);
  const t = cands.find((c) => trusted.has(c));
  if (t) return t;
  return cands.find((c) => hasEvidence(ctx, c, role) && (ctx.htmlCount.get(c) ?? 0) === 1 && !usedByJs(ctx, c)) ?? null;
}

// ほかの要素と共有している配置用のクラス（以前の複製でできたもの）。新しい名前に写して、この要素だけ独立させる
export function sharedPlacement(ctx: Ctx, n: HNode, role: Role): string | null {
  return classList(n).filter(isIdClass).find((c) => hasEvidence(ctx, c, role) && (ctx.htmlCount.get(c) ?? 0) > 1 && !usedByJs(ctx, c)) ?? null;
}

// --- ルールを写す ---

export interface CopiedRule {
  file: string; // 元のルールがあった CSS
  media: string | null;
  selector: string;
  decls: [string, string][]; // !important は値に付ける
}

// map：'.pe-old' → '.pe-new'、'#old' → '#new'。shapedOnly：手書きのセレクターにも出てくるクラス（PageEdit の形のセレクターだけ写す）。
// area：要素だけを写すとき、行き先のエリアのクラス（ほかのエリア向けのスマホのルールは写さない）。undefined ならエリアを問わない
export function copyRules(ctx: Ctx, map: Map<string, string>, opts: { shapedOnly?: Set<string>; area?: string | null; noSp?: boolean } = {}): CopiedRule[] {
  const out: CopiedRule[] = [];
  const keys = [...map.keys()];
  const test = (part: string, k: string) => (k.startsWith('#') ? idRe(k.slice(1)) : classRe(k.slice(1))).test(part);
  for (const { file, sheet } of ctx.sheets) {
    for (const r of sheet.rules) {
      if (!keys.some((k) => r.selector.includes(k))) continue;
      const parts: string[] = [];
      const spParts: string[] = []; // noSp：行き先のエリアに付け替えた、スマホのルール（並びの宣言は除いて写す）
      for (const part of splitSelectors(r.selector)) {
        const hit = keys.filter((k) => test(part, k));
        if (!hit.length) continue;
        const shape = shapeOf(part);
        if (!shape && hit.some((k) => !k.startsWith('#') && opts.shapedOnly?.has(k.slice(1)))) continue;
        let p = part.trim();
        for (const k of hit) p = p.replace(k.startsWith('#') ? idRe(k.slice(1), 'g') : classRe(k.slice(1), 'g'), map.get(k)!);
        if (shape?.kind === 'sp' && opts.noSp) {
          // 要素だけを写す：エリアの部分を、貼り付ける先のエリアにする（エリアが分からなければ写さない）
          if (!opts.area || map.has(`.${shape.classes[0]}`)) continue;
          spParts.push(p.replace(classRe(shape.classes[0]), `.${opts.area}`));
          continue;
        }
        if (shape?.kind === 'sp' && opts.area !== undefined) {
          const a = shape.classes[0];
          if (!map.has(`.${a}`) && a !== opts.area) continue;
        }
        parts.push(p);
      }
      // 案D-3 の線の名前（pe-x-t など）も、新しいクラスの名前に付け替える
      const lines = (v: string) => {
        let o = v;
        for (const k of keys) if (k.startsWith('.')) o = o.replace(new RegExp(`(^|[^\\w-])${esc(k.slice(1))}-(t|b|l|r)(?![\\w-])`, 'g'), (_a, pre: string, side: string) => `${pre}${map.get(k)!.slice(1)}-${side}`);
        return o;
      };
      const decls = r.decls.filter((d) => !d.disabled).map((d) => [d.prop, lines(d.value.trim()) + (d.important ? ' !important' : '')] as [string, string]);
      if (parts.length && decls.length) out.push({ file, media: r.media, selector: parts.join(', '), decls });
      // スマホの並びの宣言（行の番号・位置・幅など）は、貼り付けたあとに計算し直すので写さない。ただし !important は利用者の指定として写す
      const spDecls = r.decls.filter((d) => !d.disabled && (d.important || !SP_LAYOUT_PROPS.has(d.prop))).map((d) => [d.prop, d.value.trim() + (d.important ? ' !important' : '')] as [string, string]);
      if (spParts.length && spDecls.length) out.push({ file, media: r.media, selector: spParts.join(', '), decls: spDecls });
    }
  }
  return out;
}

// 写したルールを CSS に足す。target：元の CSS → 足す先の CSS。url() は足す先の CSS の場所に合わせる
// すでにある同じセレクターのルール（写す前からあったもの）は書き換えない（写したルールで、関係のない CSS を上書きしないため）
export function addRules(files: Record<string, string>, rules: CopiedRule[], target: (file: string) => string): Record<string, string> {
  const out: Record<string, string> = {};
  const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
  const had = (file: string, sel: string, media: string | null) => {
    const sheet = parseCss(files[file] ?? '');
    return !sheet.error && sheet.rules.some((x) => x.selector.replace(/\s+/g, '') === sel.replace(/\s+/g, '') && norm(x.media) === norm(media));
  };
  for (const r of rules) {
    const dst = target(r.file);
    if (had(dst, r.selector, r.media)) continue;
    const decls = dst === r.file ? r.decls : r.decls.map(([p, v]) => [p, rebaseCssUrls(v, r.file, dst)] as [string, string]);
    if (dst === LAYOUT_FILE) {
      // 配置専用の CSS：PC のルールは @media より前に足す（あとに足すと、スマホの並びより強くなってしまう）
      const g: GRule = { sel: r.selector, media: r.media, decls };
      const p = patchGridCss(out[dst] ?? files[dst] ?? '', [], [g]);
      if (p.conflict === undefined) out[dst] = p.text;
      continue;
    }
    out[dst] = upsertRule(out[dst] ?? files[dst] ?? '', r.selector, r.media, decls);
  }
  return out;
}

// --- 相対パス ---

const dirOf = (p: string) => p.split('/').slice(0, -1).join('/');
// from のファイルに書いた相対パスを、to のファイルから同じ場所を指すように直す。外部 URL・data・mailto・tel・#・/ で始まるものはそのまま
export function rebaseUrl(v: string, from: string, to: string): string {
  if (dirOf(from) === dirOf(to)) return v;
  const t = v.trim();
  if (!t || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|\/|\{|\$)/i.test(t)) return v;
  const m = /^([^?#]*)(.*)$/s.exec(t)!;
  if (!m[1]) return v;
  let depth = from.split('/').length - 1;
  for (const seg of m[1].split('/')) {
    if (seg === '..') depth--;
    else if (seg !== '.' && seg !== '') depth++;
    if (depth < 0) return v; // ルートより上を指している（そのまま残す）
  }
  const abs = resolvePath(from, m[1]);
  if (!abs) return v;
  return urlPath(relativePath(to, abs)) + m[2];
}
const CSS_URL = /url\(\s*(['"]?)([^'")]*?)\1\s*\)/g;
export const rebaseCssUrls = (v: string, from: string, to: string) => v.replace(CSS_URL, (all, q: string, u: string) => (u.startsWith('#') ? all : `url(${q}${rebaseUrl(u, from, to)}${q})`));
// srcset の URL の位置（HTML の決まりどおり：空白までが URL。URL の最後の「,」は区切り。そのあとの 1x・480w などは、次の「,」まで）。
// data URL の中の「,」で分けない
export function srcsetUrls(v: string): { start: number; end: number; url: string }[] {
  const out: { start: number; end: number; url: string }[] = [];
  let i = 0;
  while (i < v.length) {
    while (i < v.length && (/\s/.test(v[i]) || v[i] === ',')) i++;
    if (i >= v.length) break;
    const start = i;
    while (i < v.length && !/\s/.test(v[i])) i++;
    let end = i;
    let more = false;
    while (end > start && v[end - 1] === ',') {
      end--;
      more = true;
    }
    if (end > start) out.push({ start, end, url: v.slice(start, end) });
    if (!more) {
      // 1x・480w などを飛ばす（次の「,」まで。括弧の中の「,」は飛ばす）
      let depth = 0;
      while (i < v.length && (depth > 0 || v[i] !== ',')) {
        if (v[i] === '(') depth++;
        else if (v[i] === ')') depth = Math.max(0, depth - 1);
        i++;
      }
    }
  }
  return out;
}
const rebaseSrcset = (v: string, from: string, to: string) => {
  let out = v;
  for (const u of srcsetUrls(v).reverse()) out = out.slice(0, u.start) + rebaseUrl(u.url, from, to) + out.slice(u.end);
  return out;
};

const URL_ATTRS = ['src', 'href', 'poster', 'data', 'action', 'formaction'];
const ID_REF_ATTRS = ['for', 'list', 'form', 'headers', 'popovertarget', 'commandfor', 'aria-labelledby', 'aria-describedby', 'aria-controls', 'aria-owns', 'aria-flowto', 'aria-details', 'aria-errormessage', 'aria-activedescendant'];

// --- 要素を写す（複製・貼り付け） ---

export interface CloneIn {
  html: string; // 写す要素の HTML（1 つ以上）
  rootInFree: boolean; // 元の要素が、自由配置のエリアの直接の子だった
  src: { page: string; files: Record<string, string> }; // 写した時点のファイル
  dst: { page: string; files: Record<string, string> }; // 貼り付ける先
  area?: string | null; // 貼り付ける先のエリアのクラス（要素だけを写すとき）
  pageCopy?: boolean; // ページ全体の複製（html は文書全体。別の文書なので、id は変えない）
  taken?: Set<string>; // すでに使っている pe- の名前（足した名前もここに入る）
  noSp?: boolean; // スマホの行のルールは写さない（自由配置のエリアに貼り付けるとき。あとで計算し直す）
  markRoot?: boolean; // いちばん外の要素に、必ず新しい配置用のクラスを付ける（貼り付けたあとに探すため）
}
export interface CloneOut {
  html: string;
  rules: CopiedRule[];
  classMap: Map<string, string>; // 元の配置用のクラス → 新しい名前
  idMap: Map<string, string>;
  root: string | null; // いちばん外の要素の、新しい配置用のクラス
  parts: { html: string; root: string | null }[]; // いちばん外の要素ごとの HTML と、新しい配置用のクラス（ページ全体の複製では空）
}

const ID_ATTR = /\sid\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
export const idsIn = (html: string) => new Set([...html.matchAll(ID_ATTR)].map((m) => m[1] ?? m[2] ?? m[3] ?? '').filter(Boolean));
// プロジェクトで使っている id（すべての HTML の id 属性と、CSS のセレクターの #id）
function projectIds(files: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const [f, src] of Object.entries(files)) {
    if (isHtml(f)) for (const id of idsIn(src)) out.add(id);
    else if (isCss(f)) {
      const sheet = parseCss(src);
      if (sheet.error) continue;
      for (const r of sheet.rules) for (const m of r.selector.matchAll(/#([\w-]+)/g)) out.add(m[1]);
    }
  }
  return out;
}

export function cloneFragment(inp: CloneIn): CloneOut {
  const pre = inp.pageCopy ? '' : '<body>';
  let src = inp.pageCopy ? inp.html : `${pre}${inp.html}</body>`;
  const doc = parseHtml(src);
  const body = doc.body;
  const ctx = makeCtx(inp.src.files);
  const taken = inp.taken ?? new Set([...takenPeClasses(inp.dst.files), ...takenPeClasses(inp.src.files)]);
  const classMap = new Map<string, string>();
  const shapedOnly = new Set<string>();
  const idMap = new Map<string, string>();
  if (!body) return { html: inp.html, rules: [], classMap, idMap, root: null, parts: [] };
  const nodes = inp.pageCopy ? doc.all.filter((n) => !n.implied) : doc.all.filter((n) => n !== body && !n.implied && n.start >= pre.length);
  const isRoot = (n: HNode) => !inp.pageCopy && n.parent === body;
  const role = (n: HNode): Role | null => (classList(n).includes(FREE_CLASS) ? 'area' : (n.parent && n.parent !== body && classList(n.parent).includes(FREE_CLASS)) || (n.parent !== body && inWrap(n)) || (isRoot(n) && inp.rootInFree) ? 'child' : null);
  const rootOf = new Map<HNode, string>(); // いちばん外の要素 → その新しい配置用のクラス
  // 配置用のクラスに新しい名前（手書きのセレクターにも出てくるクラスは残して、新しい名前を足す）
  const classOut = new Map<HNode, string[]>();
  for (const n of nodes) {
    const r = role(n);
    const cls = classList(n);
    if (!r) {
      if (isRoot(n) && inp.markRoot) {
        const nr = newPeClass(taken);
        rootOf.set(n, nr);
        classOut.set(n, [...cls, nr]);
      }
      continue;
    }
    let next = cls;
    for (const c of cls.filter(isIdClass)) {
      if (!hasEvidence(ctx, c, r) || usedByJs(ctx, c)) continue;
      const nn = classMap.get(c) ?? newPeClass(taken);
      classMap.set(c, nn);
      if (onlyOurShapes(ctx, c)) next = next.map((x) => (x === c ? nn : x));
      else {
        shapedOnly.add(c);
        next = [...next, nn];
      }
    }
    if (isRoot(n)) {
      let nr = next.find((c) => [...classMap.values()].includes(c) && !cls.includes(c)) ?? null;
      if (!nr && inp.markRoot) {
        nr = newPeClass(taken);
        next = [...next, nr];
      }
      if (nr) rootOf.set(n, nr);
    }
    if (next !== cls) classOut.set(n, next);
  }
  const root = [...rootOf.values()][0] ?? null;
  // 同じページに同じ id があれば、新しい id（hero-title → hero-title-2）。新しい id は、プロジェクトのどの HTML・CSS・JavaScript
  // でも使っていないものにする（ほかのページの #hero-2 の CSS を、写したルールで書き換えないため）
  if (!inp.pageCopy) {
    const dstIds = idsIn(inp.dst.files[inp.dst.page] ?? '');
    const used = new Set([...idsIn(inp.html), ...projectIds(inp.dst.files), ...projectIds(inp.src.files)]);
    const js = `${makeCtx(inp.dst.files).js}\n${ctx.js}`;
    const free = (id: string) => !used.has(id) && !new RegExp(`(^|[^\\w-])${esc(id)}(?![\\w-])`).test(js);
    for (const n of nodes) {
      const id = n.attrs.id;
      if (!id || !dstIds.has(id) || idMap.has(id)) continue;
      const base = id.replace(/-\d+$/, '');
      let i = 2;
      while (!free(`${base}-${i}`)) i++;
      idMap.set(id, `${base}-${i}`);
      used.add(`${base}-${i}`);
    }
  }
  const rebase = dirOf(inp.src.page) !== dirOf(inp.dst.page);
  // 属性の書き換えを、文字の範囲としてまとめ、後ろから当てる（前の位置がずれない）
  const edits: { at: number; end: number; text: string }[] = [];
  for (const n of nodes) {
    const sets: [string, string][] = [];
    const nc = classOut.get(n);
    if (nc) sets.push(['class', nc.join(' ')]);
    if (n.attrs.id && idMap.has(n.attrs.id)) sets.push(['id', idMap.get(n.attrs.id)!]);
    for (const [name, value] of Object.entries(n.attrs)) {
      if (name === 'class' || name === 'id') continue;
      let v = value;
      if (idMap.size) {
        if (ID_REF_ATTRS.includes(name)) v = v.split(/(\s+)/).map((t) => idMap.get(t) ?? t).join('');
        if (name === 'href' && v.startsWith('#') && idMap.has(v.slice(1))) v = `#${idMap.get(v.slice(1))}`;
        if (v.includes('url(')) v = v.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (all, q: string, id: string) => (idMap.has(id) ? `url(${q}#${idMap.get(id)}${q})` : all));
      }
      if (rebase) {
        if (URL_ATTRS.includes(name)) v = rebaseUrl(v, inp.src.page, inp.dst.page);
        else if (name === 'srcset') v = rebaseSrcset(v, inp.src.page, inp.dst.page);
        else if (name === 'style') v = rebaseCssUrls(v, inp.src.page, inp.dst.page);
      }
      if (v !== value) sets.push([name, v]);
    }
    for (const [name, value] of sets) {
      const loc = n.attrLoc[name];
      if (loc) edits.push({ at: loc[0], end: loc[1], text: `${name}="${escapeAttr(value)}"` });
      else {
        let at = n.tagEnd - 1;
        if (src[at - 1] === '/') at--;
        while (at > n.start && /\s/.test(src[at - 1])) at--;
        edits.push({ at, end: at, text: ` ${name}="${escapeAttr(value)}"` });
      }
    }
  }
  for (const e of edits.sort((a, b) => b.at - a.at)) src = src.slice(0, e.at) + e.text + src.slice(e.end);
  const html = inp.pageCopy ? src : src.slice(pre.length, src.length - '</body>'.length);
  const map = new Map<string, string>([...[...classMap].map(([a, b]) => [`.${a}`, `.${b}`] as [string, string]), ...[...idMap].map(([a, b]) => [`#${a}`, `#${b}`] as [string, string])]);
  // 写すのは、複製元のページが読み込む CSS のルールだけ（ほかのページだけが使う CSS は写さない）
  const rules = map.size ? copyRules(ctxForPage(ctx, inp.src.page, inp.src.files), map, { shapedOnly, area: inp.pageCopy ? undefined : inp.area ?? null, noSp: inp.noSp }) : [];
  // いちばん外の要素ごとの HTML（書き換えたあと）
  const parts: { html: string; root: string | null }[] = [];
  if (!inp.pageCopy) {
    const roots = nodes.filter(isRoot).map((n) => rootOf.get(n) ?? null);
    const d2 = parseHtml(`${pre}${html}</body>`);
    d2.body?.children.filter((n) => !n.implied).forEach((n, i) => parts.push({ html: `${pre}${html}</body>`.slice(n.start, n.end), root: roots[i] ?? null }));
  }
  return { html, rules, classMap, idMap, root, parts };
}

// 自由配置の要素をいくつかまとめて写す（複製・貼り付け）。parts：要素ごとの HTML と、探すための新しい配置用のクラス。
// 1 回で写すので、id の対応表をすべての要素で共有し、写した要素どうしの参照（リンク・label・aria）をまとめて付け替える
// 写した要素の数が合わない（壊れた HTML など）ときは null（何も貼り付けない）
export function cloneItems(htmls: string[], inp: Omit<CloneIn, 'html' | 'markRoot'>): { parts: { html: string; root: string }[]; rules: CopiedRule[] } | null {
  const out = cloneFragment({ ...inp, html: htmls.join('\n'), markRoot: true });
  if (out.parts.length !== htmls.length || out.parts.some((p) => !p.root)) return null;
  return { parts: out.parts.map((p) => ({ html: p.html, root: p.root! })), rules: out.rules };
}

// --- 素材の確認（別の制作案・制作物に貼り付けるとき） ---

// 中身を見分ける値（同じ名前でも中身が違えば違う値）
export function sigOf(data: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i++) {
    h ^= data.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return `${data.length}:${(h >>> 0).toString(36)}`;
}

// 写す要素とルールが使う素材（プロジェクトのルートからのパス）
export function assetsUsed(html: string, page: string, rules: { file: string; decls: [string, string][] }[], assets: Record<string, string>): string[] {
  const out = new Set<string>();
  const add = (from: string, u: string) => {
    const p = resolvePath(from, u.trim());
    if (p && assets[p] !== undefined) out.add(p);
  };
  const doc = parseHtml(`<body>${html}</body>`);
  for (const n of doc.all) {
    for (const [name, v] of Object.entries(n.attrs)) {
      if (URL_ATTRS.includes(name)) add(page, v);
      else if (name === 'srcset') {
        for (const u of srcsetUrls(v)) if (!/^data:/i.test(u.url)) add(page, u.url);
      } else if (name === 'style') for (const m of v.matchAll(CSS_URL)) add(page, m[2]);
    }
  }
  for (const r of rules) for (const [, v] of r.decls) for (const m of v.matchAll(CSS_URL)) add(r.file, m[2]);
  return [...out];
}

// 足りない素材・中身の違う素材（貼り付けを止める理由）。空なら貼り付けてよい
export function missingAssets(need: Record<string, string>, assets: Record<string, string>): string[] {
  return Object.entries(need).filter(([p, sig]) => assets[p] === undefined || sigOf(assets[p]) !== sig).map(([p]) => p);
}

// --- 削除のあとの片付け ---

// removed：消した要素（消す前の文書の要素）。before：消す前のファイル、after：消したあとのファイル。
// どこからも使われなくなった配置用のクラスの、PageEdit の形のルールだけを片付ける。手書きと思われるルールは残す
// page：要素を消したページ。渡したときは、そのページが読み込む CSS だけを見て、それだけを書き換える（ほかの CSS には触れない）
export function cleanupRemoved(before: Record<string, string>, after: Record<string, string>, removed: HNode[], page?: string): Record<string, string> {
  const sheets = page === undefined ? null : new Set(pageSheets(page, before));
  const all0 = makeCtx(before);
  const ctx = sheets ? { ...all0, sheets: all0.sheets.filter((x) => sheets.has(x.file)) } : all0;
  const all = removed.flatMap((n) => [n, ...descendants(n)]);
  const cands = new Set<string>();
  for (const n of all) {
    const r = roleOf(n);
    if (!r) continue;
    for (const c of classList(n).filter(isIdClass)) if (hasEvidence(ctx, c, r)) cands.add(c);
  }
  if (!cands.size) return {};
  const ctxAfter = makeCtx(after);
  const gone = [...cands].filter((c) => !ctxAfter.htmlCount.get(c) && !usedByJs(ctxAfter, c));
  if (!gone.length) return {};
  const out: Record<string, string> = {};
  for (const [f, src] of Object.entries(after)) {
    if (!isCss(f) || (sheets && !sheets.has(f))) continue;
    const next = removeFreeRules(src, gone);
    if (next !== src) out[f] = next;
  }
  return out;
}
const descendants = (n: HNode): HNode[] => n.children.flatMap((c) => [c, ...descendants(c)]);

// gone のクラスを使う、PageEdit の形のセレクターを外す。ルールが空になれば消し、そのために空になった @media も消す。
// 外すのは、配置のプロパティだけでできた（コメント・!important・無効にした宣言がない）ルールの中だけ
const normMedia = (m: string | null) => (m ?? '').toLowerCase().replace(/\s+/g, '');
const CHILD_PROPS = new Set(['position', 'left', 'top', 'margin', 'width', 'height', 'min-height', 'z-index', 'aspect-ratio', 'object-fit']);
const AREA_PROPS = new Set(['max-width', 'margin', 'min-height']);
const AREA_SP_PROPS = new Set(['display', 'grid-template-columns', 'row-gap', 'align-content', 'min-height', 'padding']);
// 案D-3 の配置専用の CSS で PageEdit が書くプロパティ
const GRID_PROPS = new Set(['grid-row', 'grid-column', 'margin', 'width', 'height', 'align-self', 'justify-self', 'contain', 'object-fit', 'aspect-ratio', 'z-index', 'display', 'align-content', '--pe-cw', 'grid-template-columns', 'grid-template-rows', 'min-height', 'row-gap', 'padding-block']);
function ourGridRule(media: string | null, decls: { prop: string; value: string }[]): boolean {
  const live = new Map(decls.map((d) => [d.prop, d.value.trim().toLowerCase()]));
  if (normMedia(media) !== '' && normMedia(media) !== normMedia(SP_MEDIA)) return false;
  if (![...live.keys()].every((p) => GRID_PROPS.has(p))) return false;
  return live.has('grid-row') || live.has('grid-template-columns') || live.get('display') === 'contents';
}
// 1 つのルールが、その形（kind）で PageEdit が書く中身か。画面幅の条件が違うもの（印刷用など）や、印のないものは手書きとみなす
function ourRule(kind: ShapeKind, media: string | null, decls: { prop: string; value: string }[]): boolean {
  const live = new Map(decls.map((d) => [d.prop, d.value.trim().toLowerCase()]));
  const only = (set: Set<string>) => [...live.keys()].every((p) => set.has(p));
  const want = kind === 'pc' ? null : kind === 'tablet' || kind === 'area-tablet' ? TABLET_MEDIA : SP_MEDIA;
  if (normMedia(media) !== normMedia(want)) return false;
  const placed = live.get('position') === 'absolute' && /%$/.test(live.get('left') ?? '') && /px$/.test(live.get('top') ?? '');
  const spPlaced = live.get('position') === 'relative' && ['grid-row', 'grid-column', 'justify-self', 'align-self'].every((p) => live.has(p));
  switch (kind) {
    case 'pc': return (placed && only(CHILD_PROPS)) || (live.has('min-height') && only(AREA_PROPS));
    case 'tablet': return placed && only(CHILD_PROPS);
    case 'sp': return spPlaced && only(SP_LAYOUT_PROPS);
    case 'area-tablet': return live.has('min-height') && live.size === 1;
    case 'area-sp': return live.get('display') === 'grid' && only(AREA_SP_PROPS);
    default: return false;
  }
}

export function removeFreeRules(css: string, gone: string[]): string {
  const sheet = parseCss(css);
  if (sheet.error || !gone.length) return css;
  const goneSet = new Set(gone);
  const isDead = (part: string) => gone.some((c) => classRe(c).test(part));
  const edits: { start: number; end: number; text: string | null; at: number }[] = [];
  for (const r of sheet.rules) {
    const parts = splitSelectors(r.selector);
    const dead = parts.filter(isDead);
    if (!dead.length) continue;
    // 外すセレクターは PageEdit の形だけ（.hero .pe-x などの手書きは残す）
    if (!dead.every((p) => shapeOf(p)?.classes.some((c) => goneSet.has(c)))) continue;
    const body = css.slice(r.open + 1, r.close);
    if (body.includes('/*') || r.decls.some((d) => d.disabled || d.important || !PLACE_PROPS.has(d.prop))) continue;
    // ルールごとに、PageEdit が書いた形か確かめる（画面幅の条件・印のプロパティ・使うプロパティ）。違えば残す
    if (!dead.every((p) => ourRule(shapeOf(p)!.kind, r.media, r.decls) || (shapeOf(p)!.kind === 'pc' && ourGridRule(r.media, r.decls)))) continue;
    const keep = parts.filter((p) => !isDead(p));
    if (!keep.length) edits.push({ start: r.selStart, end: r.close + 1, text: null, at: r.selStart });
    else {
      const raw = css.slice(r.selStart, r.selEnd);
      const sep = /,\s*\n/.test(raw) ? `,\n${/,\s*\n([ \t]*)/.exec(raw)![1]}` : ', ';
      edits.push({ start: r.selStart, end: r.selEnd, text: keep.join(sep), at: r.selStart });
    }
  }
  let out = css;
  for (const e of edits.sort((a, b) => b.start - a.start)) {
    if (e.text !== null) {
      out = out.slice(0, e.start) + e.text + out.slice(e.end);
      continue;
    }
    // このルールが入っていた @media（消したあと空になれば、それも消す）
    const blk = parseCss(out).media.find((b) => b.open < e.start && e.start < b.close);
    out = cutRange(out, e.start, e.end);
    if (blk) {
      const s2 = parseCss(out);
      const now = [...s2.media].find((b) => b.start === blk.start);
      if (now && !out.slice(now.open + 1, now.close).trim()) out = cutRange(out, now.start, now.close + 1);
    }
  }
  return out;
}
