// CSS の解析と書き換え。
// どのルール・宣言がファイルのどこ（何文字目・何行目）にあるかを覚えておき、
// 書き換えるときは該当する部分だけを置き換える（利用者が書いた書式やコメントを崩さない）。

export interface CssDecl {
  prop: string; // 小文字（カスタムプロパティ --ink はそのまま）
  value: string; // !important を除いた値
  important: boolean;
  start: number; // 宣言の先頭（プロパティ名の先頭）
  end: number; // 宣言の末尾（; があればその直後）
  valueStart: number;
  valueEnd: number; // !important の手前
  terminated: boolean; // ; で終わっている
  disabled: boolean; // /* prop: value; */ と書いて一時的に無効にしている
}

export interface CssRule {
  selector: string; // 前後の空白を除いたセレクター（a, b のような並びもそのまま）
  selStart: number;
  selEnd: number;
  open: number; // { の位置
  close: number; // } の位置
  decls: CssDecl[];
  media: string | null; // @media の条件（入れ子は and でつなぐ）
  order: number; // ファイルの中での順番
}

export interface CssBlock {
  prelude: string; // '@media (max-width: 767px)'
  start: number;
  open: number;
  close: number;
}

export interface CssError {
  message: string;
  offset: number;
}

export interface CssSheet {
  rules: CssRule[];
  media: CssBlock[]; // @media のかたまり（同じ条件のルールを足すときに使う）
  error: CssError | null;
}

const isSpace = (c: string) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f';

// コメント・文字列・かっこを飛ばしながら、stop のいずれかの文字を探す（見つからなければ end）
function scanTo(src: string, i: number, end: number, stop: string): number {
  let depth = 0;
  while (i < end) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? end : e + 2;
      continue;
    }
    if (c === '"' || c === "'") {
      i = skipString(src, i, end);
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')') depth = Math.max(0, depth - 1);
    else if (depth === 0 && stop.includes(c)) return i;
    i++;
  }
  return end;
}

function skipString(src: string, i: number, end: number): number {
  const q = src[i];
  i++;
  while (i < end && src[i] !== q && src[i] !== '\n') {
    if (src[i] === '\\') i++;
    i++;
  }
  return i + 1;
}

// { の対応する } を探す（中の入れ子も数える）。なければ -1
function matchBrace(src: string, open: number): number {
  let i = open + 1;
  let depth = 1;
  while (i < src.length) {
    const j = scanTo(src, i, src.length, '{}');
    if (j >= src.length) return -1;
    if (src[j] === '{') depth++;
    else if (--depth === 0) return j;
    i = j + 1;
  }
  return -1;
}

function skipSpaceAndComments(src: string, i: number, end: number): number {
  for (;;) {
    while (i < end && isSpace(src[i])) i++;
    if (src[i] === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      i = e < 0 ? end : e + 2;
      continue;
    }
    return i;
  }
}

function trimRange(src: string, s: number, e: number): [number, number] {
  while (s < e && isSpace(src[s])) s++;
  while (e > s && isSpace(src[e - 1])) e--;
  return [s, e];
}

const DISABLED_RE = /^\s*(-{0,2}[a-zA-Z][\w-]*)\s*:\s*([^;]*?)\s*;?\s*$/;

