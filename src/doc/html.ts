// HTML の解析と書き換え。
// 要素がファイルのどこにあるかを覚えておき、キャンバスでの操作は該当する部分の文字だけを書き換える。
// 要素は <body> からの道筋（path）で呼ぶ：body = 'b'、その 1 番目の子 = 'b.0'、その 3 番目の子 = 'b.0.2'。
// キャンバスの表示（iframe）でも同じ path を data-pe 属性に付けるので、画面の要素とコードの位置が対応する。
import { parse, type DefaultTreeAdapterMap, type ParserError } from 'parse5';
import { indentAt, indentUnit } from './css';

type P5Node = DefaultTreeAdapterMap['node'];
type P5Element = DefaultTreeAdapterMap['element'];

export interface HNode {
  path: string;
  tag: string; // 小文字
  attrs: Record<string, string>;
  attrLoc: Record<string, [number, number]>; // 属性（name="value"）の範囲
  children: HNode[];
  parent: HNode | null;
  start: number; // 開始タグの先頭
  end: number; // 終了タグの直後（終了タグがなければ中身の末尾）
  tagEnd: number; // 開始タグの直後
  closeStart: number | null; // 終了タグの先頭（<img> など終了タグがないときは null）
  implied: boolean; // ファイルには書かれていない（ブラウザが補った <tbody> など）。書き換えられない
  hasText: boolean; // 直下に文字がある
  text: string; // 直下の文字（名前の表示用）
}

export interface HtmlError {
  message: string;
  offset: number;
}

export interface HDoc {
  src: string;
  body: HNode | null;
  head: { start: number; tagEnd: number; closeStart: number | null } | null;
  byPath: Map<string, HNode>;
  all: HNode[]; // 文書の順
  stylesheets: { href: string; start: number; end: number }[];
  scripts: { src: string | null; start: number; end: number }[];
  title: { text: string; start: number; end: number; innerStart: number; innerEnd: number } | null;
  description: { content: string; node: HNode } | null;
  errors: HtmlError[];
}

// 書きかけのコードでよく起きる、表示が崩れる種類のエラーだけを知らせる（HTML は多少の誤りを許すので全部は出さない）
const REPORTED: Record<string, string> = {
  'eof-in-tag': 'タグが「>」で閉じていません',
  'eof-in-comment': 'コメント（<!-- … -->）が閉じていません',
  'end-tag-without-matching-open-element': '対応する開始タグのない終了タグがあります',
  'missing-attribute-value': '属性の値がありません（name="値" の形で書きます）',
  'unexpected-character-in-attribute-name': '属性の名前に使えない文字があります',
  'missing-whitespace-between-attributes': '属性と属性の間に空白がありません',
  'eof-in-script-html-comment-like-text': '<script> が閉じていません',
};

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
export const isVoid = (tag: string) => VOID.has(tag);

