// Components：制作物の HTML・CSS から「部品候補」と「共通スタイル」を読み取る（読むだけで、何も書き換えない）。
// - 部品候補：同じタグ・同じクラスの組み合わせの要素が 2 か所以上あるもの（ヘッダー・ナビ・フッター・サイドはクラスがなくても）。
//   ふつうの HTML には「同じ部品から作った」という情報がないため、同じ部品だとは決めない（候補として見せる）
// - 共通スタイル：CSS で定義しているクラス。そのクラスを使う要素のうち、その CSS を読み込むページのものを数える
// - 参照不明：JavaScript が中身を入れる・クラスを付けるかもしれず、使われ方を確かめられないもの。未使用とは分けて扱う。
//   目安：JavaScript（.js のファイルと <script> の中）にクラス名・id が出てくるもの（推測。外れることがある）
import { lineOf, parseCss, type CssSheet } from './css';
import { classList, parseHtml, type HDoc, type HNode } from './html';
import { labelOf, sectionOf } from './links';
import { isCss, isJs, resolvePath } from './types';

export type CompKind = 'part' | 'style';
export type CompType = 'header' | 'nav' | 'footer' | 'aside' | 'button' | 'card' | 'list' | 'form' | 'media' | 'block' | 'style';
export type CompStatus = 'used' | 'unused' | 'unknown';

export const KIND_LABEL: Record<CompKind, string> = { part: '部品候補', style: '共通スタイル' };
export const TYPE_LABEL: Record<CompType, string> = {
  header: 'ヘッダー',
  nav: 'ナビゲーション',
  footer: 'フッター',
  aside: 'サイド',
  button: 'ボタン',
  card: 'カード',
  list: 'リスト',
  form: 'フォーム',
  media: '画像・図',
  block: 'まとまり',
  style: 'CSS のクラス',
};
export const STATUS_TEXT: Record<CompStatus, string> = { used: '使用中', unused: '未使用', unknown: '参照不明' };

// 使用箇所（ページの中の 1 つの要素）
export interface CompUse {
  id: string; // `${file}#${path}`
  file: string;
  path: string; // 表示（data-pe）と同じ道筋
  start: number;
  tagEnd: number;
  end: number;
  line: number;
  endLine: number;
  label: string; // 中の文字など（見分ける手がかり）
  section: string; // ページの中の場所
  unknown: boolean; // 中身が空で、クラス名か id が JavaScript に出てくる（JavaScript で中身を入れているかもしれない）
}

// 関連する CSS のルール
export interface CssRef {
  file: string;
  selector: string;
  start: number; // セレクターの先頭
  end: number; // } の直後
  line: number;
  endLine: number;
}

export interface CompItem {
  key: string; // 'p:div.room-card'・'s:.btn'
  kind: CompKind;
  type: CompType;
  name: string;
  sig: string; // 見分けに使った手がかり（div.room-card・.btn）
  tag: string | null;
  classes: string[];
  uses: CompUse[];
  pages: string[]; // 使用ページ（ページの並び順）
  unknown: number; // 参照不明の使用箇所の数
  status: CompStatus;
  reason: string; // 判定の根拠（平易な説明）
  css: CssRef[];
}

export interface CompData {
  items: CompItem[];
  byKey: Map<string, CompItem>;
  scripts: boolean; // 制作物に JavaScript がある（未使用と言い切れない）
}

const BLOCK = new Set(['header', 'nav', 'footer', 'aside', 'section', 'article', 'div', 'ul', 'ol', 'li', 'form', 'figure', 'a', 'button', 'table']);
const LANDMARKS = new Set(['header', 'nav', 'footer', 'aside']);
const CLASS_RE = /\.(-?[_a-zA-Z\u00a0-\uffff][\w\u00a0-\uffff-]*)/g;

function typeOf(n: HNode, cls: string[]): CompType {
  if (LANDMARKS.has(n.tag)) return n.tag as CompType;
  const c = cls.join(' ');
  if (n.tag === 'button' || (n.tag === 'a' && /btn|button/i.test(c))) return 'button';
  if (/card/i.test(c) || n.tag === 'article') return 'card';
  if (n.tag === 'form') return 'form';
  if (n.tag === 'ul' || n.tag === 'ol' || n.tag === 'li') return 'list';
  if (n.tag === 'figure' || /banner|hero|media|image|img|photo/i.test(c)) return 'media';
  return 'block';
}

