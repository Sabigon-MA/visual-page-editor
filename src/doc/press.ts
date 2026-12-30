// 「押したら、どうする？」：ボタン・リンクの行き先を、ふだんの言葉で読み書きする（UX-04）。
// 書くのは今までと同じ href・target・id だけ（保存の形も、書き出す HTML の書き方も変えない）
import { innerText } from './links';
import { classList, setAttr, type HDoc, type HNode } from './html';
import { pageLabel, relativePath, resolvePath, type DocProject } from './types';

export type PressKind = 'none' | 'page' | 'place' | 'top' | 'web' | 'mail' | 'tel' | 'other';
export interface Press {
  kind: PressKind;
  value: string; // 行き先（ページのファイル・場所の id・アドレスの中身）
  label: string; // 画面に出す文
  broken?: boolean; // 行き先が見つからない
}

// ページの中の場所：大きなまとまり（セクション・ヘッダー・フッター）と、id の付いたもの
export interface Place {
  path: string;
  id: string | null;
  label: string;
}
const BLOCK = new Set(['section', 'header', 'footer', 'form', 'article']);
const headingIn = (n: HNode): HNode | null => {
  if (/^h[1-6]$/.test(n.tag)) return n;
  for (const c of n.children) {
    const h = headingIn(c);
    if (h) return h;
  }
  return null;
};
export function placesOf(src: string, doc: HDoc): Place[] {
  const out: Place[] = [];
  let n = 0;
  for (const x of doc.all) {
    if (x.implied) continue;
    const id = x.attrs.id || null;
    const top = BLOCK.has(x.tag) && (x.parent?.tag === 'main' || x.parent?.tag === 'body');
    if (top) n++;
    if (!top && !(id && inBody(x))) continue;
    const h = headingIn(x);
    const text = (h ? innerText(src, h) : x.tag === 'header' ? 'ヘッダー' : x.tag === 'footer' ? 'フッター' : innerText(src, x)).trim().replace(/\s+/g, ' ').slice(0, 24);
    out.push({ path: x.path, id, label: text || (top ? `${n}番目のセクション` : id!) });
  }
  return out;
}
const inBody = (n: HNode) => {
  for (let p = n.parent; p; p = p.parent) if (p.tag === 'body') return true;
  return false;
};

// 押せるもの（行き先を持てるもの）。フォームの送信ボタン（button）は、行き先を持たない
export const canPress = (n: HNode | null | undefined): boolean => n?.tag === 'a' && !n.implied;
export const isButtonLook = (n: HNode) => classList(n).some((c) => /btn|button/i.test(c) || c.startsWith('pe-'));

