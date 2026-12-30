// Page Flow のリンク：HTML の <a> を 1 つずつ読み取る（正本は HTML の href。Map には持たない）。
// 同じページに同じ行き先・同じ文字のリンクがあっても、1 つずつ区別して書き換えられるようにする。
// 書き換えるときは、選んだときの開始タグと今の開始タグを照らし合わせ、確かに同じ要素だと分かったときだけ書く
import { escapeAttr, parseHtml, type HDoc, type HNode } from './html';
import { lineOf } from './css';
import { isHtml, relativePath, resolvePath } from './types';

export type LinkStatus = 'ok' | 'none' | 'broken' | 'check';
// page：サイトのページ　anchor：同じページの中の場所　file：PDF・画像などのファイル　external：外のサイト　mail：メール・電話
// none：href がない　empty：href=""　script：JavaScript で動く　other：そのほか（判断できない書き方）
export type LinkKind = 'page' | 'anchor' | 'file' | 'external' | 'mail' | 'none' | 'empty' | 'script' | 'other';

export const STATUS_LABEL: Record<LinkStatus, string> = { ok: '接続済み', none: '未接続', broken: 'リンク切れ', check: '要確認' };

export interface LinkItem {
  id: string; // `${file}#${i}`（ファイルの中のリンクの順番）。表示の選択に使う
  file: string;
  path: string; // 要素の道筋（data-pe と同じ）
  start: number;
  openTag: string; // 開始タグの文字（書き換える前に、同じ要素かを確かめる）
  editable: boolean; // Page Flow から href を書き換えてよいか（<a> だけ）
  href: string | null; // href の値（null = href 属性がない）
  text: string; // 表示の文字（画像だけなら「画像：説明」）
  nth: number; // 同じファイルで同じ文字のリンクの何番目か（0 から）
  image: boolean; // 画像を含む
  kind: LinkKind;
  status: LinkStatus;
  to: string | null; // 行き先のファイル（サイトの中のとき）
  hash: string; // # のあと（なければ ''）
  note: string; // 状態の説明
  line: number;
  section: string; // ページの中の場所（ナビ・フッター・見出し など）
}

export interface FlowTarget {
  file: string;
  start: number;
  openTag: string;
  text: string;
  nth: number;
}

const LANDMARK: Record<string, string> = { header: 'ヘッダー', nav: 'ナビ', footer: 'フッター', aside: 'サイド', main: 'メイン' };

