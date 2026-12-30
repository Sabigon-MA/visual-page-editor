// 新しい編集基盤の操作（キャンバス・レイヤー・ショートカットから共通に使う）
import { exportAssets, scanRefs, type RefScan } from '../../doc/assetRefs';
import { brokenAssets, decodeDataUrl, PROBLEM_LABEL } from '../../doc/assetCheck';
import { RECOVERY_FORMAT, RECOVERY_VERSION } from '../../doc/backup';
import { currentScan, historyScans, retiredOf } from './assetScan';
import { zipSync, strToU8 } from 'fflate';
import { saveAs } from 'file-saver';
import { parseCss } from '../../doc/css';
import { appendToHead, classList, escapeText, insertNode, moveNode, nodeHtml, removeNode, setAttr, setInner, type HNode } from '../../doc/html';
import { pageHtml } from '../../doc/samples';
import { isFreeArea } from '../../doc/free';
import { addRules, assetsUsed, cleanupRemoved, cloneFragment, makeCtx, missingAssets, placementClass, sigOf } from '../../doc/freeCopy';
import { missingCss, type Snippet } from '../../doc/snippets';
import { LAYOUT_FILE } from '../../doc/freeGrid';
import { writePress, type PressTo } from '../../doc/press';
import { isHtml, pageList, relativePath, resolvePath, type DocProject } from '../../doc/types';
import { dirOf, placeCopy, renameHref, type MapData } from '../../doc/map';
import { logActivity } from '../../store/docStorage';
import type { HistoryHead } from '../../history/types';
import { useHistoryView } from '../../store/historyView';
import { checkTab, loadPlanProject } from './History/planOps';
import { tabPlanOf } from '../../store/tabPlan';
import { blockedBy, docOf, pageDoc, useStudio } from '../../store/studio';
import { choiceDialog, promptDialog } from '../Dialog/confirm';
import { undoAction } from './undoToast';
import { toast } from '../common/Toast';
import { insertImages } from './imageOps';
import { gridAreaClass, gridDelete, newGridPage, pageUsesGrid } from './Free/gridOps';

const st = () => useStudio.getState();

// ページの HTML を書き換えられるか（コードにエラーがある間は、書きかけのコードを守るため画面からは書き換えない）
export function canEditPage(): boolean {
  const s = st();
  const e = blockedBy(s, s.page);
  if (e) {
    toast.warn(`${s.page} にエラーがあるため、画面からは変更できません。コードを直すと続けられます`);
    return false;
  }
  return true;
}

export function currentNode(path?: string): HNode | null {
  const s = st();
  const doc = pageDoc(s);
  const p = path ?? s.selected[0];
  return p ? doc?.byPath.get(p) ?? null : null;
}

// 足す場所の既定：選んでいる要素の後ろ。選んでいなければ <main>（なければ <body>）の最後
export function defaultTarget(): { parent: HNode; index: number } | null {
  const doc = pageDoc(st());
  if (!doc?.body) return null;
  const sel = currentNode();
  if (sel && sel.parent && sel !== doc.body) {
    // 自由配置のエリアの中の列の入れ物（PageEdit が作る div.pe-col）の中なら、入れ物ではなくエリアに足す
    const wrap = isFreeArea(sel.parent.parent) && classList(sel.parent).includes('pe-col') ? sel.parent : null;
    if (wrap) return { parent: wrap.parent!, index: wrap.parent!.children.indexOf(wrap) + 1 };
    return { parent: sel.parent, index: sel.parent.children.indexOf(sel) + 1 };
  }
  if (sel === doc.body) return { parent: doc.body, index: doc.body.children.length };
  const main = doc.body.children.find((c) => c.tag === 'main');
  const parent = main ?? doc.body;
  return { parent, index: parent.children.length };
}

// 案D-3 の自由配置のエリア（中の入れ物も）の中か。ここへは、配置を計算する操作（キャンバスの操作・自由配置の貼り付け）だけで入れる
export function inGridArea(n: HNode | null | undefined, files: Record<string, string>): boolean {
  for (let p = n ?? null; p; p = p.parent) if (gridAreaClass(p, files)) return true;
  return false;
}
const GRID_STOP = 'この自由に置けるセクションには、位置の決まっていないものは入れられません。';

// ページが読み込む最後の CSS（新しいルールはここに書く）
export function mainSheet(page?: string): string | null {
  const s = st();
  const p = page ?? s.page;
  const doc = docOf(s.project!.files[p]);
  for (let i = doc.stylesheets.length - 1; i >= 0; i--) {
    const f = resolvePath(p, doc.stylesheets[i].href);
    if (f && s.project!.files[f] !== undefined) return f;
  }
  return null;
}

