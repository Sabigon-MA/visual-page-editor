// ページ（HTML ファイル）を、キャンバスやプレビューの iframe で表示する HTML にする。
// 元のファイルは変えず、表示用の写しに次の手を加える：
// - 各要素に data-pe="path" を付ける（画面の要素 → コードの位置の対応。CF-12：制作物は改変しない）
// - <link rel="stylesheet"> をプロジェクトの CSS の中身に置き換える（data-pe-file でどのファイルか分かるようにし、CSS だけの変更は中身の差し替えで済ませる）
// - 画像のパスを、素材の URL（blob:）に置き換える
// - 編集中は <script> を動かさない（プレビューでは動かす）
// - inert のときは onclick などの属性も外す（スクリプトを止めた枠で、ブラウザが毎回「Blocked script execution」を出さないように）
import { isCss, resolvePath } from './types';
import { parseHtml } from './html';

export interface RenderOptions {
  mode: 'edit' | 'preview' | 'thumb';
  assetUrl: (path: string) => string | null;
  css?: Record<string, string>; // CSS の中身を差し替える（エラーのある CSS の代わりに、最後に正しかった中身を使う）
  annotate?: boolean; // プレビューでも data-pe を付ける（Page Flow の遷移テストで、押した要素がどのリンクかを知るため）
  inert?: boolean; // スクリプトを止めた iframe で見せる（縮小表示・ページ詳細）。on〜 の属性を表示用の写しから外す（保存する HTML は変えない）
}

export interface Rendered {
  html: string;
  sheets: string[]; // このページが読み込む CSS（読み込む順）
}

interface Patch {
  start: number;
  end: number;
  text: string;
}

const NO_ANNOTATE = new Set(['script', 'style', 'template', 'noscript']);
const URL_ATTRS: Record<string, string[]> = { img: ['src'], source: ['src'], video: ['src', 'poster'], audio: ['src'], image: ['href'], use: ['href'] };

export function rewriteCssUrls(css: string, from: string, assetUrl: (path: string) => string | null): string {
  return css.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, (m, _q, url: string) => {
    const p = resolvePath(from, url.trim());
    const u = p ? assetUrl(p) : null;
    return u ? `url("${u}")` : m;
  });
}

export function renderPage(files: Record<string, string>, page: string, opts: RenderOptions): Rendered {
  const src = files[page] ?? '';
  const doc = parseHtml(src);
  const patches: Patch[] = [];
  const sheets: string[] = [];
  const cssOf = (f: string) => opts.css?.[f] ?? files[f] ?? '';

  for (const s of doc.stylesheets) {
    const f = resolvePath(page, s.href);
    if (!f || !isCss(f) || !(f in files)) continue;
    sheets.push(f);
    const css = rewriteCssUrls(cssOf(f), f, opts.assetUrl).replace(/<\/style/gi, '<\\/style');
    patches.push({ start: s.start, end: s.end, text: `<style data-pe-file="${f}">${css}</style>` });
  }
  for (const s of doc.scripts) {
    if (opts.mode !== 'preview') {
      patches.push({ start: s.start, end: s.end, text: '' });
      continue;
    }
    const f = s.src ? resolvePath(page, s.src) : null;
    if (f && f in files) {
      const isModule = /type\s*=\s*["']?module/i.test(src.slice(s.start, s.end));
      patches.push({ start: s.start, end: s.end, text: `<script${isModule ? ' type="module"' : ''} data-pe-src="${f}">${files[f].replace(/<\/script/gi, '<\\/script')}</script>` });
    }
  }
  for (const n of doc.all) {
    if (n.implied || n.start < 0) continue;
    if ((opts.mode === 'edit' || opts.annotate) && !NO_ANNOTATE.has(n.tag)) {
      const at = n.start + 1 + n.tag.length;
      patches.push({ start: at, end: at, text: ` data-pe="${n.path}"` });
    }
    for (const a of URL_ATTRS[n.tag] ?? []) {
      const loc = n.attrLoc[a];
      const p = n.attrs[a] ? resolvePath(page, n.attrs[a]) : null;
      const u = p ? opts.assetUrl(p) : null;
      if (loc && u) patches.push({ start: loc[0], end: loc[1], text: `${a}="${u}"` });
    }
    if (opts.inert && opts.mode !== 'preview') for (const a of Object.keys(n.attrs)) if (/^on/i.test(a) && n.attrLoc[a]) patches.push({ start: n.attrLoc[a][0], end: n.attrLoc[a][1], text: '' });
    const st = n.attrLoc.style;
    if (st && /url\(/.test(n.attrs.style ?? '')) {
      patches.push({ start: st[0], end: st[1], text: `style="${rewriteCssUrls(n.attrs.style, page, opts.assetUrl).replace(/"/g, '&quot;')}"` });
    }
  }
  // 編集中の見た目の調整（リンクを押しても移動しない・テキストのカーソルを出さない）
  const helper = opts.mode === 'edit'
    ? '<style data-pe-editor>html{scroll-behavior:auto!important}body{min-height:100vh}a,button,label,summary{cursor:default}[data-pe-editing]{cursor:text;outline:none}</style>'
    : opts.mode === 'thumb'
      ? '<style data-pe-editor>html,body{overflow:hidden!important}*{animation:none!important;transition:none!important}</style>'
      : '';
  if (helper) {
    const at = doc.head?.closeStart ?? doc.body?.start ?? 0;
    patches.push({ start: at, end: at, text: helper });
  }

  patches.sort((a, b) => b.start - a.start || b.end - a.end);
  let html = src;
  for (const p of patches) html = html.slice(0, p.start) + p.text + html.slice(p.end);
  return { html, sheets };
}