// 要素の中の文字（タグを外し、空白をまとめる）
export function innerText(src: string, n: HNode): string {
  if (n.closeStart === null) return '';
  return decode(src.slice(n.tagEnd, n.closeStart).replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}
function decode(s: string): string {
  return s.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", nbsp: ' ' })[e] ?? _m);
}
function findDesc(n: HNode, f: (x: HNode) => boolean): HNode | null {
  for (const c of n.children) {
    if (f(c)) return c;
    const d = findDesc(c, f);
    if (d) return d;
  }
  return null;
}

export function labelOf(src: string, n: HNode): { text: string; image: boolean } {
  const img = findDesc(n, (x) => x.tag === 'img');
  const t = innerText(src, n);
  if (t) return { text: t, image: !!img };
  if (n.attrs['aria-label']) return { text: n.attrs['aria-label'], image: !!img };
  if (img) return { text: `画像：${img.attrs.alt || (img.attrs.src ?? '').split('/').pop() || '（説明なし）'}`, image: true };
  return { text: n.attrs.title || '（文字なし）', image: false };
}

// ページの中の場所：ヘッダー・ナビ・フッターなど。なければ、いちばん近い区切り（section）の見出し
export function sectionOf(src: string, n: HNode): string {
  for (let p = n.parent; p; p = p.parent) {
    if (LANDMARK[p.tag]) return LANDMARK[p.tag];
    if (p.tag === 'section' || p.tag === 'article') {
      const h = findDesc(p, (x) => /^h[1-4]$/.test(x.tag));
      if (h) return innerText(src, h).slice(0, 24) || '区切り';
      if (p.attrs['aria-label']) return p.attrs['aria-label'];
      if (p.attrs.id) return `#${p.attrs.id}`;
    }
  }
  return 'ページ本文';
}

const idsCache = new Map<string, Set<string>>();
function idsOf(src: string, docOf: (s: string) => HDoc): Set<string> {
  let s = idsCache.get(src);
  if (!s) {
    s = new Set(docOf(src).all.map((n) => n.attrs.id).filter((x): x is string => !!x));
    if (idsCache.size > 60) idsCache.delete(idsCache.keys().next().value as string);
    idsCache.set(src, s);
  }
  return s;
}

// onclick の中でページを移動していそうな書き方
const jsNav = (s: string) => /location|\.href|window\.open|navigate/i.test(s);

// #top は、id がなくてもページのいちばん上へ移る（HTML の決まり）
const isTop = (id: string) => id.toLowerCase() === 'top';

// href を読んで、行き先と状態を決める
export function classify(file: string, href: string | null, files: Record<string, string>, docOf: (s: string) => HDoc = parseHtml, assets: Record<string, unknown> = {}): Pick<LinkItem, 'kind' | 'status' | 'to' | 'hash' | 'note'> {
  if (href === null) return { kind: 'none', status: 'none', to: null, hash: '', note: 'href がありません（行き先が決まっていません）' };
  const h = href.trim();
  if (h === '') return { kind: 'empty', status: 'check', to: file, hash: '', note: 'href="" は今のページを開き直します。行き先の入れ忘れかもしれません' };
  if (/^javascript:/i.test(h)) return { kind: 'script', status: 'check', to: null, hash: '', note: 'JavaScript で動くリンクです（ページのつながりでは書き換えません）' };
  if (/\{\{|\$\{|<%/.test(h)) return { kind: 'other', status: 'check', to: null, hash: '', note: 'テンプレートの書き方を含むため、行き先を判断できません' };
  if (h === '#') return { kind: 'anchor', status: 'check', to: file, hash: '', note: '「#」だけのリンクです（ページの先頭へ。仮の行き先かもしれません）' };
  if (h.startsWith('#')) {
    const id = decodeURIComponent(h.slice(1));
    const ok = idsOf(files[file] ?? '', docOf).has(id) || isTop(id);
    return { kind: 'anchor', status: ok ? 'ok' : 'broken', to: file, hash: id, note: ok ? `このページの #${id} へ` : `このページに #${id} の場所がありません` };
  }
  if (/^(mailto|tel):/i.test(h)) return { kind: 'mail', status: 'ok', to: null, hash: '', note: h.toLowerCase().startsWith('mailto') ? 'メールのリンク' : '電話のリンク' };
  if (/^(https?:)?\/\//i.test(h)) return { kind: 'external', status: 'ok', to: null, hash: '', note: '外のサイトへのリンク（確かめません）' };
  if (/^[a-z][a-z0-9+.-]*:/i.test(h)) return { kind: 'other', status: 'check', to: null, hash: '', note: '判断できない書き方のリンクです' };
  let to = resolvePath(file, h);
  const hashAt = h.indexOf('#');
  const hash = hashAt >= 0 ? decodeURIComponent(h.slice(hashAt + 1)) : '';
  const pathPart = h.split(/[?#]/)[0];
  // rooms/ や ./ はフォルダの index.html
  if (to !== null && (pathPart.endsWith('/') || pathPart === '.' || pathPart === '') && files[to] === undefined) to = to ? `${to}/index.html` : 'index.html';
  if (to === null) return { kind: 'other', status: 'check', to: null, hash: '', note: '判断できない書き方のリンクです' };
  if (files[to] === undefined && files[`${to}/index.html`] !== undefined) to = `${to}/index.html`;
  if (isHtml(to)) {
    if (files[to] === undefined) return { kind: 'page', status: 'broken', to, hash, note: `${to} が見つかりません` };
    if (hash && !idsOf(files[to], docOf).has(hash) && !isTop(hash)) return { kind: 'page', status: 'broken', to, hash, note: `${to} に #${hash} の場所がありません` };
    return { kind: 'page', status: 'ok', to, hash, note: hash ? `${to} の #${hash} へ` : `${to} へ` };
  }
  if (files[to] !== undefined || to in assets) return { kind: 'file', status: 'ok', to, hash, note: `ファイル（${to}）を開きます` };
  return { kind: 'file', status: 'broken', to, hash, note: `${to} が見つかりません` };
}

// サイト全体のリンクを読み取る（ファイルの順・ファイルの中は文書の順）
export function readFlow(files: Record<string, string>, docOf: (s: string) => HDoc = parseHtml, assets: Record<string, unknown> = {}, pages?: string[]): LinkItem[] {
  const out: LinkItem[] = [];
  for (const file of pages ?? Object.keys(files).filter(isHtml)) {
    const src = files[file];
    if (src === undefined) continue;
    const doc = docOf(src);
    const seen = new Map<string, number>();
    let i = 0;
    for (const n of doc.all) {
      if (n.implied || n.start < 0) continue;
      const isA = n.tag === 'a';
      const js = !!n.attrs.onclick && jsNav(n.attrs.onclick);
      if (!isA && !js) continue;
      const { text, image } = labelOf(src, n);
      const nth = seen.get(text) ?? 0;
      seen.set(text, nth + 1);
      const href = isA && 'href' in n.attrs ? n.attrs.href : null;
      let c = classify(file, href, files, docOf, assets);
      if (js && (href === null || c.status !== 'ok')) c = { kind: 'script', status: 'check', to: null, hash: '', note: 'JavaScript（onclick）で移動します。ページのつながりでは書き換えません' };
      out.push({
        id: `${file}#${i++}`, file, path: n.path, start: n.start, openTag: src.slice(n.start, n.tagEnd), editable: isA && c.kind !== 'script',
        href, text, nth, image, ...c, line: lineOf(src, n.start), section: sectionOf(src, n),
      });
    }
  }
  return out;
}

export const targetOf = (l: LinkItem): FlowTarget => ({ file: l.file, start: l.start, openTag: l.openTag, text: l.text, nth: l.nth });

// 選んだときのリンクを、今の HTML の中で探す。同じ要素だと確かめられなければ null（書き換えない）
export function locate(src: string, t: FlowTarget, docOf: (s: string) => HDoc = parseHtml): HNode | null {
  const doc = docOf(src);
  const at = doc.all.find((n) => n.start === t.start);
  if (at && at.tag === 'a' && !at.implied && src.slice(at.start, at.tagEnd) === t.openTag) return at;
  // 位置がずれたとき：開始タグと文字が同じ <a> がちょうど 1 つなら、それとみなす
  const same = doc.all.filter((n) => n.tag === 'a' && !n.implied && src.slice(n.start, n.tagEnd) === t.openTag && labelOf(src, n).text === t.text);
  return same.length === 1 ? same[0] : null;
}

// href を書き換える（null なら href 属性だけを外す）。引用符の種類など、元の書き方をできるだけ残す
export function writeHref(src: string, n: HNode, href: string | null): string {
  const loc = n.attrLoc.href;
  if (href === null) {
    if (!loc) return src;
    // 属性の前の空白ごと外す（ほかの属性・改行の並びはそのまま）
    let s = loc[0];
    while (s > n.start && /\s/.test(src[s - 1])) s--;
    return src.slice(0, s) + src.slice(loc[1]);
  }
  if (loc) {
    const old = src.slice(loc[0], loc[1]);
    const m = /^(href\s*=\s*)(["']?)/i.exec(old);
    const q = m?.[2] || '"';
    const v = q === "'" ? href.replace(/&/g, '&amp;').replace(/'/g, '&#39;') : escapeAttr(href);
    return src.slice(0, loc[0]) + `${m?.[1] ?? 'href='}${q}${v}${q}` + src.slice(loc[1]);
  }
  // href がなかった：<a のすぐあとに足す（ほかの属性の並びはそのまま）
  const at = n.start + 2;
  return src.slice(0, at) + ` href="${escapeAttr(href)}"` + src.slice(at);
}

// from のページから to（サイトの中のファイル）へ行く href
export function hrefTo(from: string, to: string, hash = ''): string {
  const h = hash ? `#${encodeURI(hash)}` : '';
  if (to === from) return h || relativePath(from, to);
  return relativePath(from, to).replace(/ /g, '%20') + h;
}

// 行き先を別のページに変えたときの href。同じページを選び直したときは、?plan=… や #… を残す
// （同じページでページの中の場所だけ選び直したときは、?plan=… を残して # だけ替える）
export function nextHref(item: Pick<LinkItem, 'file' | 'href' | 'to'>, to: string, hash?: string): string {
  if (item.href && item.to === to) {
    if (hash === undefined) return item.href;
    return item.href.replace(/#.*$/, '') + `#${encodeURI(hash)}`;
  }
  return hrefTo(item.file, to, hash ?? '');
}

// ページの中の場所（# の候補）：id を持つ要素
export function anchorsOf(src: string, docOf: (s: string) => HDoc = parseHtml): { id: string; label: string }[] {
  const out: { id: string; label: string }[] = [];
  for (const n of docOf(src).all) {
    const id = n.attrs.id;
    if (!id || n.implied) continue;
    const h = /^h[1-6]$/.test(n.tag) ? n : findDesc(n, (x) => /^h[1-6]$/.test(x.tag));
    out.push({ id, label: (h ? innerText(src, h) : innerText(src, n)).slice(0, 30) || `<${n.tag}>` });
  }
  return out;
}