function parseDecls(src: string, open: number, close: number): CssDecl[] {
  const decls: CssDecl[] = [];
  let i = open + 1;
  while (i < close) {
    i = skipWs(src, i, close);
    if (i >= close) break;
    // 一時的に無効にした宣言（コメントの中が「プロパティ: 値;」だけ）
    if (src[i] === '/' && src[i + 1] === '*') {
      const e = src.indexOf('*/', i + 2);
      const cEnd = e < 0 ? close : e + 2;
      const body = src.slice(i + 2, e < 0 ? close : e);
      const m = DISABLED_RE.exec(body);
      if (m && !body.includes('{')) {
        const vs = i + 2 + body.indexOf(m[2], body.indexOf(':') + 1);
        decls.push({ prop: normProp(m[1]), value: m[2], important: false, start: i, end: cEnd, valueStart: vs, valueEnd: vs + m[2].length, terminated: true, disabled: true });
      }
      i = cEnd;
      continue;
    }
    const stop = scanTo(src, i, close, ';{');
    if (src[stop] === '{') {
      // 入れ子のルール（CSS Nesting）は対象外。かたまりごと飛ばす
      const m = matchBrace(src, stop);
      i = m < 0 ? close : m + 1;
      continue;
    }
    const colon = scanTo(src, i, stop, ':');
    if (colon < stop) {
      const [ps, pe] = trimRange(src, i, colon);
      let [vs, ve] = trimRange(src, colon + 1, stop);
      let important = false;
      const imp = /!\s*important\s*$/i.exec(src.slice(vs, ve));
      if (imp) {
        important = true;
        [vs, ve] = trimRange(src, vs, ve - imp[0].length);
      }
      const prop = src.slice(ps, pe);
      if (prop) {
        const terminated = src[stop] === ';';
        decls.push({ prop: normProp(prop), value: src.slice(vs, ve), important, start: ps, end: terminated ? stop + 1 : trimRange(src, colon + 1, stop)[1], valueStart: vs, valueEnd: ve, terminated, disabled: false });
      }
    }
    i = stop + 1;
  }
  return decls;
}

// 空白だけ飛ばす（コメントは宣言の一時無効化として読むので飛ばさない）
function skipWs(src: string, i: number, end: number): number {
  while (i < end && isSpace(src[i])) i++;
  return i;
}

const normProp = (p: string) => (p.startsWith('--') ? p : p.toLowerCase());

export function parseCss(src: string): CssSheet {
  const rules: CssRule[] = [];
  const media: CssBlock[] = [];
  let error: CssError | null = null;

  const block = (from: number, to: number, cond: string | null) => {
    let i = from;
    while (i < to && !error) {
      i = skipSpaceAndComments(src, i, to);
      if (i >= to) return;
      if (src[i] === '}') {
        error = { message: '対応する「{」がない「}」があります', offset: i };
        return;
      }
      const stop = scanTo(src, i, to, '{;}');
      if (stop >= to || src[stop] === '}') {
        if (src.slice(i, stop).trim()) error = { message: '「{」が足りません（セレクターのあとに { … } が必要です）', offset: i };
        return;
      }
      if (src[stop] === ';') {
        i = stop + 1; // @import や @charset
        continue;
      }
      const close = matchBrace(src, stop);
      if (close < 0 || close > to) {
        error = { message: '「}」が足りません（閉じていない { があります）', offset: stop };
        return;
      }
      const [ps, pe] = trimRange(src, i, stop);
      const prelude = src.slice(ps, pe);
      if (prelude.startsWith('@')) {
        const name = /^@([\w-]+)/.exec(prelude)?.[1].toLowerCase() ?? '';
        if (name === 'media') {
          const c = prelude.slice(6).trim();
          media.push({ prelude, start: ps, open: stop, close });
          block(stop + 1, close, cond ? `${cond} and ${c}` : c);
        } else if (name === 'supports' || name === 'layer' || name === 'container') {
          block(stop + 1, close, cond);
        }
        // @keyframes・@font-face などは選んだ要素のスタイルではないので読まない
      } else {
        rules.push({ selector: prelude, selStart: ps, selEnd: pe, open: stop, close, decls: parseDecls(src, stop, close), media: cond, order: rules.length });
      }
      i = close + 1;
    }
  };
  block(0, src.length, null);
  return { rules, media, error };
}

// --- 位置 ---

export function lineOf(src: string, offset: number): number {
  let n = 1;
  for (let i = 0; i < offset && i < src.length; i++) if (src.charCodeAt(i) === 10) n++;
  return n;
}

export function offsetOfLine(src: string, line: number, column = 1): number {
  let off = 0;
  for (let n = 1; n < line; n++) {
    const i = src.indexOf('\n', off);
    if (i < 0) return src.length;
    off = i + 1;
  }
  return off + column - 1;
}

// offset のある行の、行頭の空白
export function indentAt(src: string, offset: number): string {
  const ls = src.lastIndexOf('\n', offset - 1) + 1;
  return /^[ \t]*/.exec(src.slice(ls))![0];
}

