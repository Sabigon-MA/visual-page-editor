// Code Focus：コードのカーソル位置（選んでいる範囲）に対応する、画面上の要素を探す（CF-01〜CF-11）。
// HTML は要素そのもの、CSS はセレクターに当てはまる要素（変数なら、その変数を使っている要素）、
// JavaScript は querySelector('…') のように対応が分かる場合だけ。
import { lineOf, selectorForState, splitSelectors, type CssRule } from '../../doc/css';
import { nodeAt, nodeName } from '../../doc/html';
import { renderPage } from '../../doc/render';
import { isCss, isHtml, isJs, pageList, resolvePath } from '../../doc/types';
import { docOf, renderFiles, sheetOf, type StudioState } from '../../store/studio';

export interface FocusResult {
  elements: Element[];
  label: string; // .title · style.css 13行 · 3件
  note?: string; // この画面幅では効いていない など
  otherPages: { page: string; count: number }[]; // ほかのページで当てはまる数（CF-11）
  none?: string; // 対象がないときの理由（CF-09）
  otherPage?: string; // ほかのページの HTML を編集している
}

const parsedPages = new Map<string, Document>();
function pageDom(html: string): Document {
  let d = parsedPages.get(html);
  if (!d) {
    d = new DOMParser().parseFromString(html, 'text/html');
    if (parsedPages.size > 20) parsedPages.delete(parsedPages.keys().next().value as string);
    parsedPages.set(html, d);
  }
  return d;
}

// セレクターから、状態の疑似クラスと疑似要素を外す（.btn:hover::after → .btn）
function plainSelector(sel: string): string | null {
  const s = sel.replace(/::?(before|after|placeholder|marker|selection|first-line|first-letter)\b/g, '');
  for (const st of ['hover', 'active', 'focus'] as const) {
    const r = selectorForState(s, st);
    if (r?.stateful) return r.base;
  }
  return s.trim() || null;
}

function queryAll(doc: Document, sels: string[]): Element[] {
  const set = new Set<Element>();
  for (const sel of sels) {
    try {
      doc.querySelectorAll(sel).forEach((e) => {
        if (e.hasAttribute('data-pe') || doc.body?.contains(e)) set.add(e);
      });
    } catch {
      // 解釈できないセレクターは飛ばす
    }
  }
  return [...set];
}

export function computeFocus(s: StudioState, doc: Document | null, sheets: string[]): FocusResult | null {
  const c = s.cursor;
  const p = s.project;
  if (!c || !p || !doc || !s.codeOpen || !s.codeFocus) return null;
  const files = renderFiles(s);
  const src = files[c.file];
  if (src === undefined) return null;
  const empty = (none: string): FocusResult => ({ elements: [], label: '', otherPages: [], none });
  if (s.errors[c.file]) return empty('コードにエラーがあるため対応を表示できません（最後に正しかった画面を表示中）');

  if (isHtml(c.file)) {
    if (c.file !== s.page) return { elements: [], label: '', otherPages: [], otherPage: c.file };
    const n = nodeAt(docOf(src), c.offset);
    if (!n || n.tag === 'html' || n.tag === 'head') return empty('カーソルの位置に、画面に表示される要素はありません');
    const el = doc.querySelector(`[data-pe="${n.path}"]`);
    if (!el) return empty(`${nodeName(n)} は画面に表示されていません`);
    return { elements: [el], label: `${nodeName(n)} · ${c.file} ${lineOf(src, n.start)}行`, otherPages: [] };
  }

  let selectors: string[] = [];
  let label = '';
  let note: string | undefined;
  if (isCss(c.file)) {
    const sheet = sheetOf(src);
    const rule = sheet.rules.find((r) => r.selStart <= c.offset && c.offset <= r.close);
    if (!rule) return empty('カーソルの位置にルールがありません');
    const decl = rule.decls.find((d) => d.start <= c.offset && c.offset <= d.end);
    if (decl?.prop.startsWith('--')) {
      // 変数：その変数を使っているルールの要素
      const users: CssRule[] = [];
      for (const f of sheets) for (const r of sheetOf(files[f] ?? '').rules) if (r.decls.some((d) => d.value.includes(`var(${decl.prop}`))) users.push(r);
      selectors = users.flatMap((r) => splitSelectors(r.selector));
      label = `${decl.prop} · ${c.file} ${lineOf(src, decl.start)}行`;
    } else {
      selectors = splitSelectors(rule.selector);
      label = `${rule.selector} · ${c.file} ${lineOf(src, rule.selStart)}行`;
      if (rule.media && !doc.defaultView?.matchMedia(rule.media).matches) note = `この画面幅では効いていません（${rule.media}）`;
    }
    if (!sheets.includes(c.file)) note = `このページは ${c.file} を読み込んでいません`;
  } else if (isJs(c.file)) {
    const ls = src.lastIndexOf('\n', c.offset - 1) + 1;
    const le = src.indexOf('\n', c.offset);
    const line = src.slice(ls, le < 0 ? src.length : le);
    const m = /(?:querySelector(?:All)?|closest|matches)\(\s*(['"`])(.+?)\1/.exec(line) ?? /getElementById\(\s*(['"`])(.+?)\1/.exec(line);
    if (!m) return empty('この行は、画面の要素との対応が分かりません');
    selectors = /getElementById/.test(m[0]) ? [`#${m[2]}`] : [m[2]];
    label = `${m[2]} · ${c.file} ${lineOf(src, ls)}行`;
  } else return null;

  const plain = selectors.map(plainSelector).filter((x): x is string => !!x);
  const elements = queryAll(doc, plain);
  // ほかのページで当てはまる数（その CSS を読み込んでいるページだけ）
  const otherPages: { page: string; count: number }[] = [];
  for (const pg of pageList(p)) {
    if (pg === s.page) continue;
    const d = docOf(files[pg]);
    if (isCss(c.file) && !d.stylesheets.some((l) => resolvePath(pg, l.href) === c.file)) continue;
    if (isJs(c.file) && !d.scripts.some((l) => l.src && resolvePath(pg, l.src) === c.file)) continue;
    const dom = pageDom(renderPage(files, pg, { mode: 'thumb', assetUrl: () => null }).html);
    const n = queryAll(dom, plain).length;
    if (n) otherPages.push({ page: pg, count: n });
  }
  return {
    elements,
    label: `${label} · ${elements.length}件`,
    note,
    otherPages,
    none: elements.length ? undefined : '表示中のページに当てはまる要素がありません',
  };
}
