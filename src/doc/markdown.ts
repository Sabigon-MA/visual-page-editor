// マークダウン（UX-06）：文章を、記号を使ってまとめて書く。マークダウンの文字 ⇄ 普通の HTML。
// 保存するのは HTML だけ（マークダウンの文字は残さない）。開くたびに、HTML から書き直す。
// 使える記号：# 見出し／- 箇条書き／1. 番号／> 引用／--- 区切り線／``` コード／**太字**／*斜体*／~~取り消し線~~／`コード`／[文字](アドレス)
// 見出しの中だけは、改行を <br> と書く。改行は、そのまま改行になる（ふつうのマークダウンと違い、行の最後に空白を 2 つ置かなくてよい）。HTML のタグは、文字として出す
import { parseFragment, type DefaultTreeAdapterMap } from 'parse5';
import { escapeAttr, escapeText } from './html';

type N = DefaultTreeAdapterMap['childNode'];
type El = DefaultTreeAdapterMap['element'];

export type Block =
  | { t: 'h'; level: number; text: string }
  | { t: 'p'; text: string }
  | { t: 'list'; ordered: boolean; start: number; items: { text: string; sub: Block[] }[] }
  | { t: 'quote'; blocks: Block[] }
  | { t: 'hr' }
  | { t: 'code'; text: string };

// --- マークダウン → HTML ---