// ファイルで使われている字下げの単位（2つの空白など）
export function indentUnit(src: string): string {
  const m = /\n([ \t]+)\S/.exec(src);
  if (!m) return '  ';
  return m[1].startsWith('\t') ? '\t' : m[1].length >= 4 && m[1].length % 4 === 0 && !/\n {2}\S/.test(src) ? '    ' : '  ';
}

// --- 書き換え（どれも新しい CSS の文字列を返す） ---

export function setDeclValue(src: string, d: CssDecl, value: string): string {
  if (d.disabled) return src.slice(0, d.start) + `${d.prop}: ${value};` + src.slice(d.end);
  return src.slice(0, d.valueStart) + value + src.slice(d.valueEnd);
}

export function insertDecl(src: string, rule: CssRule, prop: string, value: string): string {
  const unit = indentUnit(src);
  const ruleIndent = indentAt(src, rule.selStart);
  const live = rule.decls;
  if (live.length) {
    const last = live[live.length - 1];
    const indent = indentAt(src, last.start);
    const sameLine = !src.slice(rule.open, last.start).includes('\n');
    const head = last.terminated ? '' : ';';
    if (sameLine) return src.slice(0, last.end) + head + ` ${prop}: ${value};` + src.slice(last.end);
    // 行の残りがコメントだけなら、その行の後ろに足す
    const le = src.indexOf('\n', last.end);
    const rest = src.slice(last.end, le < 0 ? src.length : le);
    const at = !head && le >= 0 && le < rule.close && /^\s*(\/\*.*?\*\/\s*)*$/.test(rest) ? le : last.end;
    return src.slice(0, last.end) + head + src.slice(last.end, at) + `\n${indent}${prop}: ${value};` + src.slice(at);
  }
  const inner = src.slice(rule.open + 1, rule.close);
  if (!inner.trim()) {
    return src.slice(0, rule.open + 1) + `\n${ruleIndent}${unit}${prop}: ${value};\n${ruleIndent}` + src.slice(rule.close);
  }
  // コメントだけがあるとき：} の手前に足す
  const before = src.slice(0, rule.close).replace(/[ \t]*$/, '');
  return before + `${before.endsWith('\n') ? '' : '\n'}${ruleIndent}${unit}${prop}: ${value};\n${ruleIndent}` + src.slice(rule.close);
}

// 宣言を消す。その行に宣言しかなければ行ごと消す
export function removeDecl(src: string, d: CssDecl): string {
  const ls = src.lastIndexOf('\n', d.start - 1) + 1;
  const le = src.indexOf('\n', d.end);
  const lineEnd = le < 0 ? src.length : le;
  if (!src.slice(ls, d.start).trim() && !src.slice(d.end, lineEnd).trim()) {
    return src.slice(0, ls) + src.slice(le < 0 ? lineEnd : lineEnd + 1);
  }
  let s = d.start;
  while (s > 0 && (src[s - 1] === ' ' || src[s - 1] === '\t')) s--;
  return src.slice(0, s) + src.slice(d.end);
}

// 宣言を一時的に無効にする（コメントにする）／もとに戻す
export function toggleDecl(src: string, d: CssDecl): string {
  if (d.disabled) return src.slice(0, d.start) + `${d.prop}: ${d.value};` + src.slice(d.end);
  const text = `${d.prop}: ${d.value}${d.important ? ' !important' : ''};`;
  return src.slice(0, d.start) + `/* ${text} */` + src.slice(d.end);
}

