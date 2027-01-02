// 自由配置 案D-3 改善版（UX-02.2-B）の操作。キャンバスの表示（iframe の DOM）で位置を測り、設計の位置に直して、
// 配置の CSS（css/pageedit-layout.css）とエリアの HTML に書く。計算そのものは doc/freeGrid.ts。
// - 1 回の操作は 1 回の applyFiles（HTML と CSS を一緒に書く。元に戻すと 1 回で両方戻る。途中で止めたら何も書かない）
// - 利用者が手で直した配置のルールは書き換えない（その操作を止めて、理由を知らせる）
// - HTML の形（入れ物・並び）は、手書きの CSS や JavaScript に影響しないと確かめられたときだけ変える。確かめられなければ今の形のまま
// - 帯の記憶は、編集中のメモリーだけ（ファイルには残さない）
import { cmpSpec, indentAt, indentUnit, parseCss, specificity, splitSelectors } from '../../../doc/css';
import { FREE_CLASS, newPeClass, reorderZ, takenPeClasses, upsertRule, type Box, type ZAction } from '../../../doc/free';
import {
  areaInnerHtml, BASE_RULES, BLANK_H, editedRule, emptyAreaRules, generateGrid, gridDiff, inferBands, isWrapNode, LAYOUT_FILE, orderIds, overlapBox, parseGridArea, patchGridCss,
  REF_W, structureOf, TEXT_KINDS, widenButton, WRAP_CLASS, type GEl, type GKind, type GOut, type GPage, type GPrev, type GRule, type ParsedArea,
} from '../../../doc/freeGrid';
import { classList, insertNode, removeNode, setAttr, type HNode } from '../../../doc/html';
import { shapeById, shapeCss, shapeOf, shapeTraits, traitsOf, type Shape } from '../../../doc/shapes';
import { docOf, useStudio } from '../../../store/studio';
import { isHtml } from '../../../doc/types';
import { toast } from '../../common/Toast';
import { canEditPage, mainSheet } from '../actions';
import { boxIn, device, elOf, innerOf, marginOf, useFree } from './freeOps';

const st = () => useStudio.getState();
const r1 = (v: number) => Math.round(v * 10) / 10;

// --- エリアの種類 ---

