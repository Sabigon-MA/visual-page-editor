// Style Trace：選んだ要素に効いているスタイルと、その値を決めている定義（ファイル・行・セレクター）を調べる。
// 表示中のページ（iframe の中の DOM）でセレクターが要素に当てはまるかを確かめ、詳細度と順番で勝ち負けを決める。
import { cmpSpec, parseCss, selectorForState, splitSelectors, specificity, type CssDecl, type CssRule, type CssSheet, type Specificity, type StyleState } from './css';

export interface SheetSource {
  file: string; // css/style.css（<style> に直接書いたものは index.html など）
  sheet: CssSheet;
}

export interface TraceDecl {
  prop: string;
  value: string;
  important: boolean;
  file: string | null; // null = 要素の style 属性
  rule: CssRule | null;
  decl: CssDecl;
  selector: string; // 当てはまったセレクター（a, b の並びのうちの1つ）
  spec: Specificity;
  media: string | null;
  stateful: boolean; // 状態（:hover など）のときだけ効く
  status: 'applied' | 'overridden' | 'disabled' | 'inactive' | 'inherited';
  from?: Element; // 親から受け継いだとき、その親
}

export interface MatchedRule {
  file: string;
  rule: CssRule;
  selector: string;
  base: string; // 状態の疑似クラスを外したセレクター
  spec: Specificity;
  active: boolean; // @media の条件に合っている
  stateful: boolean;
}

export interface Trace {
  props: Map<string, TraceDecl[]>; // プロパティ → 定義（効いているものが先頭）
  rules: MatchedRule[]; // 当てはまったルール（強い順）
}

// 親から受け継ぐプロパティ
export const INHERITED = new Set([
  'color', 'font', 'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'text-indent', 'text-transform', 'white-space', 'word-break', 'overflow-wrap', 'visibility', 'cursor', 'list-style', 'list-style-type', 'direction',
]);

function safeMatches(el: Element, sel: string): boolean {
  try {
    return el.matches(sel);
  } catch {
    return false;
  }
}

function mediaActive(win: Window | null, media: string | null): boolean {
  if (!media) return true;
  try {
    return win ? win.matchMedia(media).matches : false;
  } catch {
    return false;
  }
}

// 要素の style 属性を宣言にする（位置は style 属性の値の中での位置）
export function parseInlineStyle(style: string): CssDecl[] {
  const sheet = parseCss(`x{${style}}`);
  return (sheet.rules[0]?.decls ?? []).map((d) => ({ ...d, start: d.start - 2, end: d.end - 2, valueStart: d.valueStart - 2, valueEnd: d.valueEnd - 2 }));
}

// 1つの要素に直接当たる定義
function directDecls(el: Element, sheets: SheetSource[], state: StyleState, win: Window | null): { decls: TraceDecl[]; rules: MatchedRule[] } {
  const decls: TraceDecl[] = [];
  const rules: MatchedRule[] = [];
  sheets.forEach((s) => {
    for (const rule of s.sheet.rules) {
      let best: { sel: string; base: string; spec: Specificity; stateful: boolean } | null = null;
      for (const sel of splitSelectors(rule.selector)) {
        if (/::/.test(sel) || /:(before|after)\b/.test(sel)) continue; // 疑似要素は要素そのものではない
        const st = selectorForState(sel, state);
        if (!st || !safeMatches(el, st.base)) continue;
        const spec = specificity(sel);
        if (!best || cmpSpec(spec, best.spec) > 0) best = { sel, base: st.base, spec, stateful: st.stateful };
      }
      if (!best) continue;
      const active = mediaActive(win, rule.media);
      rules.push({ file: s.file, rule, selector: best.sel, base: best.base, spec: best.spec, active, stateful: best.stateful });
      for (const d of rule.decls) {
        decls.push({ prop: d.prop, value: d.value, important: d.important, file: s.file, rule, decl: d, selector: best.sel, spec: best.spec, media: rule.media, stateful: best.stateful, status: d.disabled ? 'disabled' : active ? 'applied' : 'inactive' });
      }
    }
  });
  const style = el.getAttribute('style');
  if (style) {
    for (const d of parseInlineStyle(style)) {
      decls.push({ prop: d.prop, value: d.value, important: d.important, file: null, rule: null, decl: d, selector: 'style 属性', spec: [1, 0, 0] as Specificity, media: null, stateful: false, status: d.disabled ? 'disabled' : 'applied' });
    }
  }
  return { decls, rules };
}

// 強い順に並べる：!important、style 属性、詳細度、後に書いたもの
function strength(a: TraceDecl, b: TraceDecl, order: (d: TraceDecl) => number): number {
  if (a.important !== b.important) return a.important ? -1 : 1;
  const ai = a.file === null ? 1 : 0;
  const bi = b.file === null ? 1 : 0;
  if (ai !== bi) return bi - ai;
  if (a.stateful !== b.stateful) return a.stateful ? -1 : 1; // 状態のときだけ効く方が強いことがほとんど（同じ詳細度でも後に書く）
  return cmpSpec(b.spec, a.spec) || order(b) - order(a);
}

export function traceElement(el: Element, sheets: SheetSource[], state: StyleState = 'default', win: Window | null = el.ownerDocument.defaultView): Trace {
  const sheetIndex = new Map(sheets.map((s, i) => [s.file, i]));
  const order = (d: TraceDecl) => (d.file === null ? 1e9 : (sheetIndex.get(d.file) ?? 0) * 1e5 + (d.rule?.order ?? 0) * 100 + (d.rule?.decls.indexOf(d.decl) ?? 0));
  const { decls, rules } = directDecls(el, sheets, state, win);
  const props = new Map<string, TraceDecl[]>();
  for (const d of decls) {
    const list = props.get(d.prop) ?? [];
    list.push(d);
    props.set(d.prop, list);
  }
  for (const list of props.values()) {
    const live = list.filter((d) => d.status === 'applied').sort((a, b) => strength(a, b, order));
    live.forEach((d, i) => (d.status = i === 0 ? 'applied' : 'overridden'));
    const rest = list.filter((d) => d.status !== 'applied' && d.status !== 'overridden');
    list.splice(0, list.length, ...live, ...rest);
  }
  // 親から受け継ぐ値（その要素に定義がないものだけ）
  for (let p = el.parentElement; p; p = p.parentElement) {
    const up = directDecls(p, sheets, 'default', win).decls.filter((d) => INHERITED.has(d.prop) && d.status === 'applied');
    for (const d of up.sort((a, b) => strength(a, b, order))) {
      if (props.has(d.prop)) continue;
      props.set(d.prop, [{ ...d, status: 'inherited', from: p }]);
    }
  }
  rules.sort((a, b) => cmpSpec(b.spec, a.spec) || (sheetIndex.get(b.file) ?? 0) - (sheetIndex.get(a.file) ?? 0) || b.rule.order - a.rule.order);
  return { props, rules };
}

// 効いている定義（なければ null）
export function winner(t: Trace, prop: string): TraceDecl | null {
  const list = t.props.get(prop);
  if (!list) return null;
  return list.find((d) => d.status === 'applied') ?? list.find((d) => d.status === 'inherited') ?? null;
}