export function insertSnippet(sn: Snippet, target = defaultTarget()) {
  if (target && inGridArea(target.parent, st().project!.files)) return void toast.warn(`追加を中止しました。${GRID_STOP}部品を足すのボタンを、セクションにドラッグしてください`);
  if (sn.pick === 'image') return void insertImages(target); // 画像はファイルを選んでから足す（IM-01・IM-02）
  if (!target || !canEditPage()) return;
  const s = st();
  const files: Record<string, string> = {};
  const r = insertNode(s.project!.files[s.page], target.parent, target.index, sn.html);
  if (!r) return;
  files[s.page] = r.html;
  if (sn.css) {
    let sheet = mainSheet();
    if (!sheet) {
      sheet = 'css/style.css';
      files[sheet] = s.project!.files[sheet] ?? '';
      files[s.page] = appendToHead(files[s.page], docOf(files[s.page]), '<link rel="stylesheet" href="css/style.css">');
    }
    const css = files[sheet] ?? s.project!.files[sheet];
    const add = missingCss(css, sn.css);
    if (add.trim() && !parseCss(css).error) files[sheet] = `${css.replace(/\s*$/, '')}${css.trim() ? '\n\n' : ''}${add}\n`;
  }
  // 足した要素を選ぶ（<head> に link を足した場合は位置がずれるので、もう一度探す）
  const offset = files[s.page] === r.html ? r.offset : findSameOffset(files[s.page], r.html, r.offset);
  s.applyFiles(files, { origin: 'canvas', select: { offset } });
  toast.ok(`${sn.name}を追加しました`);
}

function findSameOffset(next: string, prev: string, offset: number): number {
  return offset + (next.length - prev.length);
}

export function moveElement(path: string, parentPath: string, index: number) {
  if (!canEditPage()) return;
  const s = st();
  const doc = pageDoc(s);
  const n = doc?.byPath.get(path);
  const parent = doc?.byPath.get(parentPath);
  if (!n || !parent) return;
  // 案D-3 の自由配置のエリア（中の入れ物も）：HTML の順番は置いた位置で決まり、配置の CSS とそろっている。レイヤーからは並べ替えない
  if (inGridArea(n.parent, s.project!.files) || inGridArea(parent, s.project!.files)) return void toast.info('自由に置けるセクションの中の順番は、置いた位置で決まります。動かすときは、キャンバスでドラッグしてください');
  const r = moveNode(s.project!.files[s.page], n, parent, index);
  if (!r) return;
  s.applyFiles({ [s.page]: r.html }, { origin: 'canvas', select: { offset: r.offset } });
}

export function deleteSelected() {
  const s = st();
  if (!s.selected.length || !canEditPage()) return;
  const doc = pageDoc(s)!;
  let nodes = s.selected.map((p) => doc.byPath.get(p)).filter((n): n is HNode => !!n && n !== doc.body && !n.implied);
  if (!nodes.length) return;
  const count = nodes.length;
  // 案D-3 の自由配置のエリアの中の要素（入れ物の中も）：エリアの配置も一緒に計算し直す（1 回の操作。元に戻すと両方戻る）
  const files0 = s.project!.files;
  const gridOf = (n: HNode) => {
    const a = n.parent && classList(n.parent).includes('pe-col') ? n.parent.parent : n.parent;
    return a && gridAreaClass(a, files0) ? a : null;
  };
  const grid = new Map<string, string[]>();
  for (const n of nodes) {
    const a = gridOf(n);
    if (!a) continue;
    // 入れ物を選んで消したときは、中の要素を消す
    const targets = classList(n).includes('pe-col') ? n.children.map((c) => c.path) : [n.path];
    grid.set(a.path, [...(grid.get(a.path) ?? []), ...targets]);
  }
  let gfiles: Record<string, string> = {};
  if (grid.size) {
    let html = files0[s.page];
    for (const [area, paths] of grid) {
      const r = gridDelete(area, paths, false, html, gfiles);
      if (!r) return;
      gfiles = { ...gfiles, ...r.files };
      html = r.files[s.page] ?? html;
    }
    nodes = nodes.filter((n) => !gridOf(n));
    if (!nodes.length) {
      s.applyFiles(gfiles, { origin: 'canvas', select: [] });
      toast.ok(count > 1 ? `選んだ ${count} 個を削除しました` : '選んだものを削除しました', undoAction());
      return;
    }
  }
  // 後ろから消すと、前の要素の位置がずれない
  let html = gfiles[s.page] ?? s.project!.files[s.page];
  const docNow = docOf(html);
  nodes = nodes.map((n) => docNow.byPath.get(n.path)).filter((n): n is HNode => !!n);
  for (const n of [...nodes].sort((a, b) => b.start - a.start)) html = removeNode(html, n);
  // 自由配置の要素のために PageEdit が書いた CSS も一緒に片付ける（どこからも使われなくなったものだけ。手書きのルールは残す。元に戻すと両方戻る）
  const base = { ...s.project!.files, ...gfiles };
  const css = cleanupRemoved(base, { ...base, [s.page]: html }, nodes, s.page);
  s.applyFiles({ ...gfiles, [s.page]: html, ...css }, { origin: 'canvas', select: [] });
  toast.ok(count > 1 ? `選んだ ${count} 個を削除しました` : '選んだものを削除しました', undoAction());
}

