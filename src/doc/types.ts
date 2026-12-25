// 新しい編集基盤（設計書 v1.1）のプロジェクト。
// 元データは普通の Web サイトのファイル（index.html・css/style.css・script.js など）そのもので、
// キャンバスもコードエディタもこのファイルを読み書きする。専用の形式は持たない（P-04）。

export interface DocProject {
  version: 2;
  id: string;
  name: string;
  // テキストのファイル：パス（index.html, css/style.css）→ 中身
  files: Record<string, string>;
  // 画像などの素材：パス（images/room.webp）→ data URL。元に戻す／やり直すの履歴には入れない
  assets: Record<string, string>;
  meta: DocMeta;
}

// ファイルには書かない、作業のための情報（並び順・最後に開いていたページなど）
export interface DocMeta {
  createdAt: number;
  updatedAt: number;
  lastPage?: string; // 最後に編集していたページ（index.html など）
  pageOrder?: string[]; // ページの並び（なければファイル名順。index.html が先頭）
  // 素材の名前を変えたときに、元に戻すために残した古い名前 → 新しい名前（AS-05）。
  // 書き出しには入れず、開き直したときに不要なら整理する。古いデータには無い（無ければ空として扱う）
  retiredAssets?: Record<string, string>;
  // Map の作業情報（カードの配置・グループ・親子・メモ・構想ページ）。形は doc/map.ts の MapData。
  // 古いデータには無い（無ければ Map を開いたときに画面の中だけで初期状態を作る）。書き出しには入れない。
  // 新しい版で作られた・壊れた値でも消さないよう、ここでは中身を決めつけず、読むときに readMap で確かめる
  map?: unknown;
}

export const isHtml = (path: string) => /\.html?$/i.test(path);
export const isCss = (path: string) => /\.css$/i.test(path);
export const isJs = (path: string) => /\.m?js$/i.test(path);

// ページ（HTML ファイル）の並び。index.html を先頭にする
export function pageList(p: DocProject): string[] {
  const html = Object.keys(p.files).filter(isHtml);
  const order = p.meta.pageOrder ?? [];
  const rank = (f: string) => {
    const i = order.indexOf(f);
    if (i >= 0) return i;
    return f === 'index.html' ? -1 : order.length + 1;
  };
  return html.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

// ファイルの並び（フォルダごと、名前順）
export function fileList(p: DocProject): string[] {
  return Object.keys(p.files).sort((a, b) => {
    const da = a.includes('/') ? 1 : 0;
    const db = b.includes('/') ? 1 : 0;
    return da - db || a.localeCompare(b);
  });
}

// 相対パスを、プロジェクトのルートからのパスにする（css/style.css から ../images/a.png → images/a.png）
export function resolvePath(from: string, rel: string): string | null {
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rel)) return null; // http:, data:, mailto:, //cdn, #id
  const clean = rel.split(/[?#]/)[0];
  if (!clean) return null;
  const base = clean.startsWith('/') ? [] : from.split('/').slice(0, -1);
  for (const raw of clean.replace(/^\//, '').split('/')) {
    const part = decodePart(raw);
    if (part === '..') base.pop();
    else if (part !== '.' && part !== '') base.push(part);
  }
  return base.join('/');
}

// %20 などを元の文字に戻す（my%20room.png → my room.png）。戻せない書き方はそのまま
function decodePart(part: string): string {
  if (!part.includes('%')) return part;
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

// パスを、HTML の属性・srcset・CSS の url() にそのまま書ける形にする。
// 空白やカンマ・かっこは srcset や url() の区切りと間違われるので %20 などにする（日本語はそのまま）
export function urlPath(path: string): string {
  return path.replace(/[ ,()'"]/g, (c) => encodeURIComponent(c).replace(/[()'"]/g, (x) => `%${x.charCodeAt(0).toString(16).toUpperCase()}`));
}

// プロジェクトのルートからのパスを、from のファイルから見た相対パスにする
export function relativePath(from: string, to: string): string {
  const a = from.split('/').slice(0, -1);
  const b = to.split('/');
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill('..'), ...b.slice(i)].join('/');
}

// ページ名（<title> がなければファイル名）
export function pageLabel(p: DocProject, path: string): string {
  const m = /<title[^>]*>([^<]*)<\/title>/i.exec(p.files[path] ?? '');
  const t = m?.[1].trim();
  return t ? `${t.replace(/\s*[|｜–—-].*$/, '')}` : path;
}