export function pressOf(n: HNode, p: DocProject, page: string, doc: HDoc): Press {
  const href = (n.attrs.href ?? '').trim();
  if (!href || href === '#') return { kind: 'none', value: '', label: 'まだ決まっていません' };
  if (/^mailto:/i.test(href)) {
    const v = href.slice(7).split('?')[0];
    return v ? { kind: 'mail', value: v, label: `${v} にメールを書く` } : { kind: 'none', value: '', label: 'まだ決まっていません' };
  }
  if (/^tel:/i.test(href)) {
    const v = href.slice(4);
    return v ? { kind: 'tel', value: v, label: `${v} に電話をかける` } : { kind: 'none', value: '', label: 'まだ決まっていません' };
  }
  if (/^(https?:)?\/\//i.test(href)) {
    const v = href.replace(/^(https?:)?\/\//i, '').replace(/\/$/, '');
    return v ? { kind: 'web', value: href, label: `${v} を開く` } : { kind: 'none', value: '', label: 'まだ決まっていません' };
  }
  const [path, rawHash = ''] = href.split('#');
  const to = path ? resolvePath(page, path) : page;
  if (to === page && rawHash) return placeOf(p, page, doc, rawHash);
  if (to && /\.html?$/i.test(to)) {
    const there = p.files[to] !== undefined;
    return { kind: 'page', value: to, label: there ? `「${pageLabel(p, to)}」ページを開く` : `ページ（${to}）が見つかりません`, broken: !there };
  }
  return { kind: 'other', value: href, label: href };
}
function placeOf(p: DocProject, page: string, doc: HDoc, rawHash: string): Press {
  let id = rawHash;
  try {
    id = decodeURIComponent(rawHash);
  } catch {
    /* 読めない書き方は、そのまま使う */
  }
  const at = placesOf(p.files[page] ?? '', doc).find((x) => x.id === id);
  if (at) return { kind: 'place', value: id, label: `「${at.label}」へ移動する` };
  if (id === 'top') return { kind: 'top', value: '', label: 'ページのいちばん上へ戻る' };
  return { kind: 'place', value: id, label: `移動先（${id}）が見つかりません`, broken: true };
}

export type PressTo = { kind: 'page'; file: string } | { kind: 'place'; path: string } | { kind: 'top' } | { kind: 'web' | 'mail' | 'tel'; text: string } | { kind: 'none' };

// 入力した文字を、行き先の書き方にする。使えないときは理由を返す
export function addressOf(kind: 'web' | 'mail' | 'tel', text: string): { href: string } | { why: string } {
  const half = text.trim().replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/　/g, ' ').trim();
  if (kind === 'web') {
    const v = half.replace(/^(https?:)?\/\//i, '');
    if (!/^[^\s/]+\.[^\s/.]{2,}(?:[/?#:]\S*)?$/.test(v)) return { why: 'サイトのアドレスを入れてください（例：instagram.com/my-shop）' };
    return { href: /^https?:\/\//i.test(half) ? half : `https://${v}` };
  }
  if (kind === 'mail') {
    const v = half.replace(/^mailto:/i, '');
    return /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/.test(v) ? { href: `mailto:${v}` } : { why: 'メールアドレスを入れてください（例：shop@example.com）' };
  }
  const v = half.replace(/^tel:/i, '').replace(/[()\s]/g, '').replace(/[‐‑–—ー−]/g, '-');
  return /^\+?[\d-]{6,}$/.test(v) && (v.match(/\d/g)?.length ?? 0) >= 6 ? { href: `tel:${v}` } : { why: '電話番号を入れてください（例：03-1234-5678）' };
}

// 行き先を書いた HTML を返す。ページの中の場所に id がなければ付ける（行き先と id は 1 回の変更にまとめる）
export function writePress(src: string, doc: HDoc, node: HNode, page: string, to: PressTo): { src: string } | { why: string } {
  let href = '#';
  let blank = false;
  const edits: { n: HNode; name: string; v: string | null }[] = [];
  if (to.kind === 'page') href = relativePath(page, to.file);
  else if (to.kind === 'top') href = '#top';
  else if (to.kind === 'place') {
    const t = doc.byPath.get(to.path);
    if (!t) return { why: 'その場所が見つかりません。選び直してください' };
    let id = t.attrs.id;
    if (!id) {
      const used = new Set(doc.all.map((x) => x.attrs.id).filter(Boolean));
      let i = 1;
      while (used.has(`section-${i}`)) i++;
      id = `section-${i}`;
      edits.push({ n: t, name: 'id', v: id });
    }
    href = `#${/[\s%"<>]/.test(id) ? encodeURIComponent(id) : id}`;
  } else if (to.kind !== 'none') {
    const a = addressOf(to.kind, to.text);
    if ('why' in a) return a;
    href = a.href;
    blank = to.kind === 'web';
  }
  // うしろのタグから書く（前のタグの位置がずれないように）。同じタグの中も、うしろの属性から書く
  const at = (n: HNode, name: string) => n.attrLoc[name]?.[0] ?? n.tagEnd;
  edits.push({ n: node, name: 'href', v: href }, { n: node, name: 'target', v: blank ? '_blank' : null });
  edits.sort((a, b) => b.n.start - a.n.start || at(b.n, b.name) - at(a.n, a.name));
  return { src: edits.reduce((s, e) => setAttr(s, e.n, e.name, e.v), src) };
}
