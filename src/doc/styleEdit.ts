// Style Trace からの書き換え。既にある定義をなるべく書き換え（ST-05）、
// 「この要素だけ」を選んだときは個別のクラスを付けて、共通の定義はそのまま残す（ST-07）。
import { appendRule, insertDecl, parseCss, removeDecl, setDeclValue, splitSelectors, toggleDecl, type CssDecl, type CssRule, type StyleState } from './css';
import { LAYOUT_FILE } from './freeGrid';
import { appendToHead, classList, parseHtml, setAttr, type HNode } from './html';
import { parseInlineStyle, type MatchedRule, type Trace, type TraceDecl } from './trace';
import { isCss, isHtml, relativePath } from './types';

export type Scope = 'shared' | 'single';

export interface StyleContext {
  files: Record<string, string>;
  page: string;
  node: HNode;
  trace: Trace;
  sheets: string[]; // ページが読み込む CSS
  state: StyleState;
  media: string | null; // 編集する画面幅の条件（PC は null）
}

export interface StyleResult {
  files: Record<string, string>; // 変えたファイルだけ
  at?: { file: string; offset: number }; // 書き換えた場所（コードで示す）
  message?: string;
}

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const stateSuffix = (s: StyleState) => (s === 'default' ? '' : `:${s}`);

// プロジェクト全体で、クラスがいくつの要素に使われているか
export function classUsage(files: Record<string, string>): Map<string, number> {
  const m = new Map<string, number>();
  for (const [f, src] of Object.entries(files)) {
    if (!isHtml(f)) continue;
    for (const n of parseHtml(src).all) for (const c of classList(n)) m.set(c, (m.get(c) ?? 0) + 1);
  }
  return m;
}

// 今の画面幅・状態で書き換えられるルール（強い順）。
// 自由配置の配置専用の CSS（pageedit-layout.css）には書かない：配置以外の値が入ると「手で直したルール」とみなされ、動かせなくなる
function candidates(ctx: StyleContext): MatchedRule[] {
  return ctx.trace.rules.filter((r) => r.active && r.file !== LAYOUT_FILE && norm(r.rule.media) === norm(ctx.media) && r.stateful === (ctx.state !== 'default'));
}

// その要素だけに当たる、個別のクラス（なければ null）
export function singleClass(node: HNode, usage: Map<string, number>): string | null {
  const cls = classList(node);
  return cls.find((c, i) => i > 0 && usage.get(c) === 1) ?? (cls[0] && usage.get(cls[0]) === 1 ? cls[0] : null);
}