// 貼り付ける先のページが読み込む CSS に写す（読み込んでいない CSS のルールは、そのページの最後の CSS へ）
export function sheetTarget(page: string, files: Record<string, string>): (file: string) => string {
  const doc = docOf(files[page] ?? '');
  const linked = doc.stylesheets.map((l) => resolvePath(page, l.href)).filter((f): f is string => !!f && files[f] !== undefined);
  const main = linked[linked.length - 1] ?? null;
  return (f) => (linked.includes(f) ? f : main ?? f);
}

// 写す要素が使う素材と、その中身を見分ける値（貼り付ける先に同じ素材があるか、あとで確かめる）
export function needOf(html: string, rootInFree: boolean, page: string, files: Record<string, string>, assets: Record<string, string>): Record<string, string> {
  const dry = cloneFragment({ html, rootInFree, src: { page, files }, dst: { page, files } });
  return Object.fromEntries(assetsUsed(html, page, dry.rules, assets).map((p) => [p, sigOf(assets[p])]));
}

// 要素を写す（複製・貼り付けで共通）。配置用のクラスには新しい名前、同じページの id は新しい id、ほかのページなら相対パスを合わせる
function cloneInto(c: Clip, page: string, parent: HNode, files: Record<string, string>) {
  const area = isFreeArea(parent) ? placementClass(makeCtx(files), parent, 'area') : null;
  const out = cloneFragment({ html: c.html, rootInFree: c.rootInFree, src: { page: c.page, files: c.files }, dst: { page, files }, area });
  return { html: out.html, css: addRules(files, out.rules, sheetTarget(page, files)) };
}

export function duplicateSelected() {
  const n = currentNode();
  if (!n || !n.parent || n.implied || !canEditPage()) return;
  const s = st();
  const files = s.project!.files;
  if (inGridArea(n.parent, files)) return toast.warn(`複製を中止しました。${GRID_STOP}`);
  const src = files[s.page];
  const c = cloneInto({ html: nodeHtml(src, n), rootInFree: isFreeArea(n.parent), page: s.page, files, need: {} }, s.page, n.parent, files);
  const r = insertNode(src, n.parent, n.parent.children.indexOf(n) + 1, c.html);
  if (r) s.applyFiles({ [s.page]: r.html, ...c.css }, { origin: 'canvas', select: { offset: r.offset } });
}

// コピーした要素（コピーした時点のファイルも覚えておく。あとで元を消しても、写すルールが残る）
interface Clip {
  html: string;
  rootInFree: boolean;
  page: string;
  files: Record<string, string>;
  need: Record<string, string>;
}
let clip: Clip | null = null;
export const clearClip = () => void (clip = null);
export const hasClip = () => !!clip;
export function copySelected() {
  const n = currentNode();
  if (!n || n.implied) return;
  const s = st();
  const files = s.project!.files;
  const html = nodeHtml(files[s.page], n);
  clip = { html, rootInFree: isFreeArea(n.parent), page: s.page, files, need: needOf(html, isFreeArea(n.parent), s.page, files, s.project!.assets) };
  navigator.clipboard?.writeText(html).catch(() => undefined);
  toast.ok('選んだものをコピーしました');
}