const HEAD = /^(#{1,6})[ \u3000]+(.*)$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const ITEM = /^([ \t]*)([-*+]|\d{1,9}[.)])[ \u3000\t]+(.*)$/;
const QUOTE = /^ {0,3}>[ ]?(.*)$/;
const FENCE = /^ {0,3}```/;
const blank = (l: string) => !l.trim();
const width = (s: string) => s.replace(/\t/g, '    ').length;
const starts = (l: string) => HEAD.test(l) || RULE.test(l) || ITEM.test(l) || QUOTE.test(l) || FENCE.test(l);

export function parseMd(src: string): Block[] {
  return blocksOf(src.replace(/\r\n?/g, '\n').split('\n'));
}
function blocksOf(lines: string[]): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) {
      i++;
      continue;
    }
    if (FENCE.test(l)) {
      const body: string[] = [];
      for (i++; i < lines.length && !FENCE.test(lines[i]); i++) body.push(lines[i]);
      i++;
      out.push({ t: 'code', text: body.join('\n') });
      continue;
    }
    const h = HEAD.exec(l);
    if (h) {
      out.push({ t: 'h', level: h[1].length, text: h[2].replace(/[ \t]+#+[ \t]*$/, '').trim() });
      i++;
      continue;
    }
    if (RULE.test(l)) {
      out.push({ t: 'hr' });
      i++;
      continue;
    }
    if (QUOTE.test(l)) {
      const body: string[] = [];
      for (; i < lines.length && QUOTE.test(lines[i]); i++) body.push(QUOTE.exec(lines[i])![1]);
      out.push({ t: 'quote', blocks: blocksOf(body) });
      continue;
    }
    if (ITEM.test(l)) {
      const r = listAt(lines, i);
      out.push(r.list);
      i = r.next;
      continue;
    }
    const body: string[] = [];
    for (; i < lines.length && !blank(lines[i]) && (!body.length || !starts(lines[i])); i++) body.push(lines[i].trim());
    out.push({ t: 'p', text: body.join('\n') });
  }
  return out;
}
function listAt(lines: string[], from: number): { list: Block; next: number } {
  const first = ITEM.exec(lines[from])!;
  const base = width(first[1]);
  const ordered = /\d/.test(first[2]);
  const list: Extract<Block, { t: 'list' }> = { t: 'list', ordered, start: ordered ? parseInt(first[2], 10) : 1, items: [] };
  let i = from;
  while (i < lines.length) {
    const l = lines[i];
    if (blank(l)) {
      // 項目のあいだの空行は、同じ一覧の続き
      let j = i;
      while (j < lines.length && blank(lines[j])) j++;
      const m = j < lines.length && !RULE.test(lines[j]) ? ITEM.exec(lines[j]) : null;
      if (!m || (width(m[1]) < base + 2 && /\d/.test(m[2]) !== ordered) || width(m[1]) < base) break;
      i = j;
      continue;
    }
    if (RULE.test(l)) break;
    const m = ITEM.exec(l);
    const cur = list.items[list.items.length - 1];
    if (m && width(m[1]) >= base + 2 && cur) {
      const r = listAt(lines, i);
      cur.sub.push(r.list);
      i = r.next;
    } else if (m) {
      if (width(m[1]) < base || /\d/.test(m[2]) !== ordered) break;
      list.items.push({ text: m[3].trim(), sub: [] });
      i++;
    } else if (/^[ \t\u3000]/.test(l) && cur && !cur.sub.length) {
      cur.text += `\n${l.trim()}`; // 字下げした行は、項目の続き
      i++;
    } else break;
  }
  return { list, next: i };
}

const SAFE = /^(https?:\/\/|mailto:|tel:|#|\/|\.{0,2}\/|[^:]*$)/i;
const safeUrl = (u: string) => SAFE.test(u.replace(/[\u0000-\u0020]/g, ''));
// https:// を書き忘れた、よくあるアドレス（about.html のようなファイルの名前とは分ける）
const BARE = /^(www\.[\w-]+\.|[\w-]+(\.[\w-]+)*\.(com|net|org|jp|io|dev|app|info|me|tv|gg)(?=[/?#:]|$))/i;
const MARKS: [string, string][] = [['**', 'strong'], ['~~', 's'], ['*', 'em']];

export function inlineMd(s: string): string {
  let out = '';
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (c === '\\' && i + 1 < s.length && /[\\`*[\]()~#\-+>.)_<]/.test(s[i + 1])) {
      out += escapeText(s[i + 1]);
      i += 2;
      continue;
    }
    const br = c === '<' ? /^<br *\/?>/i.exec(s.slice(i, i + 8)) : null; // 見出しの中の改行は <br> と書く
    if (br) {
      out += '<br>';
      i += br[0].length;
      continue;
    }
    if (c === '\n') {
      out += '<br>';
      i++;
      continue;
    }
    if (c === '`') {
      const e = codeEnd(s, i);
      if (e > i + 1) {
        out += `<code>${escapeText(s.slice(i + 1, e))}</code>`;
        i = e + 1;
        continue;
      }
    }
    if (c === '[') {
      const m = linkAt(s, i);
      if (m && safeUrl(m.url)) {
        const url = BARE.test(m.url) ? `https://${m.url}` : m.url;
        out += `<a href="${escapeAttr(url)}"${/^https?:/i.test(url) ? ' target="_blank" rel="noopener"' : ''}>${inlineMd(m.text)}</a>`;
        i = m.end;
        continue;
      }
    }
    const mark = MARKS.find(([k]) => s.startsWith(k, i));
    if (mark) {
      const [k, tag] = mark;
      const e = closeAt(s, i + k.length, k);
      if (e > 0) {
        out += `<${tag}>${inlineMd(s.slice(i + k.length, e))}</${tag}>`;
        i = e + k.length;
        continue;
      }
      out += escapeText(k);
      i += k.length;
      continue;
    }
    out += escapeText(c);
    i++;
  }
  return out;
}
// `コード` の閉じる位置（同じ行の中だけ）
function codeEnd(s: string, at: number): number {
  const e = s.indexOf('`', at + 1);
  return e > 0 && !s.slice(at, e).includes('\n') ? e : -1;
}
// 閉じる記号の位置。記号のすぐ内側が空白なら、飾りではなくただの文字
function closeAt(s: string, from: number, k: string): number {
  if (from >= s.length || /\s/.test(s[from])) return -1;
  for (let j = from; j < s.length; j++) {
    if (s[j] === '\\') {
      j++;
      continue;
    }
    if (s[j] === '`') {
      const e = codeEnd(s, j);
      if (e > 0) j = e;
      continue;
    }
    if (k === '*' && s.startsWith('**', j)) {
      // 斜体の中の太字は、ひとまとまりで読み飛ばす
      const e = closeAt(s, j + 2, '**');
      if (e > 0) {
        j = e + 1;
        continue;
      }
    }
    if (s.startsWith(k, j) && j > from && !/\s/.test(s[j - 1])) {
      if (k === '**' && s[j + 2] === '*') return j + 1; // ***太字と斜体***
      return j;
    }
  }
  return -1;
}
function linkAt(s: string, at: number): { text: string; url: string; end: number } | null {
  let depth = 0;
  for (let j = at; j < s.length; j++) {
    if (s[j] === '\\') {
      j++;
      continue;
    }
    if (s[j] === '[') depth++;
    if (s[j] === ']' && --depth === 0) {
      if (s[j + 1] !== '(' || j === at + 1) return null;
      let p = 0;
      for (let k = j + 1; k < s.length; k++) {
        if (s[k] === '\n') return null;
        if (s[k] === '(') p++;
        if (s[k] === ')' && --p === 0) {
          const url = s.slice(j + 2, k).trim();
          return url && !/\s/.test(url) ? { text: s.slice(at + 1, j), url, end: k + 1 } : null;
        }
      }
      return null;
    }
  }
  return null;
}