export function parseHtml(src: string): HDoc {
  const errors: HtmlError[] = [];
  const doc = parse(src, {
    sourceCodeLocationInfo: true,
    onParseError: (e: ParserError) => {
      const msg = REPORTED[e.code];
      if (msg) errors.push({ message: msg, offset: e.startOffset });
    },
  });
  const out: HDoc = { src, body: null, head: null, byPath: new Map(), all: [], stylesheets: [], scripts: [], title: null, description: null, errors };

  const isEl = (n: P5Node): n is P5Element => 'tagName' in n;
  const build = (el: P5Element, path: string, parent: HNode | null): HNode => {
    const loc = el.sourceCodeLocation;
    const attrs: Record<string, string> = {};
    const attrLoc: Record<string, [number, number]> = {};
    for (const a of el.attrs) {
      attrs[a.name] = a.value;
      const l = loc?.attrs?.[a.name];
      if (l) attrLoc[a.name] = [l.startOffset, l.endOffset];
    }
    const node: HNode = {
      path,
      tag: el.tagName.toLowerCase(),
      attrs,
      attrLoc,
      children: [],
      parent,
      start: loc?.startOffset ?? -1,
      end: loc?.endOffset ?? -1,
      tagEnd: loc?.startTag?.endOffset ?? loc?.startOffset ?? -1,
      closeStart: loc?.endTag?.startOffset ?? null,
      implied: !loc?.startTag,
      hasText: false,
      text: '',
    };
    out.byPath.set(path, node);
    out.all.push(node);
    let i = 0;
    const texts: string[] = [];
    for (const c of el.childNodes) {
      if (isEl(c)) node.children.push(build(c, `${path}.${i++}`, node));
      else if (c.nodeName === '#text') {
        const v = (c as DefaultTreeAdapterMap['textNode']).value;
        if (v.trim()) {
          node.hasText = true;
          texts.push(v.trim());
        }
      }
    }
    node.text = texts.join(' ').replace(/\s+/g, ' ');
    // ブラウザが補った要素は、中の要素の範囲を使う
    if (node.implied && node.children.length) {
      node.start = node.children[0].start;
      node.end = node.children[node.children.length - 1].end;
      node.tagEnd = node.start;
    }
    if (node.end >= 0 && node.closeStart === null && !VOID.has(node.tag) && !node.implied) {
      // 終了タグを省略した要素（<p> や <li>）。中身の末尾を終わりとする
      node.closeStart = node.end;
    }
    return node;
  };

  const walkHead = (n: P5Node) => {
    if (!isEl(n)) return;
    const loc = n.sourceCodeLocation;
    const attr = (k: string) => n.attrs.find((a) => a.name === k)?.value;
    if (n.tagName === 'link' && /(^|\s)stylesheet(\s|$)/i.test(attr('rel') ?? '') && attr('href') && loc) {
      out.stylesheets.push({ href: attr('href')!, start: loc.startOffset, end: loc.endOffset });
    } else if (n.tagName === 'script' && loc) {
      out.scripts.push({ src: attr('src') ?? null, start: loc.startOffset, end: loc.endOffset });
    } else if (n.tagName === 'title' && loc?.startTag && loc.endTag && !out.title) {
      out.title = { text: src.slice(loc.startTag.endOffset, loc.endTag.startOffset), start: loc.startOffset, end: loc.endOffset, innerStart: loc.startTag.endOffset, innerEnd: loc.endTag.startOffset };
    }
    for (const c of n.childNodes ?? []) walkHead(c);
  };

  const html = doc.childNodes.find(isEl);
  if (html) {
    const head = html.childNodes.find((n): n is P5Element => isEl(n) && n.tagName === 'head');
    const body = html.childNodes.find((n): n is P5Element => isEl(n) && n.tagName === 'body');
    if (head) {
      const loc = head.sourceCodeLocation;
      if (loc?.startTag) out.head = { start: loc.startOffset, tagEnd: loc.startTag.endOffset, closeStart: loc.endTag?.startOffset ?? null };
      walkHead(head);
    }
    if (body) {
      out.body = build(body, 'b', null);
      // body の中の <script> も書き出し・プレビューで扱う
      const scan = (n: P5Node) => {
        if (isEl(n) && n.tagName === 'script') walkHead(n);
        else if (isEl(n)) n.childNodes.forEach(scan);
      };
      body.childNodes.forEach(scan);
    }
  }
  const desc = out.all.find((n) => n.tag === 'meta' && n.attrs.name === 'description');
  if (desc) out.description = { content: desc.attrs.content ?? '', node: desc };
  return out;
}

// offset を含む一番内側の要素（コードのカーソル位置 → 画面の要素）
export function nodeAt(doc: HDoc, offset: number): HNode | null {
  let best: HNode | null = null;
  for (const n of doc.all) {
    if (n.implied || n.start < 0) continue;
    if (n.start <= offset && offset < n.end && (!best || n.start >= best.start)) best = n;
  }
  return best;
}

export function nodeStartingAt(doc: HDoc, offset: number): HNode | null {
  return doc.all.find((n) => n.start === offset && !n.implied) ?? null;
}

// 要素の表示名（h1.title や section#about）
export function nodeName(n: HNode): string {
  const cls = (n.attrs.class ?? '').trim().split(/\s+/).filter(Boolean);
  if (n.attrs.id) return `${n.tag}#${n.attrs.id}`;
  return cls.length ? `${n.tag}.${cls[0]}` : n.tag;
}

export function classList(n: HNode): string[] {
  return (n.attrs.class ?? '').trim().split(/\s+/).filter(Boolean);
}