export function pasteElement() {
  if (!clip) return;
  const t = defaultTarget();
  if (!t || !canEditPage()) return;
  const s = st();
  // 素材：この制作物（制作案）にない、または中身が違うときは、何も貼り付けない
  const miss = missingAssets(clip.need, s.project!.assets);
  if (miss.length) return toast.warn(`貼り付けを中止しました。この制作物（制作案）に、同じ画像がありません：${miss.join('、')}`);
  const files = s.project!.files;
  if (inGridArea(t.parent, files)) return toast.warn(`貼り付けを中止しました。${GRID_STOP}セクションの外に貼り付けてください`);
  const c = cloneInto(clip, s.page, t.parent, files);
  const r = insertNode(files[s.page], t.parent, t.index, c.html);
  if (r) s.applyFiles({ [s.page]: r.html, ...c.css }, { origin: 'canvas', select: { offset: r.offset } });
}

export function selectParent() {
  const n = currentNode();
  // 自由配置のエリアの中の列の入れ物は選べない。エリアを選ぶ
  const p = n?.parent && isFreeArea(n.parent.parent) && classList(n.parent).includes('pe-col') ? n.parent.parent : n?.parent;
  if (p) st().select([p.path]);
}

// 直接入力した文字を書き込む（中の <br> や <strong> などはそのまま）。書いたら true
export function commitText(path: string, html: string, key?: string): boolean {
  const s = st();
  const n = currentNode(path);
  if (!n || !canEditPage()) return false;
  const clean = html
    .replace(/\s*data-pe(?:-editing)?="[^"]*"/g, '')
    .replace(/\s*contenteditable="[^"]*"/g, '')
    .replace(/<br\s*\/?>/gi, '<br>')
    .replace(/&nbsp;/g, ' ')
    .replace(/<div>(.*?)<\/div>/gi, '<br>$1');
  const cur = s.project!.files[s.page].slice(n.tagEnd, n.closeStart ?? n.tagEnd);
  if (cur.trim() === clean.trim()) return false;
  // 前後の改行と字下げは残す
  const lead = /^\s*/.exec(cur)![0];
  const tail = /\s*$/.exec(cur)![0];
  s.applyFiles({ [s.page]: setInner(s.project!.files[s.page], n, `${lead}${clean.trim()}${tail}`) }, { origin: 'canvas', select: [path], key });
  return true;
}

export function setAttribute(path: string, name: string, value: string | null, key?: string) {
  const n = currentNode(path);
  if (!n || !canEditPage()) return;
  const s = st();
  s.applyFiles({ [s.page]: setAttr(s.project!.files[s.page], n, name, value) }, { origin: 'canvas', key: key ?? `attr:${path}:${name}` });
}

// --- ページ ---

function slugify(name: string): string {
  const ascii = name.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  return ascii || 'page';
}

// 新しいページのファイル（まだ書かない）。今のページと同じ CSS を読み込む。
// 自由に置けるページから作るときは、新しいページも自由に置けるようにする（作ったページで、部品を置けないことがないように）
function newPageFiles(name: string, base: string): { file: string; files: Record<string, string> } {
  const s = st();
  const files = s.project!.files;
  let file = `${base}.html`;
  for (let i = 2; files[file] !== undefined; i++) file = `${base}-${i}.html`;
  const links = docOf(files[s.page]).stylesheets.map((l) => {
    const to = resolvePath(s.page, l.href);
    return `<link rel="stylesheet" href="${to ? relativePath(file, to) : l.href}">`;
  }).join('\n  ');
  const free = pageUsesGrid(s.page, files) && !s.errors[LAYOUT_FILE] ? newGridPage(files[LAYOUT_FILE], files, escapeText(name)) : null;
  const main = free?.main ?? `  <main class="section">\n    <h1>${escapeText(name)}</h1>\n  </main>`;
  const html = pageHtml(name, main).replace('<link rel="stylesheet" href="css/style.css">', () => links || '<link rel="stylesheet" href="css/style.css">');
  return { file, files: { [file]: html, ...(free ? { [LAYOUT_FILE]: free.css } : {}) } };
}

// ボタン・リンクの行き先を決める（UX-04）。入力が使えないときは理由を返す
export function setPress(path: string, to: PressTo): string | null {
  const s = st();
  const n = currentNode(path);
  if (!n || !canEditPage()) return null;
  const src = s.project!.files[s.page];
  const r = writePress(src, docOf(src), n, s.page, to);
  if ('why' in r) return r.why;
  s.applyFiles({ [s.page]: r.src }, { origin: 'canvas', select: [path], label: '押したときの動き' });
  return null;
}