// 「自動」のときの範囲。ほかの要素（後から足す要素も含む）に影響しない方を選ぶ。
// - 画像は、切り抜き・角丸・透明度などを1枚ずつ変えることが多いので、いつも「この要素だけ」（IM-14）
// - img・p のようなタグだけのルールは、後から足す同じタグの要素すべてに効くので「この要素だけ」
// - クラスのルールで、当てはまる要素が1つだけなら「共通」（そのルールを書き換える）
export function autoScope(info: { selector: string; base: string; count: number } | null, tag: string): Scope {
  if (!info || !info.selector) return 'single';
  if (tag === 'img') return 'single';
  if (!/[.#]/.test(info.base || info.selector)) return 'single';
  return info.count <= 1 ? 'shared' : 'single';
}

// 「この要素だけ」を書くクラス。画像は、たまたま1枚にしか使われていないクラス（.photo）には書かず、
// 専用のクラス（.photo-2）を付ける（後から同じクラスの画像を足したときに、調整が移らないように）
export function ownClass(node: HNode, usage: Map<string, number>): string | null {
  const one = singleClass(node, usage);
  // 付けたクラス（img-2 のように、名前の後ろに番号）と、自由配置の要素に PageEdit が付けた名前（pe-xxxxx。要素ごとに別）は、
  // 1つ目のクラスでも専用のクラスとみなす（別のクラスを足すと、自由配置で動かせなくなる）
  if (node.tag === 'img' && one && one === classList(node)[0] && !/-\d+$/.test(one) && !/^pe-[a-z0-9]{5}$/.test(one)) return null;
  return one;
}

// 共通のルールが、いくつの要素に当たるか（「共通（.title 3件）」の表示用）
export function sharedTarget(ctx: StyleContext, prop: string | null): { rule: MatchedRule | null; selector: string } {
  // この要素だけのクラス（.title-2）のルールは「共通」に含めない
  const single = classList(ctx.node).length > 1 ? singleClass(ctx.node, classUsage(ctx.files)) : null;
  const list = candidates(ctx).filter((r) => !single || !new RegExp(`\\.${single}(?![\\w-])`).test(r.base));
  const win = prop ? ctx.trace.props.get(prop)?.find((d) => d.status === 'applied' && d.rule) : null;
  const byWinner = win ? list.find((r) => r.rule === win.rule) : null;
  const byClass = list.find((r) => /\./.test(r.base) && !/#/.test(r.base));
  const rule = byWinner ?? byClass ?? list[0] ?? null;
  if (rule) return { rule, selector: rule.selector };
  const cls = classList(ctx.node)[0];
  return { rule: null, selector: cls ? `.${cls}${stateSuffix(ctx.state)}` : '' };
}

function writeSheet(ctx: StyleContext): string {
  const best = ctx.trace.rules.find((r) => r.file !== LAYOUT_FILE)?.file;
  return best ?? ctx.sheets.filter((f) => f !== LAYOUT_FILE).at(-1) ?? 'css/style.css';
}

function ensureSheet(ctx: StyleContext, out: Record<string, string>, file: string) {
  if (file in ctx.files || file in out) return;
  out[file] = '';
  const page = out[ctx.page] ?? ctx.files[ctx.page];
  out[ctx.page] = appendToHead(page, parseHtml(page), `<link rel="stylesheet" href="${relativePath(ctx.page, file)}">`);
}

function upsert(css: string, ruleOpen: number, prop: string, value: string): { css: string; offset: number } {
  const sheet = parseCss(css);
  const rule = sheet.rules.find((r) => r.open === ruleOpen);
  if (!rule) return { css, offset: 0 };
  const d = [...rule.decls].reverse().find((x) => x.prop === prop && !x.disabled) ?? [...rule.decls].reverse().find((x) => x.prop === prop);
  if (d) return { css: setDeclValue(css, d, value), offset: d.start };
  const next = insertDecl(css, rule, prop, value);
  const added = parseCss(next).rules.find((r) => r.selStart === rule.selStart)?.decls.find((x) => x.prop === prop);
  return { css: next, offset: added?.start ?? rule.open };
}

// 値を変える
export function setStyle(ctx: StyleContext, prop: string, value: string, scope: Scope): StyleResult {
  const out: Record<string, string> = {};
  // style 属性で決まっている値は、style 属性を書き換えないと変わらない
  const win = ctx.trace.props.get(prop)?.find((d) => d.status === 'applied');
  if (win && win.file === null && ctx.state === 'default' && !ctx.media) {
    out[ctx.page] = setInline(ctx.files[ctx.page], ctx.node, prop, value);
    return { files: out, at: { file: ctx.page, offset: ctx.node.start }, message: 'style 属性の値を書き換えました' };
  }

  if (scope === 'shared') {
    const t = sharedTarget(ctx, prop);
    if (t.rule) {
      const r = upsert(ctx.files[t.rule.file], t.rule.rule.open, prop, value);
      out[t.rule.file] = r.css;
      return { files: out, at: { file: t.rule.file, offset: r.offset } };
    }
    if (t.selector) return addRule(ctx, out, t.selector, prop, value);
    // クラスがない要素は、個別のクラスを付けて書く
  }

  const usage = classUsage(ctx.files);
  let cls = ownClass(ctx.node, usage);
  let page = ctx.files[ctx.page];
  const first = classList(ctx.node)[0];
  if (!cls) {
    const base = first ?? ctx.node.tag;
    let n = 2;
    while (usage.has(`${base}-${n}`)) n++;
    cls = `${base}-${n}`;
    page = setAttr(page, ctx.node, 'class', [...classList(ctx.node), cls].join(' '));
    out[ctx.page] = page;
  }
  const selector = `${first && first !== cls ? `.${first}` : ''}.${cls}${stateSuffix(ctx.state)}`;
  const existing = candidates(ctx).find((r) => splitSelectors(r.rule.selector).some((s) => s.replace(/\s+/g, '') === selector));
  if (existing) {
    const r = upsert(ctx.files[existing.file], existing.rule.open, prop, value);
    out[existing.file] = r.css;
    return { files: out, at: { file: existing.file, offset: r.offset } };
  }
  return addRule(ctx, out, selector, prop, value);
}

// いくつかの値をまとめて変える（画像の切り抜きの「比率・はめ込み方・位置」など。元に戻すときは1回の操作）
export function setStyles(ctx: StyleContext, entries: [string, string][], scope: Scope): StyleResult {
  let c = ctx;
  const out: Record<string, string> = {};
  let at: StyleResult['at'];
  for (const [prop, value] of entries) {
    const r = setStyle(c, prop, value, scope);
    Object.assign(out, r.files);
    at = at ?? r.at;
    c = advance(c, r.files);
  }
  return { files: out, at };
}

// この要素のために書いた値か（style 属性・この要素だけのクラスのルール）
export function ownByClass(ctx: StyleContext): (d: TraceDecl) => boolean {
  const one = ownClass(ctx.node, classUsage(ctx.files));
  const re = one ? new RegExp(`\\.${one}(?![\\w-])`) : null;
  return (d) => d.file === null || (!!re && !!d.rule && re.test(d.rule.selector));
}

// 画像を元の縦横比に戻す（今の画面幅・状態の範囲で）。
// この要素のために書いた比率・はめ込み方・位置・高さは消し、それでも共通の定義（.photo など）で
// 比率や高さが決まってしまうときは、この要素だけ auto で打ち消す。ほかの画像は変えない（IM-14）
export function originalRatio(ctx: StyleContext, isOwn: (d: TraceDecl) => boolean): StyleResult {
  const stateful = ctx.state !== 'default';
  const here = (d: TraceDecl) => norm(d.media) === norm(ctx.media) && d.stateful === stateful;
  const live = (p: string) => (ctx.trace.props.get(p) ?? []).filter((d) => d.status === 'applied' || d.status === 'overridden');
  const SIZE = ['aspect-ratio', 'height'];
  const removed = new Set<TraceDecl>();
  for (const p of [...SIZE, 'object-fit', 'object-position']) for (const d of live(p)) if (here(d) && isOwn(d)) removed.add(d);

  // 消す（同じファイルの中では後ろから。前の宣言の位置がずれないように）
  let files = { ...ctx.files };
  const changed: Record<string, string> = {};
  const list = [...removed].sort((a, b) => b.decl.start - a.decl.start);
  for (const d of list) {
    if (d.file === null) {
      const n = parseHtml(files[ctx.page]).byPath.get(ctx.node.path);
      if (!n) continue;
      files[ctx.page] = changed[ctx.page] = setInline(files[ctx.page], n, d.prop, null);
    } else {
      files = { ...files, ...removeStyle(files, d.file, d.decl) };
      changed[d.file] = files[d.file];
    }
  }

  // 残る定義で比率・高さが決まるなら、この要素だけ auto にする
  const entries: [string, string][] = [];
  for (const p of SIZE) {
    const w = live(p).find((d) => !removed.has(d));
    if (w && !/^auto$/i.test(w.value.trim())) entries.push([p, 'auto']);
  }
  if (!entries.length) return { files: changed, at: list[0]?.file ? { file: list[0].file, offset: list[0].rule?.open ?? 0 } : undefined };

  const base = advance(ctx, changed);
  const props = new Map([...base.trace.props].map(([k, l]) => [k, l.filter((d) => !list.some((x) => x.decl === d.decl && x.file === d.file))]));
  const r = setStyles({ ...base, trace: { ...base.trace, props } }, entries, 'single');
  return { files: { ...changed, ...r.files }, at: r.at };
}

// 書き換えたあとのファイルに合わせて、要素と定義の位置を読み直す（続けて書くため）
function advance(ctx: StyleContext, changed: Record<string, string>): StyleContext {
  const files = { ...ctx.files, ...changed };
  const node = changed[ctx.page] !== undefined ? parseHtml(files[ctx.page]).byPath.get(ctx.node.path) ?? ctx.node : ctx.node;
  // 同じ条件・同じセレクターの何番目か、で古いルールと新しいルールを対応づける
  const keyed = (rules: CssRule[]) => {
    const count = new Map<string, number>();
    return rules.map((r) => {
      const k = `${r.media ?? ''}|${r.selector}`;
      const n = count.get(k) ?? 0;
      count.set(k, n + 1);
      return `${k}|${n}`;
    });
  };
  const map = new Map<string, Map<number, CssRule>>(); // ファイル → 古い { の位置 → 新しいルール
  for (const f of Object.keys(changed)) {
    if (!isCss(f) || ctx.files[f] === undefined) continue;
    const before = parseCss(ctx.files[f]).rules;
    const after = parseCss(files[f]).rules;
    const keysAfter = new Map(keyed(after).map((k, i) => [k, after[i]]));
    const m = new Map<number, CssRule>();
    keyed(before).forEach((k, i) => {
      const r = keysAfter.get(k);
      if (r) m.set(before[i].open, r);
    });
    map.set(f, m);
  }
  const swap = (file: string | null, rule: CssRule | null) => (file && rule ? map.get(file)?.get(rule.open) ?? rule : rule);
  const rules = ctx.trace.rules.map((r) => ({ ...r, rule: swap(r.file, r.rule)! }));
  const props = new Map([...ctx.trace.props].map(([k, list]) => [k, list.map((d) => ({ ...d, rule: swap(d.file, d.rule) }))]));
  return { ...ctx, files, node, trace: { ...ctx.trace, rules, props } };
}

function addRule(ctx: StyleContext, out: Record<string, string>, selector: string, prop: string, value: string): StyleResult {
  const file = writeSheet(ctx);
  ensureSheet(ctx, out, file);
  const css = out[file] ?? ctx.files[file] ?? '';
  const sheet = parseCss(css);
  // 同じセレクター・同じ条件のルールが既にあれば、そこに書く
  const same = [...sheet.rules].reverse().find((r) => r.selector.replace(/\s+/g, '') === selector.replace(/\s+/g, '') && norm(r.media) === norm(ctx.media));
  if (same) {
    const r = upsert(css, same.open, prop, value);
    out[file] = r.css;
    return { files: out, at: { file, offset: r.offset } };
  }
  const r = appendRule(css, selector, [[prop, value]], ctx.media);
  out[file] = r.css;
  return { files: out, at: { file, offset: r.open }, message: `${file} に ${selector} を追加しました` };
}

// 宣言を消す（個別の設定のリセット ST-09）
export function removeStyle(files: Record<string, string>, file: string, decl: CssDecl): Record<string, string> {
  return { [file]: removeDecl(files[file], decl) };
}

export function toggleStyle(files: Record<string, string>, file: string, decl: CssDecl): Record<string, string> {
  return { [file]: toggleDecl(files[file], decl) };
}

// style 属性の中の1つの値を変える（value が null なら消す）
export function setInline(src: string, node: HNode, prop: string, value: string | null): string {
  const style = node.attrs.style ?? '';
  const decls = parseInlineStyle(style);
  const d = decls.find((x) => x.prop === prop);
  let next: string;
  if (d) {
    if (value === null) next = (style.slice(0, d.start) + style.slice(d.end)).replace(/^\s*;?\s*/, '').trim();
    else next = style.slice(0, d.valueStart) + value + style.slice(d.valueEnd);
  } else {
    if (value === null) return src;
    const t = style.trim();
    next = `${t}${t && !t.endsWith(';') ? ';' : ''}${t ? ' ' : ''}${prop}: ${value};`;
  }
  return setAttr(src, node, 'style', next.trim() ? next : null);
}
