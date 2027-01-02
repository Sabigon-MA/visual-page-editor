// 文章の書き方（UX-06）：「ふつう」（ページの上で直接入力）と「マークダウン」（右のパネルで、記号を使って書く）を切り替える。
// 選んだ書き方は、このブラウザに覚える。制作物には入らない
import { create } from 'zustand';
import { indentAt, indentUnit, parseCss } from '../../../doc/css';
import { canMd, fromMd, MD_CSS, toMd } from '../../../doc/markdown';
import type { HNode } from '../../../doc/html';
import { useStudio } from '../../../store/studio';
import { canEditPage, currentNode, mainSheet } from '../actions';
import { areaPathOf, elOf, isFreeEl, isFreshText, useFree } from '../Free/freeOps';

export type WriteMode = 'plain' | 'md';
const KEY = 'pageedit-write';
const saved = (): WriteMode => {
  try {
    return localStorage.getItem(KEY) === 'md' ? 'md' : 'plain';
  } catch {
    return 'plain';
  }
};

interface WriteState {
  mode: WriteMode;
  once: boolean; // 「マークダウン」の部品で置いたとき：次の 1 回だけ、マークダウンで書く
  path: string | null; // マークダウンで書いている要素
}
export const useWrite = create<WriteState>()(() => ({ mode: saved(), once: false, path: null }));

export function setWriteMode(mode: WriteMode) {
  useWrite.setState({ mode });
  try {
    localStorage.setItem(KEY, mode);
  } catch {
    /* 覚えられなくても、この画面の間は使える */
  }
}

const innerOf = (n: HNode, src: string) => src.slice(n.tagEnd, n.closeStart ?? n.tagEnd);

// この要素の文章を、マークダウンで書けるか。書けなければ、その理由
export function mdBlocked(path: string): string | null {
  const s = useStudio.getState();
  const n = currentNode(path);
  const el = elOf(path);
  if (!n || !el || n.closeStart === null) return 'この文章では使えません';
  if (!/^(h[1-6]|p)$/.test(n.tag) && n.attrs['data-md'] === undefined) return 'この文章では使えません';
  if (!isFreeEl(el)) return '「自由に置く」セクションの中の文章で使えます';
  return canMd(innerOf(n, s.project!.files[s.page])) ? null : '一部だけ見た目を変えた所やコードで足した所があり、マークダウンで書き直すと消えてしまいます';
}
// ダブルクリックした所の、マークダウンで書ける文章（まとまりの中の段落なら、まとまり全体）
export function mdPathOf(el: Element): string | null {
  for (let e: Element | null = el; e; e = e.parentElement) if (isFreeEl(e)) return mdBlocked(e.getAttribute('data-pe')!) ? null : e.getAttribute('data-pe');
  return null;
}

export function readMd(path: string): string {
  const s = useStudio.getState();
  const n = currentNode(path);
  if (!n) return '';
  const inner = innerOf(n, s.project!.files[s.page]);
  return useFree.getState().fresh === path && isFreshText(inner) ? '' : toMd(n.tag, inner);
}

export function openMd(path: string) {
  useStudio.getState().select([path]);
  useWrite.setState({ path, once: false });
}

// 書いたマークダウンを、ページに入れる。同じ key の間は、1 回の「元に戻す」にまとまる
export function writeMd(path: string, text: string, key: string, select: boolean): boolean {
  const s = useStudio.getState();
  const n = currentNode(path);
  if (!n || n.closeStart === null || !canEditPage()) return false;
  const src = s.project!.files[s.page];
  const r = fromMd(text, indentAt(src, n.start), indentUnit(src));
  if (!r) return false;
  const open = src.slice(n.start, n.tagEnd).replace(/^<[a-z0-9]+/i, `<${r.tag}`).replace(/\sdata-md(="[^"]*")?(?=[\s>])/i, '');
  const html = `${r.tag === 'div' ? open.replace(/>$/, ' data-md>') : open}${r.inner}</${r.tag}>`;
  if (html === src.slice(n.start, n.end)) return false;
  const files: Record<string, string> = { [s.page]: src.slice(0, n.start) + html + src.slice(n.end) };
  const sheet = mainSheet();
  const css = sheet ? s.project!.files[sheet] ?? '' : '';
  if (r.tag === 'div' && sheet && !/\[data-md\]\s*\{/.test(css) && !parseCss(css).error) files[sheet] = `${css.replace(/\s*$/, '')}${css.trim() ? '\n\n' : ''}${MD_CSS}\n`;
  s.applyFiles(files, { origin: 'canvas', key, label: '文章の書き換え', ...(select ? { select: [path] } : {}) });
  const free = useFree.getState();
  free.set({ autoFit: { area: areaPathOf(path), key }, ...(free.fresh === path ? { fresh: null } : {}) });
  return true;
}