// 新しいページを作って、ボタンの行き先にする（1 回の「元に戻す」で両方戻る）。今のページは開いたまま
export function pressNewPage(path: string, name: string): string | null {
  const s = st();
  const n = currentNode(path);
  const title = name.replace(/[<>]/g, '').trim();
  if (!n || !title || !canEditPage()) return null;
  const ascii = slugify(title);
  const { file, files } = newPageFiles(title, ascii === 'index' ? 'page' : ascii);
  const src = s.project!.files[s.page];
  const r = writePress(src, docOf(src), n, s.page, { kind: 'page', file });
  if ('why' in r) return null;
  s.applyFiles({ ...files, [s.page]: r.src }, { origin: 'page', order: [...pageList(s.project!), file], select: [path], label: `「${title}」ページの追加` });
  toast.ok(`「${title}」ページを作って、つなぎました`, { label: 'そのページを開く', run: () => st().setPage(file) });
  return file;
}

// 作ったファイル名を返す（やめたときは null）
// place：Map から追加するときの置き場所（ファイルと同じ 1 回の変更で Map 情報に書く。元に戻すと両方戻る）
export async function addPage(place?: { at: (file: string) => (m: MapData) => MapData; mapBase: MapData }): Promise<string | null> {
  const s = st();
  const name = await promptDialog({ title: '新しいページ', message: '名前は、あとで変えられます。', input: { label: 'ページの名前', value: '新しいページ' } });
  if (!name) return null;
  // 日本語の名前のときは page.html・page-2.html にする（英数字のファイル名を聞かない。あとで「ページ」の一覧から変えられる）
  const ascii = slugify(name);
  const base = ascii === 'index' ? 'page' : ascii;
  const { file, files: made } = newPageFiles(name, base);
  // ファイルと並び順を 1 回の変更にする（元に戻すと両方戻る）
  const order = [...pageList(s.project!), file];
  s.applyFiles(made, { origin: 'page', order, label: `${file} の追加`, ...(place ? { map: place.at(file), mapBase: place.mapBase } : {}) });
  if (st().workspace === 'editor') st().setPage(file);
  toast.ok(`「${name}」ページを作りました`);
  return file;
}

// 複製したファイル名を返す。Map 情報があれば、元のページの隣・同じグループ・同じ親に置く
export async function duplicatePage(page: string): Promise<string> {
  const s = st();
  const files = s.project!.files;
  const base = page.replace(/\.html?$/i, '');
  let file = `${base}-copy.html`;
  for (let i = 2; files[file] !== undefined; i++) file = `${base}-copy-${i}.html`;
  // 自由配置の配置用のクラスに新しい名前を付け、そのルールを写す（複製した側を動かしても、元のページは変わらない）
  const out = cloneFragment({ html: files[page], rootInFree: false, src: { page, files }, dst: { page: file, files }, pageCopy: true });
  const css = addRules(files, out.rules, (f) => f);
  s.applyFiles({ [file]: out.html, ...css }, { origin: 'page', map: (m) => placeCopy(m, page, file), label: `${page} の複製` });
  if (st().workspace === 'editor') st().setPage(file);
  toast.ok(`${file} を作りました`);
  return file;
}

// ページを指しているリンク（href="about.html"）の数
export function linksTo(p: DocProject, page: string): { file: string; count: number }[] {
  const out: { file: string; count: number }[] = [];
  for (const f of Object.keys(p.files).filter(isHtml)) {
    const doc = docOf(p.files[f]);
    const n = doc.all.filter((x) => x.tag === 'a' && x.attrs.href && resolvePath(f, x.attrs.href.split('#')[0] || f) === page && f !== page).length;
    if (n) out.push({ file: f, count: n });
  }
  return out;
}

export async function deletePage(page: string) {
  const s = st();
  const pages = pageList(s.project!);
  if (pages.length <= 1) {
    toast.warn('最後のページは削除できません');
    return;
  }
  const refs = linksTo(s.project!, page);
  const msg = refs.length ? `ほかのページから ${refs.reduce((a, r) => a + r.count, 0)} か所リンクされています（${refs.map((r) => r.file).join('、')}）。リンクはそのまま残り、つながらなくなります。` : 'このページを削除します。元に戻すこともできます。';
  const c = await choiceDialog({ title: `${page} を削除しますか？`, message: msg, ok: '削除', danger: true });
  if (c !== 'ok') return;
  if (s.page === page) st().setPage(pages.find((p) => p !== page)!);
  // Map の配置・所属・親子も一緒に外す（元に戻すと戻る）
  st().applyFiles({}, { origin: 'page', remove: [page], label: `${page} の削除` });
  toast.ok(`${page} を削除しました`, undoAction());
}