const sigOf = (n: HNode, cls: string[]) => n.tag + [...cls].sort().map((c) => `.${c}`).join('');

// JavaScript の中に、この名前が単語として出てくるか（"news"・'.news'・#news など）
const inScript = (js: string, name: string) => !!js && new RegExp(`(^|[^\\w-])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w-])`).test(js);

function useOf(file: string, src: string, n: HNode, js: string): CompUse {
  const label = labelOf(src, n).text;
  return {
    id: `${file}#${n.path}`,
    file,
    path: n.path,
    start: n.start,
    tagEnd: n.tagEnd,
    end: n.end,
    line: lineOf(src, n.start),
    endLine: lineOf(src, Math.max(n.start, n.end - 1)),
    label: label.length > 40 ? `${label.slice(0, 39)}…` : label,
    section: sectionOf(src, n),
    unknown: !n.children.length && !n.hasText && [...classList(n), n.attrs.id ?? ''].some((x) => x && inScript(js, x)),
  };
}

// セレクターの中に、このタグ名が型セレクターとして出てくるか（header {…}・nav a {…} など）
const hasTag = (sel: string, tag: string) => new RegExp(`(^|[\\s>+~,(])${tag}(?=$|[\\s.#:\\[>+~,)])`, 'i').test(sel);

export function readComponents(files: Record<string, string>, pages: string[], docOf: (s: string) => HDoc = parseHtml, sheetOf: (s: string) => CssSheet = parseCss): CompData {
  const cssFiles = Object.keys(files).filter(isCss);
  const sheets = new Map(cssFiles.map((f) => [f, sheetOf(files[f])]));
  const jsFiles = Object.keys(files).some(isJs);
  // ページごと：読み込む CSS と、スクリプトの有無
  const pageCss = new Map<string, Set<string>>();
  const inline: string[] = [];
  const docs = new Map<string, HDoc>();
  for (const p of pages) {
    const doc = docOf(files[p] ?? '');
    docs.set(p, doc);
    pageCss.set(p, new Set(doc.stylesheets.map((s) => resolvePath(p, s.href)).filter((f): f is string => !!f && sheets.has(f))));
    const src = files[p] ?? '';
    for (const sc of doc.scripts) if (!sc.src) inline.push(src.slice(sc.start, sc.end).replace(/^<script[^>]*>|<\/script>$/gi, ''));
  }
  // 制作物の JavaScript（.js のファイルと、ページの中の <script>）。名前が出てくるかの目安に使う
  const js = [...Object.keys(files).filter(isJs).map((f) => files[f]), ...inline].join('\n');
  const scripts = jsFiles || inline.length > 0 || [...docs.values()].some((d) => d.scripts.length > 0);

  // CSS：クラスごとの定義（ルール）
  const classDefs = new Map<string, CssRef[]>();
  const refOf = (file: string, r: { selector: string; selStart: number; close: number }): CssRef => {
    const src = files[file];
    return { file, selector: r.selector, start: r.selStart, end: r.close + 1, line: lineOf(src, r.selStart), endLine: lineOf(src, r.close) };
  };
  for (const [file, sh] of sheets) {
    for (const r of sh.rules) {
      const seen = new Set<string>();
      for (const m of r.selector.matchAll(CLASS_RE)) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        classDefs.set(m[1], [...(classDefs.get(m[1]) ?? []), refOf(file, r)]);
      }
    }
  }

  // HTML：要素をたどって、部品候補の手がかりごと・クラスごとに集める
  const groups = new Map<string, { n: HNode; file: string; use: CompUse; cls: string[] }[]>();
  const byClass = new Map<string, CompUse[]>();
  const ownerOf = new Map<string, string>(); // 要素（use.id）→ 部品候補の手がかり
  for (const p of pages) {
    const doc = docs.get(p)!;
    const src = files[p] ?? '';
    for (const n of doc.all) {
      if (n.implied) continue;
      const cls = classList(n);
      let use: CompUse | null = null;
      for (const c of new Set(cls)) {
        const defs = classDefs.get(c);
        if (!defs || !defs.some((d) => pageCss.get(p)!.has(d.file))) continue;
        use ??= useOf(p, src, n, js);
        byClass.set(c, [...(byClass.get(c) ?? []), use]);
      }
      if (!BLOCK.has(n.tag) || (!cls.length && !LANDMARKS.has(n.tag))) continue;
      use ??= useOf(p, src, n, js);
      const sig = sigOf(n, cls);
      groups.set(sig, [...(groups.get(sig) ?? []), { n, file: p, use, cls }]);
    }
  }
  const cand = new Map([...groups].filter(([, g]) => g.length >= 2));
  for (const [sig, g] of cand) for (const x of g) ownerOf.set(x.use.id, sig);
  // 部品の中の小さな部分（親の部品候補と同じ数だけ、必ずその中に出てくるもの）は出さない。ヘッダーなどの目印は残す
  for (const [sig, g] of [...cand]) {
    if (LANDMARKS.has(g[0].n.tag)) continue;
    const parents = new Set<string>();
    for (const x of g) {
      let owner: string | undefined;
      for (let a = x.n.parent; a && !owner; a = a.parent) owner = ownerOf.get(`${x.file}#${a.path}`);
      parents.add(owner ?? '');
    }
    const [only] = parents;
    if (parents.size === 1 && only && cand.get(only)?.length === g.length) cand.delete(sig);
  }

  const order = new Map(pages.map((p, i) => [p, i]));
  const pagesOf = (uses: CompUse[]) => [...new Set(uses.map((u) => u.file))].sort((a, b) => order.get(a)! - order.get(b)!);
  const items: CompItem[] = [];
  for (const [sig, g] of cand) {
    const { n, cls } = g[0];
    const uses = g.map((x) => x.use);
    const type = typeOf(n, cls);
    const usedFiles = new Set(uses.map((u) => u.file));
    const linked = new Set([...usedFiles].flatMap((p) => [...pageCss.get(p)!]));
    const css = [...sheets].filter(([f]) => linked.has(f)).flatMap(([f, sh]) =>
      sh.rules.filter((r) => cls.some((c) => [...r.selector.matchAll(CLASS_RE)].some((m) => m[1] === c)) || (LANDMARKS.has(n.tag) && hasTag(r.selector, n.tag))).map((r) => refOf(f, r)),
    );
    const unknown = uses.filter((u) => u.unknown).length;
    const pg = pagesOf(uses);
    items.push({
      key: `p:${sig}`,
      kind: 'part',
      type,
      name: cls.length ? cls.join(' ') : TYPE_LABEL[type],
      sig,
      tag: n.tag,
      classes: cls,
      uses,
      pages: pg,
      unknown,
      status: 'used',
      reason: `同じタグとクラス（${sig}）の要素が ${pg.length} ページ・${uses.length} か所にあります。同じ部品から作られたかは HTML からは分からないため、「部品候補」として示しています${unknown ? `。うち ${unknown} か所は中身が空で、JavaScript に名前が出てくるため、JavaScript で中身を入れているかもしれません（参照不明）` : ''}`,
      css,
    });
  }
  for (const [c, defs] of [...classDefs].sort((a, b) => a[0].localeCompare(b[0]))) {
    const uses = byClass.get(c) ?? [];
    const status: CompStatus = uses.length ? 'used' : inScript(js, c) ? 'unknown' : 'unused';
    const pg = pagesOf(uses);
    items.push({
      key: `s:.${c}`,
      kind: 'style',
      type: 'style',
      name: `.${c}`,
      sig: `.${c}`,
      tag: null,
      classes: [c],
      uses,
      pages: pg,
      unknown: uses.filter((u) => u.unknown).length,
      status,
      reason: uses.length
        ? `CSS のクラス .${c} を、${pg.length} ページ・${uses.length} か所の要素が使っています（その CSS を読み込むページだけを数えています）`
        : status === 'unknown'
          ? `HTML には .${c} を使う要素がありません。ただし JavaScript に「${c}」の名前が出てくるため、あとからクラスが付くかもしれず、使われていないとは言い切れません（参照不明）`
          : `HTML には .${c} を使う要素がなく、JavaScript にも名前が見つかりません（未使用）${scripts ? '。JavaScript で名前を組み立てて使う場合は見つけられません' : ''}。自動では消しません`,
      css: defs,
    });
  }
  return { items, byKey: new Map(items.map((x) => [x.key, x])), scripts };
}

// 検索：名前・クラス名・タグ・種類の名前
export function matchesComp(c: CompItem, q: string): boolean {
  const s = q.trim().toLowerCase().replace(/^\./, '');
  if (!s) return true;
  return [c.name, c.sig, TYPE_LABEL[c.type], KIND_LABEL[c.kind], ...c.classes].some((x) => x.toLowerCase().includes(s));
}