// ルールを足す（media があれば、同じ条件の @media の中に。なければ @media ごと足す）。
// 戻り値は新しい CSS と、足したルールの { の位置
export function appendRule(src: string, selector: string, decls: [string, string][], media: string | null): { css: string; open: number } {
  const unit = indentUnit(src);
  const body = (indent: string) => decls.map(([p, v]) => `${indent}${unit}${p}: ${v};\n`).join('');
  if (media) {
    const sheet = parseCss(src);
    const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
    const blk = [...sheet.media].reverse().find((b) => norm(b.prelude.slice(6)) === norm(media));
    if (blk) {
      const before = src.slice(0, blk.close).replace(/[ \t]*$/, '');
      const pre = `${before}${before.endsWith('\n') ? '' : '\n'}`;
      const rule = `${unit}${selector} {\n${body(unit)}${unit}}\n`;
      return { css: pre + rule + src.slice(blk.close), open: pre.length + unit.length + selector.length + 1 };
    }
    const pre = `${src.replace(/\s*$/, '')}${src.trim() ? '\n\n' : ''}@media ${media} {\n`;
    const text = `${unit}${selector} {\n${body(unit)}${unit}}\n}\n`;
    return { css: pre + text, open: pre.length + unit.length + selector.length + 1 };
  }
  const pre = `${src.replace(/\s*$/, '')}${src.trim() ? '\n\n' : ''}`;
  return { css: `${pre}${selector} {\n${body('')}}\n`, open: pre.length + selector.length + 1 };
}

// --- セレクター ---

// a, b:not(.x, .y) を [a, b:not(.x, .y)] に分ける
export function splitSelectors(sel: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < sel.length; i++) {
    const c = sel[i];
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

export type Specificity = [number, number, number];

// セレクターの詳細度（id の数, クラス・属性・疑似クラスの数, 要素・疑似要素の数）
export function specificity(sel: string): Specificity {
  const sp: Specificity = [0, 0, 0];
  let s = sel;
  // :is() :not() :has() は中で一番強いもの、:where() は 0
  s = s.replace(/:(is|not|has|matches)\(((?:[^()]|\([^()]*\))*)\)/gi, (_m, _n, inner: string) => {
    const best = splitSelectors(inner).map(specificity).sort(cmpSpec).pop() ?? [0, 0, 0];
    sp[0] += best[0];
    sp[1] += best[1];
    sp[2] += best[2];
    return ' ';
  });
  s = s.replace(/:where\((?:[^()]|\([^()]*\))*\)/gi, ' ');
  s = s.replace(/\[[^\]]*\]/g, () => {
    sp[1]++;
    return ' ';
  });
  s = s.replace(/::[\w-]+(\([^)]*\))?/g, () => {
    sp[2]++;
    return ' ';
  });
  s = s.replace(/#[\w-]+/g, () => {
    sp[0]++;
    return ' ';
  });
  s = s.replace(/\.[\w-]+/g, () => {
    sp[1]++;
    return ' ';
  });
  s = s.replace(/:(before|after|first-line|first-letter)\b/gi, () => {
    sp[2]++;
    return ' ';
  });
  s = s.replace(/:[\w-]+(\([^)]*\))?/g, () => {
    sp[1]++;
    return ' ';
  });
  for (const t of s.split(/[\s>+~]+/)) if (/^[a-zA-Z][\w-]*$/.test(t)) sp[2]++;
  return sp;
}

export function cmpSpec(a: Specificity, b: Specificity): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

// 状態（マウスを乗せたとき など）の疑似クラス
export type StyleState = 'default' | 'hover' | 'active' | 'focus' | 'disabled';
export const STATE_PSEUDO: Record<Exclude<StyleState, 'default'>, RegExp> = {
  hover: /:hover\b/g,
  active: /:active\b/g,
  focus: /:focus(?:-visible|-within)?\b/g,
  disabled: /:disabled\b/g,
};
const ANY_STATE = /:(hover|active|focus(?:-visible|-within)?)\b/;

// セレクターが、その状態のときにだけ効くものか。効くなら状態の疑似クラスを外したセレクターを返す
export function selectorForState(sel: string, state: StyleState): { base: string; stateful: boolean } | null {
  if (state === 'default') return ANY_STATE.test(sel) ? null : { base: sel, stateful: false };
  const re = new RegExp(STATE_PSEUDO[state].source, 'g');
  const stateful = re.test(sel);
  const base = sel.replace(new RegExp(STATE_PSEUDO[state].source, 'g'), '');
  if (ANY_STATE.test(base)) return null; // ほかの状態のときだけ効く
  return { base: base.trim() || '*', stateful };
}