// ファイル名を変え、ほかのファイルからのリンク（href）も書き換える
// ページの名前（タブと検索結果に出る名前。<title>）を変える
export async function titlePage(page: string) {
  const s = st();
  const src = s.project!.files[page];
  if (s.errors[page]) return toast.warn(`${page} のコードに直す所があるため、名前を変えられません`);
  const doc = docOf(src);
  const name = (await promptDialog({ title: 'ページの名前', message: 'ブラウザのタブや検索結果に出る名前です。', input: { label: '名前', value: doc.title?.text ?? '' } }))?.trim();
  if (!name || name === doc.title?.text) return;
  if (st().project!.files[page] !== src) return;
  const html = doc.title ? src.slice(0, doc.title.innerStart) + escapeText(name) + src.slice(doc.title.innerEnd) : appendToHead(src, doc, `<title>${escapeText(name)}</title>`);
  st().applyFiles({ [page]: html }, { origin: 'page', label: 'ページの名前' });
}

export async function renamePage(page: string) {
  const s = st();
  const next = await promptDialog({ title: 'ファイル名を変える', message: 'ほかのページからのリンクも新しい名前に書き換えます。', input: { label: 'ファイル名', value: page } });
  if (!next || next === page) return;
  const file = /\.html?$/i.test(next) ? next : `${next}.html`;
  if (s.project!.files[file] !== undefined) {
    toast.warn(`${file} はすでにあります`);
    return;
  }
  // 別のフォルダへの移動は、ページの中の相対パス（CSS・画像・リンク）まで書き換える必要があり、今の仕組みでは安全にできない
  if (dirOf(file) !== dirOf(page)) {
    toast.warn('別のフォルダへの移動はまだできません。ページの中の CSS・画像・リンクの相対パスを安全に書き換えられないためです。同じフォルダの中で名前だけ変えてください');
    return;
  }
  const changes: Record<string, string> = {};
  for (const f of Object.keys(s.project!.files).filter(isHtml)) {
    let html = s.project!.files[f];
    const doc = docOf(html);
    const hits = doc.all.filter((x) => x.tag === 'a' && x.attrs.href && resolvePath(f, x.attrs.href) === page).sort((a, b) => b.start - a.start);
    // ?plan=summer や #price は残し、ファイル名の部分だけ書き換える
    for (const n of hits) html = setAttr(html, n, 'href', renameHref(n.attrs.href, file.split('/').pop()!));
    if (hits.length) changes[f] = html;
  }
  // リンクの書き換え・ファイル名・Map 情報・並び順を、1 回の変更にする（途中の状態は保存にも履歴にも残らない）
  st().renameFile(page, file, changes);
  toast.ok(`${file} に変えました${Object.keys(changes).length ? '（リンクも書き換えました）' : ''}`, undoAction());
}

// --- ファイル ---

export async function addFile() {
  const s = st();
  const name = await promptDialog({ title: '新しいファイル', message: 'CSS（css/extra.css）や JavaScript（js/main.js）を作れます。', input: { label: 'ファイル名', value: 'css/extra.css' } });
  if (!name) return;
  const file = name.trim().replace(/^\/+/, '');
  if (s.project!.files[file] !== undefined) {
    toast.warn(`${file} はすでにあります`);
    return;
  }
  s.applyFiles({ [file]: '' }, { origin: 'page' });
  st().openCode(file);
}

export async function deleteFile(file: string) {
  if (isHtml(file)) return deletePage(file);
  const c = await choiceDialog({ title: `${file} を削除しますか？`, message: 'このファイルを読み込んでいるページでは、読み込みが外れます。', ok: '削除', danger: true });
  if (c !== 'ok') return;
  st().applyFiles({}, { origin: 'page', remove: [file] });
  toast.ok(`${file} を削除しました`, undoAction());
}

// --- 書き出し ---

function zipProject(files: Record<string, string>, assets: Record<string, string>, names: string[]): { zip: Uint8Array; skipped: string[] } {
  const entries: Record<string, Uint8Array> = {};
  for (const [f, t] of Object.entries(files)) entries[f] = strToU8(t);
  const skipped: string[] = [];
  for (const f of names) {
    // 壊れている・空の素材は入れない（0 バイトのファイルを作らない）
    const b = decodeDataUrl(assets[f]);
    if (b) entries[f] = b;
    else skipped.push(f);
  }
  return { zip: zipSync(entries, { level: 6 }), skipped };
}