// このエリアが案D-3 の形か（配置の CSS に、エリアの列の線のルールがある）。ファイルだけで決める
export function gridAreaClass(area: HNode | null | undefined, files: Record<string, string>): string | null {
  if (!area || !classList(area).includes(FREE_CLASS)) return null;
  const layout = files[LAYOUT_FILE];
  if (layout === undefined) return null;
  for (const c of classList(area)) {
    if (!/^pe-[a-z0-9]{5}$/.test(c)) continue;
    const re = new RegExp(`(^|\\n)\\s*\\.${c}\\s*\\{[^}]*grid-template-columns:[^}]*content-start`);
    if (re.test(layout)) return c;
  }
  return null;
}
export const isGridPath = (areaPath: string): boolean => {
  const s = st();
  if (!s.project) return false;
  return !!gridAreaClass(docOf(s.project.files[s.page]).byPath.get(areaPath), s.project.files);
};
// 画面の要素から（表示だけで判断。書くときはファイルで確かめ直す）
export const isGridAreaEl = (el: Element | null): boolean => !!el && el.classList.contains(FREE_CLASS) && !!el.ownerDocument.defaultView?.getComputedStyle(el).getPropertyValue('--pe-cw').trim();
export const isWrapEl = (el: Element | null): boolean => !!el && el.classList.contains(WRAP_CLASS) && !!el.parentElement?.classList.contains(FREE_CLASS);
// このページで、新しい自由配置のエリアを案D-3 で作るか（配置専用の CSS を読み込んでいるページ）
export function pageUsesGrid(page: string, files: Record<string, string>): boolean {
  if (files[LAYOUT_FILE] === undefined) return false;
  return docOf(files[page] ?? '').stylesheets.some((l) => l.href.replace(/^\.\//, '').endsWith('pageedit-layout.css'));
}

// --- 画面の位置 → 設計の位置 ---

const tracks = (v: string) => String(v).replace(/\[[^\]]*\]/g, ' ').trim().split(/\s+/).filter(Boolean).map(parseFloat).filter((x) => !Number.isNaN(x));
const cum = (t: number[]) => {
  const a = [0];
  for (const v of t) a.push(a[a.length - 1] + v);
  return a;
};
export interface ViewMap {
  x(vx: number): number;
  y(vy: number, vx?: number): number;
  scaleX(vx: number, vw: number): number; // 幅
}
// 今の表示の行と列の線（実際の位置）と、設計の線を対応させる。文字が伸びて押し下げられた分を差し引いて、設計の位置にする
export function viewMap(areaEl: Element, g: GOut): ViewMap {
  const win = areaEl.ownerDocument.defaultView!;
  const cs = win.getComputedStyle(areaEl);
  const inner = innerOf(areaEl);
  const A = cum(tracks(cs.gridTemplateRows));
  const conts: { E: number[]; A: number[]; top: number; box: Box }[] = [];
  for (const w of g.wrappers) {
    const n = [...areaEl.children].find((c) => c.classList.contains(w.key));
    if (!n) continue;
    conts.push({ E: w.E, A: cum(tracks(win.getComputedStyle(n).gridTemplateRows)), top: w.t, box: boxIn(n, inner) });
  }
  const map1 = (E2: number[], A2: number[], v: number) => {
    if (v <= 0) return v;
    const k = Math.min(E2.length, A2.length) - 1;
    for (let i = 0; i < k; i++) if (v < A2[i + 1]) return E2[i] + Math.min(v - A2[i], E2[i + 1] - E2[i]);
    return E2[k] + (v - A2[k]);
  };
  const y = (vy: number, vx?: number) => {
    const c = vx === undefined ? null : conts.find((c2) => vx >= c2.box.x && vx <= c2.box.x + c2.box.w && vy >= c2.box.y && vy <= c2.box.y + c2.box.h);
    if (c) return c.top + map1(c.E, c.A, vy - c.box.y);
    return map1(g.rowsE, A, vy);
  };
  const XA = cum(tracks(cs.gridTemplateColumns));
  const XD = g.colsX;
  const x = (vx: number) => {
    if (XA.length !== XD.length) return (vx / Math.max(1, inner.w)) * REF_W;
    for (let i = 0; i < XD.length - 1; i++) {
      if (vx <= XA[i + 1] || i === XD.length - 2) {
        const span = XA[i + 1] - XA[i];
        return XD[i] + (span > 0.01 ? ((vx - XA[i]) / span) * (XD[i + 1] - XD[i]) : 0);
      }
    }
    return vx;
  };
  return { x, y, scaleX: (vx, vw) => x(vx + vw) - x(vx) };
}

// --- 帯の記憶（編集中だけ。保存しない） ---
const bandMem = new Map<string, { css: string; bands: Map<string, string> }>();
const memKey = (area: string) => {
  const s = st();
  return `${s.project?.id}\n${s.planBind.planId ?? ''}\n${s.planBind.epoch}\n${s.saveSession}\n${s.page}\n${area}`;
};

// --- 手書きのコードの保護 ---

const PROTECT = ['position', 'left', 'top', 'right', 'bottom', 'inset', 'grid-row', 'grid-column', 'grid-area', 'grid-row-start', 'grid-row-end', 'grid-column-start', 'grid-column-end', 'translate', 'float'];
const AREA_PROTECT = ['display', 'grid-template-rows', 'grid-template-columns', 'grid-template', 'grid-template-areas', 'grid-auto-rows', 'grid-auto-flow', 'grid', 'position'];
const IMPORTANT = /^(width|height|min-height|max-width|margin|inset|transform|aspect-ratio|align-self|justify-self|z-index)/;
const ONE_CLASS: [number, number, number] = [0, 1, 0];
const safeMatch = (el: Element, sel: string) => {
  try {
    return el.matches(sel);
  } catch {
    return false;
  }
};
interface StyleRuleLike { selectorText: string; style: CSSStyleDeclaration }
// 配置専用の CSS のうち、PageEdit が書くルール（要素・エリア・入れ物の .pe-xxxxx、共通のルール、subgrid がないときの 1 列の並べ方）。
// それ以外は、配置専用の CSS に書いてあっても手書きのルールとして守る
const BASE_SELS = new Set(BASE_RULES.map((r) => r.sel.replace(/\s+/g, ' ')));
const generatedSel = (sel: string) => /^\.pe-[a-z0-9]{5}$/.test(sel.trim()) || BASE_SELS.has(sel.trim().replace(/\s+/g, ' '));
function handRules(d: Document): StyleRuleLike[] {
  const out: StyleRuleLike[] = [];
  const walk = (list: CSSRuleList, layout: boolean) => {
    for (const r of [...list]) {
      const sr = r as CSSStyleRule;
      if (sr.selectorText !== undefined && sr.style) {
        if (!layout || !generatedSel(sr.selectorText)) out.push(sr);
      } else if ((r as CSSGroupingRule).cssRules) {
        // 配置専用の CSS の @supports not (… subgrid) は、PageEdit が書く 1 列の並べ方
        if (layout && /subgrid/.test((r as CSSSupportsRule).conditionText ?? '')) continue;
        walk((r as CSSGroupingRule).cssRules, layout);
      }
    }
  };
  for (const s of d.querySelectorAll('style[data-pe-file]')) {
    const sheet = (s as HTMLStyleElement).sheet;
    if (sheet) walk(sheet.cssRules, s.getAttribute('data-pe-file') === LAYOUT_FILE);
  }
  for (const s of d.querySelectorAll('style:not([data-pe-file]):not(#pe-free-ui)')) {
    const sheet = (s as HTMLStyleElement).sheet;
    if (sheet) walk(sheet.cssRules, false);
  }
  return out;
}
// 手書きの CSS（配置専用の CSS のほか）が、PageEdit の書く配置を上書きしていたら、その理由。なければ null
// 強さが 1 つのクラスより弱いセレクター（img・p など）は、配置の CSS に負けるので数えない
function handConflict(areaEl: Element, els: Element[], writes: Map<Element, string[]>, styleOf: (el: Element) => string | null): string | null {
  const d = areaEl.ownerDocument;
  const strong = (r: StyleRuleLike, el: Element) => splitSelectors(r.selectorText).some((p) => safeMatch(el, p) && cmpSpec(specificity(p), ONE_CLASS) >= 0);
  for (const r of handRules(d)) {
    if (strong(r, areaEl)) for (const p of AREA_PROTECT) if (r.style.getPropertyValue(p)) return `手書きの CSS「${r.selectorText}」が、セクションの ${p} を指定しています`;
    for (const el of els) {
      if (!strong(r, el)) continue;
      for (const p of new Set([...PROTECT, ...(writes.get(el) ?? [])])) if (r.style.getPropertyValue(p) && p !== 'margin') return `手書きの CSS「${r.selectorText}」が ${p} を指定しています（PageEdit も配置に使うため）`;
      for (let i = 0; i < r.style.length; i++) if (r.style.getPropertyPriority(r.style[i]) === 'important' && IMPORTANT.test(r.style[i])) return `手書きの CSS「${r.selectorText}」の ${r.style[i]} に !important があります`;
    }
  }
  // 要素に直接書いた style 属性：どのルールよりも強いので、配置に使うプロパティがあれば止める（色や書体などはそのまま）
  // 画面の要素の style には、ドラッグ中の見た目の移動が入っているので、HTML のファイルに書いてある style 属性を読む
  const inline = (el: Element): CSSStyleDeclaration | null => {
    const text = styleOf(el);
    if (!text) return null;
    const probe = d.createElement('div');
    probe.setAttribute('style', text);
    return probe.style;
  };
  const ast = inline(areaEl);
  if (ast) for (const p of AREA_PROTECT) if (ast.getPropertyValue(p)) return `セクションの style 属性が ${p} を指定しています`;
  for (const el of els) {
    const st0 = inline(el);
    if (!st0) continue;
    for (const p of new Set([...PROTECT, ...(writes.get(el) ?? [])])) if (st0.getPropertyValue(p) && p !== 'margin') return `要素の style 属性が ${p} を指定しています（PageEdit も配置に使うため）`;
    for (let i = 0; i < st0.length; i++) if (st0.getPropertyPriority(st0[i]) === 'important' && IMPORTANT.test(st0[i])) return `要素の style 属性の ${st0[i]} に !important があります`;
  }
  return null;
}

// HTML の形を変えると、手書きの CSS（子・隣・何番目のセレクター）や JavaScript に影響するか。影響しうるなら、その理由
const STRUCT = /[>+~]|:(nth-|first-|last-|only-)|:has\(|:empty/;
function structureRisk(d: Document, pageHtml: string, nextHtml: string, areaPath: string, ignore: Set<string>): string | null {
  const doc = docOf(pageHtml);
  if (doc.scripts.length || /\son[a-z]+\s*=/i.test(pageHtml)) return 'このページには JavaScript があり、HTML の形を変えたときの影響を確かめられないため';
  const sels = handRules(d).map((r) => r.selectorText).filter((s) => STRUCT.test(s));
  if (!sels.length) return null;
  const next = new DOMParser().parseFromString(nextHtml, 'text/html');
  const areaBefore = d.querySelector(`[data-pe="${areaPath}"]`);
  // 同じ要素と分かる名前：エリアの中は、いちばん近い配置用のクラス（入れ物の中を含む）＋そこからの道筋。外は body からの道筋
  const pathIn = (el: Element, stop: Element | null): string => {
    const out: number[] = [];
    for (let e: Element | null = el; e && e !== stop && e.parentElement; e = e.parentElement) out.unshift([...e.parentElement.children].indexOf(e));
    return out.join('.');
  };
  const nameOf = (el: Element, area: Element | null): string => {
    if (!area || !area.contains(el) || el === area) return `out:${pathIn(el, el.ownerDocument.body)}`;
    for (let e: Element | null = el; e && e !== area; e = e.parentElement) {
      const id = [...e.classList].find((c) => /^pe-[a-z0-9]{5}$/.test(c));
      if (id && (e.parentElement === area || e.parentElement?.parentElement === area)) return `${id}/${pathIn(el, e)}`;
    }
    return `in:${pathIn(el, area)}`;
  };
  // 変えたあとのエリア：同じ道筋の要素（エリアの外の道筋は変わらない）
  const areaAfter = (() => {
    const parts = areaPath.split('.').slice(1).map(Number);
    let e: Element | null = next.body;
    for (const i of parts) e = e ? e.children[i] ?? null : null;
    return e;
  })();
  for (const sel of sels) {
    let a: string[];
    let b: string[];
    try {
      a = [...d.body.querySelectorAll(sel)].map((el) => nameOf(el, areaBefore)).filter((n) => !ignore.has(n.split('/')[0]));
      b = [...next.body.querySelectorAll(sel)].map((el) => nameOf(el, areaAfter)).filter((n) => !ignore.has(n.split('/')[0]));
    } catch {
      continue;
    }
    if (a.sort().join('\n') !== b.sort().join('\n')) return `手書きの CSS「${sel}」が当たる要素が変わるため`;
  }
  return null;
}

// --- 1 回の操作 ---

export interface GridCtx {
  page: GPage;
  parsed: ParsedArea;
  vm: ViewMap;
  areaEl: HTMLElement;
  areaCls: string;
  byPath(path: string): GEl | null;
  pathOf(id: string): string | null;
  add(e: GEl, raw: string): void;
  rewrite(id: string, f: (raw: string) => string): void; // 置いてある要素の HTML を書き換える（タグの属性など）
  remove(id: string): void;
  drop(path: string): void; // 配置のない手書きの要素を消す（削除のとき）
  newClass(): string;
  styleCss: { file: string; css: string } | null; // 見た目（ボタンの色など）を書く CSS
  why: string | null; // mutate で止めるときの理由
  want(id: string, vy: number): void; // 利用者が置いた表示の上端（描き直したあとに確かめて、ずれていたら同じ操作の中で直す）
}

interface CommitOpts {
  key?: string;
  label: string;
  select?: string[] | 'keep'; // 選ぶ要素（配置用のクラス）。'keep'：今の選択を同じ要素で選び直す
  apply?: boolean; // false：書かずに結果だけ返す
  html?: string; // 先に書き換えたページの HTML
  extraFiles?: Record<string, string>;
  layout?: boolean; // 位置を変える操作（手書きの配置の CSS を確かめる）
  settle?: boolean; // false：描き直したあとの位置の確かめをしない（確かめの直し自身）
  paths?: string[]; // 位置を変える要素（道筋）
}

export interface GridResult { files: Record<string, string>; select: string[]; out: GOut; ms: number }

export function gridCommit(areaPath: string, mutate: (c: GridCtx) => void, o: CommitOpts): GridResult | null {
  const t0 = performance.now();
  if (o.apply !== false && !canEditPage()) return null;
  const s = st();
  const files = { ...s.project!.files, ...(o.extraFiles ?? {}) };
  const src = o.html ?? files[s.page];
  const layout = files[LAYOUT_FILE];
  const stop = (why: string) => {
    toast.warn(`${o.label}を中止しました。${why}`);
    return null;
  };
  if (layout === undefined) return stop('配置専用の CSS（css/pageedit-layout.css）がありません');
  if (parseCss(layout).error) return stop('css/pageedit-layout.css にエラーがあります。コードを直すと続けられます');
  const doc = docOf(src);
  const area = doc.byPath.get(areaPath);
  const areaCls = gridAreaClass(area, files);
  const areaEl = elOf(areaPath);
  if (!area || !areaCls || !areaEl) return stop('自由に置けるセクションが見つかりません');
  const parsed = parseGridArea(area, areaCls, layout, src);
  if (parsed.problems.length) return stop(`このセクションの配置を CSS から読み取れません（${parsed.problems[0]}）。表示はファイルのままです`);
  // 同じ配置用のクラスを、ほかのページやこのエリアの外でも使っている（コードで HTML を写したなど）：書き換えると、操作していない所まで動く
  const shared = sharedUse([areaCls, ...parsed.page.els.map((e) => e.id), ...parsed.wrapNode.keys()], files, s.page, src, area);
  if (shared) return stop(`${shared}。操作していない所の配置が変わらないよう、書き換えません`);
  const taken = new Set([...takenPeClasses(files), ...takenPeClasses({ x: src })]);
  const newKey = () => newPeClass(taken);
  // 帯の記憶：同じ回で、配置の CSS が PageEdit の書いたあとのままなら使う。違えば、ファイルと同じ形になる分け方を探す
  const mk = memKey(areaCls);
  const mem = bandMem.get(mk);
  let bands: Map<string, string> | null | undefined = mem && mem.css === layout ? mem.bands : undefined;
  const page: GPage = { els: parsed.page.els.map((e) => ({ ...e })), minH: parsed.page.minH };
  const want = structureOf(parsed.wrapOf);
  // いまの HTML の並び（スマホの行は、この順で書いてある）
  const orderOfArea = (nodeOf: Map<string, HNode>, skip: Set<string>) => {
    const out: string[] = [];
    for (const c of area.children) {
      if (c.implied) continue;
      if (isWrapNode(c)) {
        for (const m of c.children) for (const [id, n] of nodeOf) if (n === m) out.push(id);
      } else for (const [id, n] of nodeOf) if (n === c) out.push(id);
    }
    return out.filter((id) => !skip.has(id));
  };
  const htmlNow = orderOfArea(parsed.nodeOf, new Set());
  let before: GOut | null = null;
  let prevUsed: GPrev = {};
  if (bands !== undefined) {
    prevUsed = { wrapOf: parsed.wrapOf, bands, htmlOrder: htmlNow };
    before = generateGrid(areaCls, page, prevUsed, newKey);
    if (structureOf(before.wrapOf) !== want) before = null;
  }
  if (!before) {
    bands = inferBands(areaCls, page, parsed.wrapOf, newKey);
    if (bands === undefined) {
      // 入れ物の形がファイルと合わない（コードで直したなど）：入れ物は今のまま、HTML の形を変えずに続ける
      prevUsed = { wrapOf: parsed.wrapOf, fixed: parsed.wrapOf, htmlOrder: htmlNow };
      before = generateGrid(areaCls, page, prevUsed, newKey);
      parsed.frozen.push('入れ物の形が、PageEdit の計算と合いません');
      bands = null;
    } else {
      prevUsed = { wrapOf: parsed.wrapOf, bands, htmlOrder: htmlNow };
      before = generateGrid(areaCls, page, prevUsed, newKey);
    }
  }
  // 前の版で書いたファイル（スマホの行を要素ごとの読む順で置いていた・スマホの写真の高さを決めていなかった）：そのときの書き方で読み直す。
  // 変えたあとは今の書き方で書くので、触ったセクションだけが今の書き方になる
  const allIds = page.els.map((e) => e.id);
  if (editedRule(layout, before.rules, allIds)) {
    for (const old of [{ oldPhoto: true }, { legacyPhone: true }, { legacyPhone: true, oldPhoto: true }]) {
      const g = generateGrid(areaCls, page, { ...prevUsed, ...old }, newKey);
      if (editedRule(layout, g.rules, allIds)) continue;
      before = g;
      break;
    }
  }
  // 表示の線と、設計の線
  const vm = viewMap(areaEl, before);
  const nodes = new Map<string, HNode>(parsed.nodeOf);
  const raw = new Map<string, string>();
  for (const [id, n] of parsed.nodeOf) raw.set(id, src.slice(n.start, n.end));
  const removed = new Set<string>(parsed.ghosts);
  const added: string[] = [];
  const rewrites: { id: string; f: (raw: string) => string }[] = [];
  const dropped = new Set<HNode>(); // 消す、配置のない手書きの要素
  const sheetName = mainSheet();
  const wants: { id: string; vy: number }[] = [];
  const ctx: GridCtx = {
    page, parsed, vm, areaEl, areaCls,
    byPath: (p) => {
      for (const [id, n] of nodes) if (n.path === p) return page.els.find((e) => e.id === id) ?? null;
      return null;
    },
    pathOf: (id) => nodes.get(id)?.path ?? null,
    add: (e, text) => {
      page.els.push(e);
      raw.set(e.id, text);
      added.push(e.id);
    },
    rewrite: (id, f) => void rewrites.push({ id, f }),
    remove: (id) => {
      page.els = page.els.filter((e) => e.id !== id);
      removed.add(id);
    },
    drop: (path) => {
      const n = parsed.unplaced.find((x) => x.path === path);
      if (n) dropped.add(n);
    },
    newClass: newKey,
    want: (id, vy) => {
      if (vy > 0.5) wants.push({ id, vy });
    },
    styleCss: sheetName && sheetName !== LAYOUT_FILE ? { file: sheetName, css: files[sheetName] ?? '' } : null,
    why: null,
  };
  // 配置のルールがない子（コードで書いた要素など）：配置に加えない。クラスも足さない。HTML の並びと親も変えない（エリアの HTML は今の並びのまま）
  if (parsed.unplaced.length) parsed.frozen.push('セクションの中に、配置の決まっていない、コードで書いたものがあります');
  // 手書きの CSS（style.css など）が、動かす要素の配置を上書きしていたら止める
  if (o.layout) {
    const els: HTMLElement[] = [];
    const writes = new Map<Element, string[]>();
    for (const path of o.paths ?? []) {
      const el = elOf(path);
      const id = [...nodes].find(([, n]) => n.path === path)?.[0];
      if (!el || !id) continue;
      els.push(el);
      const r = before.rules.find((x) => x.sel === `.${id}` && !x.media);
      writes.set(el, r ? r.decls.map(([q]) => q) : []);
    }
    const styleOf = (el: Element) => (el === areaEl ? area.attrs.style : [...nodes.values()].find((n) => n.path === el.getAttribute('data-pe'))?.attrs.style) ?? null;
    const why = editedRule(layout, before.rules, [...writes.keys()].map((el) => [...nodes].find(([, n]) => n.path === el.getAttribute('data-pe'))?.[0] ?? '').filter(Boolean)) ?? handConflict(areaEl, els, writes, styleOf);
    if (why) return stop(why);
  }
  mutate(ctx);
  if (ctx.why) return stop(ctx.why);
  for (const id of removed) page.els = page.els.filter((e) => e.id !== id);
  // 変えたあと。HTML の形を変えられないときは、入れ物を今のまま（並びも今のまま）にする
  const curWrap = new Map([...parsed.wrapOf].filter(([id]) => !removed.has(id)));
  let frozen = parsed.frozen.length > 0;
  const curOrder = orderOfArea(nodes, removed);
  // 並びを変えないとき（frozen）は、スマホの行も今の並び（足した要素は最後）
  const kept = [...curOrder, ...added.filter((id) => !curOrder.includes(id))];
  const genAfter = (fix: boolean) => generateGrid(areaCls, page, fix ? { wrapOf: curWrap, fixed: curWrap, htmlOrder: kept } : { wrapOf: curWrap, bands }, newKey);
  let after = genAfter(frozen);
  const build = (g: GOut, keepOrder: boolean): string => {
    // 並びを変えない：今の並び（足した要素は最後）。入れ物は今のまま
    if (keepOrder) {
      let html = src;
      const edits: { n: HNode; text: string | null }[] = [];
      for (const id of removed) {
        const n = nodes.get(id);
        if (n) edits.push({ n, text: null });
      }
      for (const n of dropped) edits.push({ n, text: null });
      for (const e of edits.sort((a, b) => b.n.start - a.n.start)) if (e.text === null) html = removeNode(html, e.n);
      for (const id of added) {
        const a2 = docOf(html).byPath.get(areaPath)!;
        const r = insertNode(html, a2, a2.children.filter((c) => !c.implied).length, raw.get(id)!);
        if (r) html = r.html;
      }
      return html;
    }
    const unit = indentUnit(src);
    const areaIndent = indentAt(src, area.start);
    const first = area.children.find((c) => !c.implied);
    const indent = first ? indentAt(src, first.start) : areaIndent + unit;
    if (area.closeStart === null) return src;
    return src.slice(0, area.tagEnd) + areaInnerHtml(g.order, raw, indent, unit, areaIndent) + src.slice(area.closeStart);
  };
  const sameShape = (g: GOut) => !removed.size && !added.length && structureOf(g.wrapOf) === structureOf(curWrap) && orderIds(g.order).join(',') === curOrder.join(',');
  let html = src;
  if (!frozen && !sameShape(after)) {
    const next = build(after, false);
    const risk = structureRisk(areaEl.ownerDocument, src, next, areaPath, new Set([...added, ...removed]));
    if (risk) {
      frozen = true;
      after = genAfter(true);
    } else html = next;
  }
  if (frozen && (removed.size || added.length || dropped.size)) html = build(after, true);
  else if (frozen) html = src;
  // 置いてある要素の HTML の書き換え（形を変えた図形の属性など。並びや入れ物は変えない）
  for (const w of rewrites) {
    const a3 = docOf(html).byPath.get(areaPath);
    const n = a3 ? findIn(a3, w.id) : null;
    if (n) html = html.slice(0, n.start) + w.f(html.slice(n.start, n.end)) + html.slice(n.end);
  }
  // 配置の CSS：変わったルールだけを書く
  const p = patchGridCss(layout, before.rules, after.rules);
  if (p.conflict !== undefined) {
    const sel = p.conflict.split('|')[1];
    return stop(p.why === 'edited' ? `配置の CSS の「${sel}」が手で直されています（PageEdit は書き換えません）` : p.why === 'hand' ? `配置の CSS に、手で書いた「${sel}」があります` : p.why === 'removed' ? `配置の CSS の「${sel}」が手で消されています` : p.why === 'comment' ? `配置の CSS の「${sel}」の値の途中に、手で書いたコメントがあります（コメントを残したまま書き換えられません）` : `配置の CSS に「${sel}」が 2 つあります`);
  }
  const out: Record<string, string> = { ...(o.extraFiles ?? {}) };
  if (html !== files[s.page]) out[s.page] = html;
  if (p.text !== layout) out[LAYOUT_FILE] = p.text;
  if (ctx.styleCss && ctx.styleCss.css !== (files[ctx.styleCss.file] ?? '')) out[ctx.styleCss.file] = ctx.styleCss.css;
  // 選ぶ要素（配置用のクラスで探し直す。入れ物や並びが変わると道筋が変わるため）
  const pick = o.select === 'keep' ? s.selected.map((path) => [...nodes].find(([, n]) => n.path === path)?.[0]).filter((x): x is string => !!x) : o.select ?? [];
  const d2 = docOf(html);
  const a2 = d2.byPath.get(areaPath);
  const select = a2 ? pick.map((id) => findIn(a2, id)?.path).filter((x): x is string => !!x) : [];
  bandMem.set(mk, { css: p.text, bands: after.bandOf });
  const ms = performance.now() - t0;
  lastGridOp = { label: o.label, ms, rules: gridDiff(before.rules, after.rules).rules, html: html !== src, structure: structureOf(after.wrapOf) !== structureOf(parsed.wrapOf) };
  if (o.apply !== false) {
    if (Object.keys(out).length) s.applyFiles(out, { origin: 'canvas', key: o.key, select, label: o.label });
    else if (select.length) s.select(select);
    // 列の入れ物が変わると、ほかの列の文字の伸びの分だけ、置いた位置とずれることがある。描き直したあとに 1 回だけ確かめる
    const keep = wants.filter((x) => !removed.has(x.id));
    if (o.key && o.settle !== false && keep.length && Object.keys(out).length) useFree.getState().set({ settle: { area: areaPath, key: o.key, label: o.label, items: keep } });
  }
  return { files: out, select, out: after, ms };
}
export let lastGridOp: { label: string; ms: number; rules: number; html: boolean; structure: boolean } | null = null;

// 配置用のクラスを、ほかのページ・このエリアの外でも使っているか（使っていれば、その説明）
function sharedUse(ids: string[], files: Record<string, string>, page: string, src: string, area: HNode): string | null {
  if (!ids.length) return null;
  const re = new RegExp(`(?<![\\w-])(${ids.join('|')})(?![\\w-])`);
  for (const [f, text] of Object.entries(files)) {
    if (f === page || !isHtml(f)) continue;
    const m = re.exec(text);
    if (m) return `ほかのページ（${f}）も、同じ配置用のクラス「.${m[1]}」を使っています`;
  }
  const m = re.exec(src.slice(0, area.start) + src.slice(area.end));
  if (m) return `このページの、このセクションの外でも、同じ配置用のクラス「.${m[1]}」を使っています`;
  return null;
}

function findIn(area: HNode, cls: string): HNode | null {
  for (const c of area.children) {
    if (classList(c).includes(cls)) return c;
    if (isWrapNode(c)) for (const m of c.children) if (classList(m).includes(cls)) return m;
  }
  return null;
}

// --- 操作 ---

const clampX = (x: number, w: number) => Math.max(0, Math.min(REF_W - Math.min(w, REF_W), x));
const MEDIA = new Set<GKind>(['image', 'rect']);

// 動かした要素が、新しく画像・四角形に重なったら、文字を上にする（画像の上に文字を置く）
function liftOverMedia(page: GPage, moved: GEl[], before: Map<string, GEl>) {
  for (const e of moved) {
    if (!TEXT_KINDS.has(e.kind)) continue;
    for (const o of page.els) {
      if (o === e || !MEDIA.has(o.kind) || !overlapBox(o, e)) continue;
      const was = before.get(e.id);
      if (was && overlapBox(o, was)) continue;
      if (e.z <= o.z) e.z = Math.max(...page.els.map((q) => q.z)) + 1;
    }
  }
}

export function gridMove(areaPath: string, moves: { path: string; box: Box }[], key: string, label = '移動') {
  return gridCommit(areaPath, (c) => {
    const snap = new Map(c.page.els.map((e) => [e.id, { ...e }]));
    const moved: GEl[] = [];
    for (const m of moves) {
      const e = c.byPath(m.path);
      if (!e) {
        if (c.parsed.unplaced.some((n) => n.path === m.path)) c.why = '配置の決まっていない、コードで書いたものは、動かせません（HTML とクラスはそのままです）';
        continue;
      }
      const el = elOf(m.path);
      const mg = marginOf(el);
      const vx = m.box.x - mg.l;
      const vy = m.box.y - mg.t;
      e.x = r1(clampX(c.vm.x(vx), e.w));
      e.y = r1(Math.max(0, c.vm.y(vy, m.box.x + m.box.w / 2)));
      c.want(e.id, m.box.y);
      moved.push(e);
    }
    liftOverMedia(c.page, moved, snap);
  }, { key, label, select: 'keep', layout: true, paths: moves.map((m) => m.path) });
}

// 描き直したあとの確かめ：置いた上端と表示の上端の差だけ、置いた位置を直す（同じ key で、1 回の「元に戻す」にまとめる。直しは 1 回だけ）
export function gridSettle(areaPath: string, items: { id: string; dy: number }[], key: string, label: string) {
  return gridCommit(areaPath, (c) => {
    for (const it of items) {
      const e = c.page.els.find((x) => x.id === it.id);
      if (e) e.y = r1(Math.max(0, e.y + it.dy));
    }
  }, { key, label, select: 'keep', settle: false });
}

export function gridResize(areaPath: string, path: string, box: Box, how: { kind: string; edge: boolean; vertical: boolean; from?: Box }, key: string) {
  return gridCommit(areaPath, (c) => {
    const e = c.byPath(path);
    if (!e) {
      if (c.parsed.unplaced.some((n) => n.path === path)) c.why = '配置の決まっていない、コードで書いたものは、大きさを変えられません（HTML とクラスはそのままです）';
      return;
    }
    const el = elOf(path);
    const cur = how.from ?? (el ? boxIn(el, innerOf(c.areaEl)) : box);
    const x = c.vm.x(box.x);
    const w = Math.max(e.kind === 'rect' ? 1 : 8, c.vm.x(box.x + box.w) - x);
    const oldW = e.w;
    e.x = r1(clampX(x, w));
    e.w = r1(Math.min(REF_W, w));
    // 高さは画面の見た目ではなく、置いたときの高さを基準に変える（背景に広がった画像で二重に足さない）
    if (e.kind === 'image') {
      e.h = r1(Math.max(8, how.edge ? e.h + (box.h - cur.h) : e.h * (e.w / Math.max(1, oldW))));
      e.y = r1(Math.max(0, c.vm.y(box.y, box.x + box.w / 2)));
    } else if (e.kind === 'rect') {
      e.h = r1(Math.max(1, e.keep && !e.hug ? e.w * (box.h / Math.max(1, box.w)) : e.h + (box.h - cur.h)));
      e.y = r1(Math.max(0, c.vm.y(box.y, box.x + box.w / 2)));
    } else if (how.vertical) {
      // 文字：縦に変えたら、その高さを置いたときの高さにする（文字より低くはならない）
      e.h = r1(Math.max(8, box.h));
      e.y = r1(Math.max(0, c.vm.y(box.y, box.x + box.w / 2)));
    }
    if (e.kind === 'image' || e.kind === 'rect' || how.vertical) c.want(e.id, box.y);
  }, { key, label: '大きさの変更', select: 'keep', layout: true, paths: [path] });
}

// 図形を、ほかの形に変える。位置と大きさ・色はそのまま（線との入れ替えは、太さが違うので、その形の大きさにする）
export function gridReshape(areaPath: string, path: string, id: string) {
  const to = shapeById(id);
  return gridCommit(areaPath, (c) => {
    const e = c.byPath(path);
    const from = shapeOf([...c.parsed.nodeOf.values()].find((n) => n.path === path));
    if (!e || e.kind !== 'rect' || !from) return void (c.why = 'この図形は、形を変えられません');
    if (!c.styleCss) return void (c.why = '見た目を書く CSS が見つかりません');
    if (from.line || to.line) {
      e.w = to.w;
      e.h = to.h;
      e.x = r1(clampX(e.x, e.w));
    }
    delete e.keep;
    delete e.hug;
    Object.assign(e, shapeTraits(to));
    c.styleCss.css = upsertRule(c.styleCss.css, `.${e.id}`, null, shapeCss(to));
    c.rewrite(e.id, (raw) => {
      const n = docOf(`<body>${raw}</body>`).body!.children[0];
      return setAttr(`<body>${raw}</body>`, n, 'data-shape', to.id === 'rect' ? null : to.id).slice(6, -7);
    });
  }, { key: `shape:${path}:${Date.now()}`, label: '形の変更', select: 'keep', layout: true, paths: [path] });
}

// 文字の行の数（表示の行の上端を数える。<br> や <strong> の中も含む）
export function lineCount(el: Element): number {
  const r = el.ownerDocument.createRange();
  r.selectNodeContents(el);
  const tops = [...r.getClientRects()].filter((b) => b.width > 0.5 && b.height > 0.5).map((b) => b.top).sort((a, b) => a - b);
  let n = tops.length ? 1 : 0;
  for (let i = 1; i < tops.length; i++) if (tops[i] - tops[i - 1] > 4) n++;
  return Math.max(1, n);
}

// 文字の書き換えで、1 行だったボタンが折り返したとき：1 行で入る幅に広げる（UX-03）
// - ドラッグで幅を変えたときと同じく、配置の幅の数字だけを変える（新しい CSS の書き方は足さない）
// - 右へ広げる。右に入りきらない・ほかのものに新しく重なるときは左へも広げる。それでも新しく重なるときは広げない（セクションの左右の端は超えない）
// - 縮めない。改行を入れて 2 行にしたとき・セクションの幅に入りきらないときは広げない（今までどおり折り返す）
// - PC の幅のときだけ（スマホ・タブレットの幅の配置は自動）
// - key は文字の書き換えと同じにする（1 回の「元に戻す」で一緒に戻る）
export function gridFitButton(areaPath: string, path: string, key: string): boolean {
  const el = elOf(path);
  if (!el || device() !== 'pc' || lineCount(el) < 2) return false;
  // 1 行のときの幅を測る（表示に仮に入れて測る。すぐに外す）
  const tmp = el.cloneNode(true) as HTMLElement;
  tmp.removeAttribute('data-pe');
  for (const [k, v] of [['position', 'absolute'], ['left', '0'], ['top', '0'], ['visibility', 'hidden'], ['width', 'max-content'], ['max-width', 'none'], ['translate', 'none']]) tmp.style.setProperty(k, v, 'important');
  el.parentElement!.appendChild(tmp);
  const need = Math.ceil(tmp.getBoundingClientRect().width) + 2;
  const one = lineCount(tmp) === 1;
  tmp.remove();
  if (!one) return false;
  let done = false;
  gridCommit(areaPath, (c) => {
    const e = c.byPath(path);
    if (!e || e.kind !== 'button') return;
    const cur = boxIn(el, innerOf(c.areaEl));
    const x = c.vm.x(cur.x);
    const next = widenButton(e, c.vm.x(cur.x + need) - x, c.page.els);
    if (!next) return;
    // 変えるのは位置と幅だけ（文字の確定と同じ「元に戻す」の 1 回にまとまる）
    e.x = next.x;
    e.w = next.w;
    done = true;
  }, { key, label: '大きさの変更', select: 'keep', layout: true, paths: [path] });
  return done;
}

export function gridZ(areaPath: string, selPaths: string[], action: ZAction) {
  return gridCommit(areaPath, (c) => {
    const ids = [...c.page.els].sort((a, b) => a.z - b.z).map((e) => e.id);
    const sel = new Set(selPaths.map((p) => c.byPath(p)?.id).filter((x): x is string => !!x));
    reorderZ(ids, sel, action).forEach((id, i) => {
      const e = c.page.els.find((x) => x.id === id);
      if (e) e.z = i + 1;
    });
  }, { key: `z:${Date.now()}`, label: '重なりの順の変更', select: 'keep' });
}
export const pathToId = (c: GridCtx, path: string) => c.byPath(path)?.id ?? null;

export function gridDelete(areaPath: string, paths: string[], apply = true, html?: string, extraFiles?: Record<string, string>) {
  return gridCommit(areaPath, (c) => {
    for (const p of paths) {
      const e = c.byPath(p);
      if (e) c.remove(e.id);
      else c.drop(p);
    }
  }, { label: '削除', select: [], apply, html, extraFiles });
}

export function gridAreaHeight(areaPath: string, h: number | 'fit', key: string) {
  return gridCommit(areaPath, (c) => {
    if (h === 'fit') c.page.minH = 0;
    else c.page.minH = r1(Math.max(40, c.vm.y(h)));
  }, { key, label: 'セクションの高さの変更', select: 'keep' });
}

// 文字の要素の、置いたときの大きさ（表示に仮に入れて測る。すぐに外す）
// look：置いたあとに当たる見た目（ボタンの内側の余白など）。測るときにも当てないと、ボタンが細くなる
function measureText(areaEl: HTMLElement, raw: string, w: number | null, look?: [string, string][]): { w: number; h: number } {
  const d = areaEl.ownerDocument;
  const tmp = d.createElement('div');
  tmp.innerHTML = raw;
  const el = tmp.firstElementChild as HTMLElement | null;
  if (!el) return { w: w ?? 200, h: 40 };
  Object.assign(el.style, { position: 'absolute', left: '0', top: '0', margin: '0', visibility: 'hidden', width: w ? `${w}px` : 'max-content', maxWidth: `${areaEl.clientWidth}px` });
  for (const [k, v] of look ?? []) el.style.setProperty(k, v);
  areaEl.appendChild(el);
  const r = el.getBoundingClientRect();
  el.remove();
  return { w: r.width, h: r.height };
}

export function gridInsert(areaPath: string, kind: 'text' | 'heading' | 'button' | 'shape', box: Box, raw: (cls: string) => string, look: [string, string][] | undefined, key: string, extraFiles?: Record<string, string>, shape?: Shape): string | null {
  let made: string | null = null;
  const r = gridCommit(areaPath, (c) => {
    const id = c.newClass();
    const text = raw(id);
    const vx = box.x;
    const x = c.vm.x(vx);
    const y = c.vm.y(box.y, box.x);
    const gk: GKind = kind === 'shape' ? 'rect' : kind;
    let w: number;
    let h: number;
    if (kind === 'shape') {
      // ドラッグで大きさを決めたとき。線は、太さを変えずに長さだけを決める
      const drawn = Math.max(box.w, box.h) > 8;
      w = drawn && box.w > 8 && shape?.line !== 'y' ? c.vm.scaleX(vx, box.w) : shape?.w ?? 240;
      h = drawn && box.h > 8 && shape?.line !== 'x' ? box.h : shape?.h ?? 160;
    } else {
      const defW = kind === 'heading' ? 480 : kind === 'text' ? 420 : 0;
      const vw = box.w > 8 ? box.w : null;
      if (kind === 'button' && !vw) {
        const m = measureText(c.areaEl, text, null, look);
        w = Math.ceil(m.w) + 2;
        h = m.h;
      } else {
        // 図形の上をクリックして置いた文字は、図形の右端までの幅にする（枠が図形より広いと、狭い画面で文字がはみ出す）
        const host = c.page.els.filter((e) => e.kind === 'rect' && e.h > 30 && x >= e.x && x <= e.x + e.w && y >= e.y && y <= e.y + e.h).sort((p, q) => q.z - p.z)[0];
        const room = host ? Math.max(80, host.x + host.w - x - 12) : defW;
        w = vw ? c.vm.scaleX(vx, vw) : Math.min(defW, REF_W - x, room);
        const m = measureText(c.areaEl, text, w, look);
        h = Math.max(m.h, box.h > 30 ? box.h : 0);
      }
    }
    if (look?.length && c.styleCss) c.styleCss.css = upsertRule(c.styleCss.css, `.${id}`, null, look);
    c.add({ id, kind: gk, ...shapeTraits(shape), x: r1(clampX(x, w)), y: r1(Math.max(0, y)), w: r1(Math.min(REF_W, w)), h: r1(h), z: Math.max(0, ...c.page.els.map((e) => e.z)) + 1 }, text);
    c.want(id, box.y);
    made = id;
  }, { key, label: '部品の追加', select: [], extraFiles });
  if (!r || !made) return null;
  const path = docOf(r.files[st().page] ?? st().project!.files[st().page]).byPath.get(areaPath);
  const n = path ? findIn(path, made) : null;
  if (n) st().select([n.path]);
  return n?.path ?? null;
}

export function gridInsertImage(areaPath: string, box: Box, raw: (cls: string) => string, ratio: number, key: string): string | null {
  let made: string | null = null;
  const r = gridCommit(areaPath, (c) => {
    const id = c.newClass();
    const vw = box.w > 8 ? box.w : Math.min(c.areaEl.clientWidth * 0.4, 480);
    const vx = Math.min(box.x, Math.max(0, c.areaEl.clientWidth - vw));
    const x = c.vm.x(vx);
    const w = c.vm.scaleX(vx, vw);
    const h = box.h > 8 && box.w > 8 ? box.h * (w / vw) : w * ratio;
    c.add({ id, kind: 'image', x: r1(clampX(x, w)), y: r1(Math.max(0, c.vm.y(box.y, vx))), w: r1(w), h: r1(h), z: Math.max(0, ...c.page.els.map((e) => e.z)) + 1 }, raw(id));
    c.want(id, box.y);
    made = id;
  }, { key, label: '画像の追加', select: [] });
  if (!r || !made) return null;
  const a = docOf(r.files[st().page] ?? st().project!.files[st().page]).byPath.get(areaPath);
  const n = a ? findIn(a, made) : null;
  if (n) st().select([n.path]);
  return n?.path ?? null;
}

// 貼り付け・複製：items の HTML（新しい配置用のクラスが付いたもの）を、box の位置（表示の位置）に足す
export function gridPaste(areaPath: string, items: { html: string; cls: string; box: Box; tag: string; empty: boolean; shape?: string }[], extraFiles: Record<string, string>, key: string) {
  return gridCommit(areaPath, (c) => {
    let z = Math.max(0, ...c.page.els.map((e) => e.z));
    for (const it of items) {
      const x = c.vm.x(it.box.x);
      const w = c.vm.scaleX(it.box.x, it.box.w);
      const kind: GKind = it.tag === 'img' || it.tag === 'picture' || it.tag === 'video' ? 'image' : /^h[1-6]$/.test(it.tag) ? 'heading' : it.tag === 'a' || it.tag === 'button' ? 'button' : it.tag === 'div' && it.empty ? 'rect' : 'text';
      c.add({ id: it.cls, kind, ...(kind === 'rect' ? traitsOf(it.shape) : {}), x: r1(clampX(x, w)), y: r1(Math.max(0, c.vm.y(it.box.y, it.box.x))), w: r1(Math.min(REF_W, w)), h: r1(Math.max(1, it.box.h * (kind === 'image' ? w / Math.max(1, it.box.w) : 1))), z: ++z }, it.html);
      c.want(it.cls, it.box.y);
    }
  }, { key, label: '貼り付け', select: items.map((i) => i.cls), extraFiles });
}

// --- 新しいエリア ---

// 新しい自由配置のセクション（案D-3）の HTML と、配置の CSS
export function newGridSection(layout: string, cls: string, minH: number): { css: string } | null {
  const rules: GRule[] = emptyAreaRules(cls, minH);
  const p = patchGridCss(layout, rules.filter((r) => r.sel === '.pe-free' || r.sel.startsWith('.pe-free :where')), rules);
  return p.conflict !== undefined ? null : { css: p.text };
}

// 新しいページの中身：大見出しを 1 つ置いた、自由に置けるセクション（白紙から作るときの最初のページと同じ組み立て）
export function newGridPage(layout: string, files: Record<string, string>, titleHtml: string): { main: string; css: string } | null {
  const taken = takenPeClasses(files);
  const area = newPeClass(taken);
  const title = newPeClass(taken);
  const g = generateGrid(area, { minH: BLANK_H, els: [{ id: title, kind: 'heading', x: 164, y: 120, w: 620, h: 55, z: 1 }] }, null, () => newPeClass(taken));
  const p = patchGridCss(layout, g.rules.filter((r) => r.sel === '.pe-free' || r.sel.startsWith('.pe-free :where')), g.rules);
  if (p.conflict !== undefined) return null;
  const inner = areaInnerHtml(g.order, new Map([[title, `<h1 class="${title}">${titleHtml}</h1>`]]), '      ', '  ', '    ');
  return { main: `  <main>\n    <section class="${FREE_CLASS} ${area}">${inner}</section>\n  </main>`, css: p.text };
}

// 吸着の線に足す、中央の列の端（案D-3 のエリア。表示の座標）
export function contentEdges(areaEl: Element): number[] {
  if (!isGridAreaEl(areaEl)) return [];
  const w = areaEl.clientWidth;
  const cw = Math.min(1080, w - 48);
  return [(w - cw) / 2, (w + cw) / 2];
}