// まとまりごとの HTML。ind：字下げ
export function blockHtml(b: Block, ind: string, unit: string): string {
  const inner = ind + unit;
  switch (b.t) {
    case 'h': return `<h${b.level}>${inlineMd(b.text)}</h${b.level}>`;
    case 'p': return `<p>${inlineMd(b.text)}</p>`;
    case 'hr': return '<hr>';
    case 'code': return `<pre><code>${escapeText(b.text)}</code></pre>`;
    case 'quote': return `<blockquote>\n${b.blocks.map((x) => inner + blockHtml(x, inner, unit)).join('\n')}\n${ind}</blockquote>`;
    case 'list': {
      const tag = b.ordered ? 'ol' : 'ul';
      const li = b.items.map((it) => {
        const sub = it.sub.map((x) => `\n${inner}${unit}${blockHtml(x, inner + unit, unit)}`).join('');
        return `${inner}<li>${inlineMd(it.text)}${sub ? `${sub}\n${inner}` : ''}</li>`;
      });
      return `<${tag}${b.ordered && b.start !== 1 ? ` start="${b.start}"` : ''}>\n${li.join('\n')}\n${ind}</${tag}>`;
    }
  }
}

// --- HTML → マークダウン ---

const isEl = (n: N): n is El => 'tagName' in n;
const attr = (e: El, k: string) => e.attrs.find((a) => a.name === k)?.value;
const INLINE: Record<string, string> = { strong: '**', b: '**', em: '*', i: '*', s: '~~', del: '~~' };
const BLOCK = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'blockquote', 'hr', 'pre']);
const OK_ATTR: Record<string, string[]> = { a: ['href', 'target', 'rel'], ol: ['start'] };

// マークダウンで書き表せる中身か（色を変えた文字の一部・画像・クラスなどがあると、書き直したときに消えてしまう）
export function canMd(inner: string): boolean {
  const ok = (ns: N[], top: boolean): boolean =>
    ns.every((n) => {
      if (!isEl(n)) return n.nodeName === '#text';
      if (n.attrs.some((a) => !(OK_ATTR[n.tagName] ?? []).includes(a.name))) return false;
      if (INLINE[n.tagName] || n.tagName === 'code' || n.tagName === 'br' || n.tagName === 'a') return ok(n.childNodes, false);
      return (top || n.tagName !== 'hr') && (BLOCK.has(n.tagName) || n.tagName === 'li') && ok(n.childNodes, top);
    });
  return ok(parseFragment(inner).childNodes, true);
}