// タグの意味（ノンプログラマー向けの説明）。新しい編集基盤の名前（Studio/words.ts の NAME）とそろえる（UX-03）
export const TAG_LABEL: Record<string, string> = {
  body: 'ページ全体', header: 'ヘッダー', footer: 'フッター', nav: 'メニュー', main: '本文', section: 'セクション', article: 'カード', aside: '補足',
  div: 'ボックス', span: '文字の一部', h1: '大見出し', h2: '見出し', h3: '小見出し', h4: '小見出し（もっと小さい）', h5: '小見出し（さらに小さい）', h6: '小見出し（いちばん小さい）',
  p: '文章', a: 'リンク', button: 'ボタン', img: '画像', figure: '図', figcaption: '図の説明', ul: '箇条書き', ol: '番号付きの一覧', li: '一覧の項目',
  form: 'フォーム', input: '入力欄', textarea: '長い入力欄', select: '選ぶ欄', label: '項目名', table: '表', tr: '表の行', td: '表のセル', th: '表の見出しセル',
  hr: '区切り線', br: '改行', strong: '強調', em: '強調（斜体）', small: '小さい文字', video: '動画', picture: '画像（切り替え）',
};

// --- 書き換え ---

export function escapeText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
export function escapeAttr(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

// 属性を変える（value が null なら消す）
export function setAttr(src: string, n: HNode, name: string, value: string | null): string {
  if (n.implied) return src;
  const loc = n.attrLoc[name];
  if (loc) {
    if (value === null) {
      let s = loc[0];
      while (s > n.start && /\s/.test(src[s - 1])) s--;
      return src.slice(0, s) + src.slice(loc[1]);
    }
    return src.slice(0, loc[0]) + `${name}="${escapeAttr(value)}"` + src.slice(loc[1]);
  }
  if (value === null) return src;
  let at = n.tagEnd - 1; // >
  if (src[at - 1] === '/') at--;
  while (at > n.start && /\s/.test(src[at - 1])) at--;
  return src.slice(0, at) + ` ${name}="${escapeAttr(value)}"` + src.slice(at);
}

// 中身（開始タグと終了タグの間）を置き換える
export function setInner(src: string, n: HNode, inner: string): string {
  if (n.closeStart === null || n.implied) return src;
  return src.slice(0, n.tagEnd) + inner + src.slice(n.closeStart);
}

// タグの名前を変える（h2 → h3 など）
export function renameTag(src: string, n: HNode, tag: string): string {
  if (n.implied) return src;
  const oldLen = n.tag.length;
  let out = src;
  if (n.closeStart !== null && n.closeStart < n.end && src.slice(n.closeStart, n.closeStart + 2) === '</') {
    out = out.slice(0, n.closeStart + 2) + tag + out.slice(n.closeStart + 2 + oldLen);
  }
  return out.slice(0, n.start + 1) + tag + out.slice(n.start + 1 + oldLen);
}

// 複数行の HTML の字下げを付け替える
function reindent(text: string, from: string, to: string): string {
  return text
    .split('\n')
    .map((l, i) => (i === 0 ? l : l.startsWith(from) ? to + l.slice(from.length) : l.trim() ? to + l.trimStart() : l))
    .join('\n');
}

// 要素を消す。その行に要素しかなければ行ごと消す
export function removeRange(src: string, start: number, end: number): string {
  const ls = src.lastIndexOf('\n', start - 1) + 1;
  const le = src.indexOf('\n', end);
  const lineEnd = le < 0 ? src.length : le;
  if (!src.slice(ls, start).trim() && !src.slice(end, lineEnd).trim()) {
    return src.slice(0, ls > 0 ? ls - 1 : 0) + src.slice(lineEnd);
  }
  return src.slice(0, start) + src.slice(end);
}

export function removeNode(src: string, n: HNode): string {
  if (n.implied || n.start < 0) return src;
  return removeRange(src, n.start, n.end);
}

interface Insertion {
  offset: number;
  text: string;
  elementAt: number; // text の中で、要素が始まる位置
}

// parent の index 番目に html を入れる計画を作る（まだ書き換えない）
function planInsert(src: string, parent: HNode, index: number, html: string): Insertion | null {
  if (parent.implied || parent.closeStart === null) return null;
  const unit = indentUnit(src);
  const kids = parent.children.filter((c) => !c.implied);
  const snippetIndent = (s: string) => indentAt(s, 0);
  const from = snippetIndent(html);
  const body = html.trim();
  if (index < kids.length) {
    const ref = kids[index];
    const indent = indentAt(src, ref.start);
    const onOwnLine = !src.slice(src.lastIndexOf('\n', ref.start - 1) + 1, ref.start).trim();
    const t = reindent(body, from, indent);
    if (onOwnLine) return { offset: ref.start, text: `${t}\n${indent}`, elementAt: 0 };
    return { offset: ref.start, text: `${t} `, elementAt: 0 };
  }
  if (kids.length) {
    const last = kids[kids.length - 1];
    const indent = indentAt(src, last.start);
    const onOwnLine = !src.slice(src.lastIndexOf('\n', last.start - 1) + 1, last.start).trim();
    if (onOwnLine) return { offset: last.end, text: `\n${indent}${reindent(body, from, indent)}`, elementAt: indent.length + 1 };
    return { offset: last.end, text: ` ${body}`, elementAt: 1 };
  }
  const pIndent = indentAt(src, parent.start);
  const indent = pIndent + unit;
  const inner = src.slice(parent.tagEnd, parent.closeStart);
  if (!inner.trim()) {
    return { offset: parent.tagEnd, text: `\n${indent}${reindent(body, from, indent)}\n${pIndent}`, elementAt: indent.length + 1 };
  }
  // 文字だけが入っている要素の末尾
  return { offset: parent.closeStart, text: body, elementAt: 0 };
}

// 足した要素の新しい位置（offset）も返す
export function insertNode(src: string, parent: HNode, index: number, html: string): { html: string; offset: number } | null {
  const p = planInsert(src, parent, index, html);
  if (!p) return null;
  // 挿入位置の直前に空白だけの行があれば、それを使う
  return { html: src.slice(0, p.offset) + p.text + src.slice(p.offset), offset: p.offset + p.elementAt };
}

// 要素を別の場所へ動かす（parent の index 番目。index は動かす前の並びで数える）
export function moveNode(src: string, n: HNode, parent: HNode, index: number): { html: string; offset: number } | null {
  if (n.implied || n.start < 0) return null;
  for (let p: HNode | null = parent; p; p = p.parent) if (p === n) return null; // 自分の中へは動かせない
  if (n.parent === parent) {
    const cur = parent.children.indexOf(n);
    if (index === cur || index === cur + 1) return null; // 動かない
  }
  const text = reindent(src.slice(n.start, n.end), indentAt(src, n.start), '');
  const plan = planInsert(src, parent, index, text);
  if (!plan) return null;
  // 後ろにある方から書き換えると、前にある方の位置がずれない
  if (plan.offset >= n.end) {
    const ins = src.slice(0, plan.offset) + plan.text + src.slice(plan.offset);
    const out = removeRange(ins, n.start, n.end);
    const removed = ins.length - out.length;
    return { html: out, offset: plan.offset + plan.elementAt - removed };
  }
  const removedSrc = removeRange(src, n.start, n.end);
  return { html: removedSrc.slice(0, plan.offset) + plan.text + removedSrc.slice(plan.offset), offset: plan.offset + plan.elementAt };
}

// 要素の HTML（コピー・複製用）
export function nodeHtml(src: string, n: HNode): string {
  return reindent(src.slice(n.start, n.end), indentAt(src, n.start), '');
}

// <head> の </head> の手前に足す
export function appendToHead(src: string, doc: HDoc, html: string): string {
  if (!doc.head || doc.head.closeStart === null) return src;
  const unit = indentUnit(src);
  const indent = indentAt(src, doc.head.start) + unit;
  const before = src.slice(0, doc.head.closeStart).replace(/[ \t]*$/, '');
  return `${before}${before.endsWith('\n') ? '' : '\n'}${indent}${html}\n${indentAt(src, doc.head.start)}${src.slice(doc.head.closeStart)}`;
}

// 一意に近いセレクター（同じものがあるか調べるのは呼び出し側）
export function selectorFor(n: HNode): string {
  if (n.attrs.id) return `#${n.attrs.id}`;
  const cls = classList(n);
  if (cls.length) return `.${cls.join('.')}`;
  return n.tag;
}