const fileName = (name: string) => name.replace(/[\\/:*?"<>|]/g, '_') || 'site';

export async function exportZip() {
  const p = st().project;
  if (!p) return;
  // 案が 2 つ以上あるときは、書き出す案を選ぶ（はじめはメインの案）。履歴のない制作物・案が 1 つだけのときは今のまま。
  // 先に、このタブの中身と案を確かめる（checkTab）。競合を検出済み・削除済み・履歴を読めない・案がずれているときは書き出さない（控えは書き出せる）
  const g = await checkTab();
  if (st().project?.id !== p.id) return;
  if (!g.ok) {
    toast.warn(g.reason, { label: 'バックアップを保存', run: () => void backupFromToast() });
    return;
  }
  const head = g.head;
  if (head && head.plans.filter((x) => !x.archived).length > 1) {
    useHistoryView.getState().set({ exportOpen: true });
    return;
  }
  const tp = head ? tabPlanOf(head) : null;
  const plan = head && tp ? head.plans.find((x) => x.id === tp.planId) : null;
  const suffix = head && plan && plan.id !== head.mainPlanId ? `-${plan.name}` : '';
  await exportProjectZip(p, { scan: currentScan()!, history: historyScans(), retired: retiredOf(), editing: true, suffix, missing: [] });
}

// お知らせの「控えを書き出す」（saveUi の説明つきの書き出しを使う。saveUi はこのファイルを読み込むので、遅れて読む）
async function backupFromToast() {
  const { backupWithNotice } = await import('./saveUi');
  await backupWithNotice();
}

const readyHead = (projectId: string): HistoryHead | null => {
  const h = useHistoryView.getState();
  return h.projectId === projectId && h.status === 'ready' ? h.head : null;
};

// 選んだ案を書き出す。編集中の案は画面の最新（保存していない変更も入る。J-16）、ほかの案はその案の保存した作業と素材だけ。
// ファイル名は、メインではない案のときだけ案の名前を足す（J-08）。履歴は入れない。書き出せたら null、できなければ理由
// どの中身がその案かを正しく決められないとき（ほかのタブで案が切り替わった）は、書き出さずに理由を返す
export async function exportPlan(planId: string): Promise<string | null> {
  const r = await loadPlanProject(planId);
  if (!r.ok) return r.gate ? r.reason : `この案の作業を読めないため、書き出していません（${r.reason}）`;
  const plan = r.head.plans.find((x) => x.id === planId)!;
  const suffix = planId === r.head.mainPlanId ? '' : `-${plan.name}`;
  if (r.editing) {
    await exportProjectZip(r.project, { scan: currentScan()!, history: historyScans(), retired: retiredOf(), editing: true, suffix, missing: [] });
    return null;
  }
  const keys = Object.keys(r.project.assets);
  await exportProjectZip(r.project, { scan: scanRefs(r.project.files, keys), history: r.history, retired: r.project.meta.retiredAssets ?? {}, editing: false, suffix, missing: r.missing });
  return null;
}

interface ZipSource {
  scan: RefScan;
  history: RefScan[];
  retired: Record<string, string>;
  editing: boolean; // 画面で編集している中身か（素材トレイで直せるか）
  suffix: string; // ファイル名に足す文字（案の名前）
  missing: string[]; // 画像のデータが見つからない素材（ほかの案のとき）
}

async function exportProjectZip(p: DocProject, src: ZipSource) {
  // 履歴にだけ残っている素材と、使っていない改名前の名前は入れない。参照不明・未使用の素材は外さない
  const keep = exportAssets(Object.keys(p.assets), src.scan, src.history, src.retired);
  // 壊れた素材があれば、書き出す前に知らせる（黙って抜け落ちたり 0 バイトになったりしないように）
  const broken = brokenAssets(p.assets);
  const bad = keep.filter((a) => broken[a]);
  if (bad.length || src.missing.length) {
    const lines = [...bad.map((a) => `・${a}：${PROBLEM_LABEL[broken[a]]}`), ...src.missing.map((a) => `・${a}：画像のデータが見つかりません`)];
    const n = bad.length + src.missing.length;
    const c = await choiceDialog({
      title: `壊れた画像が ${n} 件あります`,
      message: `${lines.slice(0, 5).join('\n')}${lines.length > 5 ? `\n・ほか ${lines.length - 5} 件` : ''}\n\nこのまま書き出すと、これらの画像は zip に入らず、書き出したページでは表示されません。${src.editing ? '画像置き場で「画像を選び直す」と直せます。' : 'この案に切り替えてから、画像置き場で直せます。'}`,
      ok: '壊れた画像を除いて書き出す',
      ...(src.editing && bad.length ? { alt: '画像置き場で直す' } : {}),
      cancel: 'やめる',
    });
    if (c === 'alt') {
      st().setLayout({ trayOpen: true });
      st().set({ trayAsset: bad[0] });
    }
    if (c !== 'ok' || st().project?.id !== p.id) return;
  }
  const { zip, skipped } = zipProject(p.files, p.assets, keep);
  const lost = skipped.length + src.missing.length;
  saveAs(new Blob([zip as BlobPart], { type: 'application/zip' }), `${fileName(p.name + src.suffix)}.zip`);
  logActivity({ kind: 'export', projectId: p.id, name: p.name, detail: `サイト一式（zip）${src.suffix ? `・${src.suffix.slice(1)}` : ''}` });
  toast[lost ? 'warn' : 'ok'](lost ? `完成サイトのZIPを書き出しました（壊れていて読めない画像 ${lost} 件は入れていません）` : '完成サイトのZIPを書き出しました');
}
// 控えに入れる復旧用の情報（サイトのファイルと名前がぶつからない場所に置く）
export { RECOVERY_FORMAT, RECOVERY_VERSION };
export function recoveryPath(p: DocProject): string {
  const taken = (dir: string) => Object.keys(p.files).concat(Object.keys(p.assets)).some((f) => f === dir || f.startsWith(`${dir}/`));
  let dir = '_pageedit-recovery';
  for (let i = 2; taken(dir); i++) dir = `_pageedit-recovery-${i}`;
  return `${dir}/recovery.json`;
}
// plan：編集中の案（履歴のある制作物のとき。J-08。任意の項目なので version は 1 のまま）
export function recoveryJson(p: DocProject, plan?: { id: string; name: string } | null): string {
  return JSON.stringify(
    {
      format: RECOVERY_FORMAT,
      version: RECOVERY_VERSION,
      note: 'PageEdit の編集用バックアップの復旧用の情報です（サイトには使いません）。PageEdit のホームの「バックアップから開く」で、新しい制作物として編集を再開できます。',
      project: { id: p.id, name: p.name },
      ...(plan ? { plan: { id: plan.id, name: plan.name } } : {}),
      exportedAt: new Date().toISOString(),
      pageOrder: pageList(p),
      lastPage: p.meta.lastPage ?? null,
      map: p.meta.map ?? null,
      // 任意の項目（K-03）。古い控えには無い
      createdAt: p.meta.createdAt,
      retiredAssets: p.meta.retiredAssets ?? {},
    },
    null,
    2,
  );
}

// 保存できないときの控え：今の編集内容（保存できていない最新の変更を含む）のファイルと、すべての素材をそのまま zip にする。
// Map の作業情報とページの並び順は、復旧用の情報（_pageedit-recovery/recovery.json）として入れる
export function exportBackup(kind: 'backup' | 'rescue' = 'rescue') {
  const p = st().project;
  if (!p) return;
  // 履歴のある制作物では、どの案の控えかを、ファイル名と recovery.json に入れる（J-08）。
  // 案は「このタブの中身の案」（最新の履歴の編集中の案ではない。ほかのタブで切り替わっていても、中身と食い違わせない）
  const head = readyHead(p.id);
  const plan = head ? head.plans.find((x) => x.id === tabPlanOf(head).planId) ?? null : null;
  const { zip, skipped } = zipProject({ ...p.files, [recoveryPath(p)]: recoveryJson(p, plan) }, p.assets, Object.keys(p.assets));
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}`;
  saveAs(new Blob([zip as BlobPart], { type: 'application/zip' }), `${fileName(plan ? `${p.name}-${plan.name}` : p.name)}-${kind === 'backup' ? '続きを編集用' : 'バックアップ'}-${stamp}.zip`);
  logActivity({ kind: 'export', projectId: p.id, name: p.name, detail: kind === 'backup' ? '編集用バックアップ（zip）' : '控え（zip）' });
  toast[skipped.length ? 'warn' : 'ok'](skipped.length ? `バックアップを保存しました。壊れていて読めない画像 ${skipped.length} 件（${skipped.slice(0, 2).join('、')}${skipped.length > 2 ? ' など' : ''}）は入っていません` : kind === 'backup' ? '続きを編集するためのZIPを書き出しました。ホームの「バックアップから開く」で読み込めます' : 'バックアップを zip で書き出しました');
}