const escLine = (l: string) =>
  l.replace(/^(#{1,6})(?=[ \u3000]|$)/, '\\$1').replace(/^([-+])(?=[ \u3000\t]|(?:[ \t]*-){2,}[ \t]*$)/, '\\$1').replace(/^(\d{1,9})([.)])(?=[ \u3000\t])/, '$1\\$2').replace(/^>/, '\\>').replace(/^(_)(?=(?:[ \t]*_){2,}[ \t]*$)/, '\\$1');
const escText = (t: string) => t.replace(/\\(?=[\\`*[\]()~#\-+>.)_<]|$)/g, '\\\\').replace(/<(?=br *\/?>)/gi, '\\<').replace(/[*`]/g, '\\$&').replace(/~~/g, '\\~\\~').replace(/\[(?=[^\]]*\]\()/g, '\\[');

function inlineOf(ns: N[]): string {
  let out = '';
  for (const n of ns) {
    if (!isEl(n)) {
      if (n.nodeName === '#text') out += escText((n as DefaultTreeAdapterMap['textNode']).value.replace(/[ \t\r\n]+/g, ' '));
      continue;
    }
    if (n.tagName === 'br') {
      out = `${out.replace(/ +$/, '')}\n`;
      continue;
    }
    if (n.tagName === 'code') {
      const t = textOf(n);
      out += t.includes('`') || !t ? escText(t) : `\`${t}\``;
      continue;
    }
    const s = inlineOf(n.childNodes);
    if (n.tagName === 'a') {
      out += s.trim() ? `[${s.replace(/\n/g, '<br>')}](${(attr(n, 'href') ?? '#').replace(/\s/g, '%20')})` : '';
      continue;
    }
    const k = INLINE[n.tagName];
    // 記号のすぐ内側に空白があると飾りにならないので、空白は外に出す
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s)!;
    out += k && m[2] ? `${m[1]}${k}${m[2]}${k}${m[3]}` : s;
  }
  return out;
}
const oneLine = (ns: N[]) => inlineOf(ns).trim().replace(/ *\n */g, '<br>');
const textOf = (n: N): string => ('value' in n ? (n as DefaultTreeAdapterMap['textNode']).value : isEl(n) ? n.childNodes.map(textOf).join('') : '');
const clean = (s: string) => s.split('\n').map((l) => escLine(l.trim())).join('\n').trim();

function mdBlocks(ns: N[]): string[] {
  const out: string[] = [];
  let run: N[] = [];
  const flush = () => {
    const t = clean(inlineOf(run));
    if (t) out.push(t);
    run = [];
  };
  for (const n of ns) {
    if (!isEl(n) || !BLOCK.has(n.tagName)) {
      run.push(n);
      continue;
    }
    flush();
    out.push(blockMd(n));
  }
  flush();
  return out.filter(Boolean);
}
function blockMd(n: El): string {
  const h = /^h([1-6])$/.exec(n.tagName);
  if (h) return `${'#'.repeat(+h[1])} ${oneLine(n.childNodes)}`;
  if (n.tagName === 'p') return clean(inlineOf(n.childNodes));
  if (n.tagName === 'hr') return '---';
  if (n.tagName === 'pre') return `\`\`\`\n${textOf(n).replace(/\n$/, '')}\n\`\`\``;
  if (n.tagName === 'blockquote') return mdBlocks(n.childNodes).join('\n\n').split('\n').map((l) => (l ? `> ${l}` : '>')).join('\n');
  let i = parseInt(attr(n, 'start') ?? '1', 10) || 1;
  return n.childNodes
    .filter((c): c is El => isEl(c) && c.tagName === 'li')
    .map((li) => {
      const mark = n.tagName === 'ol' ? `${i++}. ` : '- ';
      const pad = ' '.repeat(mark.length);
      const own = li.childNodes.filter((c) => !isEl(c) || !/^(ul|ol)$/.test(c.tagName));
      const sub = li.childNodes.filter((c): c is El => isEl(c) && /^(ul|ol)$/.test(c.tagName));
      const text = mdBlocks(own).join('\n').split('\n').join(`\n${pad}`);
      return [`${mark}${text}`, ...sub.map((s) => blockMd(s).split('\n').map((l) => pad + l).join('\n'))].join('\n');
    })
    .join('\n');
}

// 見出し・段落の 1 つだけか、まとまり（<div data-md>）か。tag：要素のタグ、inner：中の HTML
export function toMd(tag: string, inner: string): string {
  const ns = parseFragment(inner).childNodes;
  const h = /^h([1-6])$/.exec(tag);
  if (h) return `${'#'.repeat(+h[1])} ${oneLine(ns)}`;
  return mdBlocks(ns).join('\n\n');
}

// 書いたマークダウンを、置いてある要素の形にする：見出しか段落が 1 つだけならそのタグ、ほかはまとまり（div）
export function fromMd(md: string, ind: string, unit: string): { tag: string; inner: string } | null {
  const bs = parseMd(md);
  if (!bs.length) return null;
  const one = bs.length === 1 ? bs[0] : null;
  if (one?.t === 'h') return one.text ? { tag: `h${one.level}`, inner: inlineMd(one.text) } : null;
  if (one?.t === 'p') return { tag: 'p', inner: inlineMd(one.text) };
  return { tag: 'div', inner: `\n${bs.map((b) => `${ind}${unit}${blockHtml(b, ind + unit, unit)}`).join('\n')}\n${ind}` };
}

// まとまりの見た目。余白の付け方をそろえる（手書きの CSS と混ざらないよう、data-md の中だけ）
export const MD_CSS = `[data-md] {
  display: flex;
  flex-direction: column;
  gap: 0.8em;
}

[data-md] :where(h1, h2, h3, h4, h5, h6, p, ul, ol, blockquote, hr, pre) {
  margin: 0;
}

[data-md] :where(h1, h2, h3, h4, h5, h6) {
  line-height: 1.4;
}

[data-md] :where(ul, ol) {
  padding-left: 1.5em;
}

[data-md] blockquote {
  padding: 2px 0 2px 16px;
  border-left: 4px solid rgba(128, 128, 128, 0.4);
}

[data-md] hr {
  width: 100%;
  border: 0;
  border-top: 1px solid rgba(128, 128, 128, 0.5);
}

[data-md] :where(code) {
  padding: 0.1em 0.35em;
  border-radius: 4px;
  background: rgba(128, 128, 128, 0.16);
}

[data-md] pre {
  padding: 12px 16px;
  border-radius: 8px;
  background: rgba(128, 128, 128, 0.12);
  overflow-x: auto;
}

[data-md] pre code {
  padding: 0;
  background: none;
}`;
