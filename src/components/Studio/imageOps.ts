// 画像の挿入・差し替え・背景（設計書 IM-01〜07）と、画像の見え方の調整（IM-08〜14）。
// 元の画像ファイルは取り込んだまま保ち（縮小や形式の変換はしない）、見え方は HTML と CSS だけで変える。
// 素材（assets）は元に戻す／やり直すの履歴に入れない。HTML・CSS の変更だけが1回の操作として残る。
import { brokenAssets, checkDataUrl } from '../../doc/assetCheck';
import { extOf, IMAGE_ACCEPT, IMAGE_TYPES, imgHtml, isImagePath, assetPath, LARGE_IMAGE_BYTES, sameAssets, SNIFF_BYTES, sniffImage } from '../../doc/images';
import { preferredAsset } from '../../doc/assetRefs';
import { currentScan, historyScans, retiredOf, statusOf } from './assetScan';
import { autoScope, originalRatio, removeStyle, setInline, setStyles, ownClass, classUsage, type Scope } from '../../doc/styleEdit';
import { appendToHead, insertNode, setAttr, type HNode } from '../../doc/html';
import { parseCss, splitSelectors } from '../../doc/css';
import { LAYOUT_FILE } from '../../doc/freeGrid';
import { isCss, isHtml, relativePath, resolvePath, urlPath } from '../../doc/types';
import { docOf, pageDoc, useStudio } from '../../store/studio';
import { toast } from '../common/Toast';
import { canEditPage, defaultTarget, mainSheet } from './actions';
import { traceOf } from './bridge';
import { effectiveScope, sharedInfo, styleContext } from './styleOps';

const st = () => useStudio.getState();

// 素材の場所の目印。書き込むファイルが決まってから、そのファイルからの相対パスに置き換える
// （CSS は css/style.css から ../images/a.jpg、HTML は index.html から images/a.jpg）
const TOKEN = (asset: string) => `__pe_asset__(${asset})`;
function resolveTokens(files: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [f, text] of Object.entries(files)) out[f] = text.replace(/__pe_asset__\(([^)]*)\)/g, (_, a: string) => (isCss(f) || isHtml(f) ? urlPath(relativePath(f, a)) : a));
  return out;
}

// --- 処理の途中で、別の制作物やページに移ったとき ---

// 処理を始めたときの編集の回。画像の読み込みを待つ間に制作物を開き直したり別の制作物に移ったりしたら、
// 結果をそちらに入れない（同じ制作物を開き直したときも、開き直す前の処理の結果は入れない）
export interface EditTicket {
  session: number;
  page: string;
  html: string | undefined;
}

export function editTicket(): EditTicket | null {
  const s = st();
  if (!s.project || s.hold) return null; // 案の切り替えなどの途中は、新しい読み込みを始めない
  return { session: s.saveSession, page: s.page, html: s.project.files[s.page] };
}

// 同じ回（同じ制作物を、開き直さずに編集している）か。案の切り替えの途中も違う回とみなす（読み込みの結果をどちらの案にも入れない）
export const sameSession = (t: EditTicket) => !!st().project && st().saveSession === t.session && !st().hold;
// 同じ回で、同じページの中身も変わっていないか（要素の場所を指す path がそのまま使えるか）
export const samePage = (t: EditTicket) => sameSession(t) && st().page === t.page && st().project!.files[t.page] === t.html;

// 読み込んでいる間にページが変わったとき：取り込んだ画像は素材トレイに入れたまま、ページには置かない
function notPlaced(t: EditTicket, paths: string[], imported: boolean) {
  if (!sameSession(t)) return;
  const what = st().page !== t.page ? '表示するページが変わった' : 'ページの中身が変わった';
  if (!imported) return void toast.warn(`${what}ため、画像を置くのをやめました。もう一度置いてください`);
  toast.warn(`読み込んでいる間に${what}ため、画像はページに置かず画像置き場に入れました`, {
    label: '画像置き場で見る',
    run: () => {
      if (!sameSession(t)) return stale();
      st().setLayout({ trayOpen: true });
      st().set({ trayAsset: paths[paths.length - 1] });
    },
  });
}

// 通知のボタンなどで、前の操作の続きを頼まれたが、制作物・ページ・対象が変わっていて続けられないとき
export function stale() {
  toast.warn('前の操作の続きは行えません（制作物・ページ・対象が変わったため）。もう一度操作してください');
}

// 通知の「選び直す」：押したときに、始めたときと同じ回（同じ制作物を開き直さずに編集中）でなければ何もしない
function retryAction(t: EditTicket | null, retry: () => void) {
  return { label: '選び直す', run: () => (t && sameSession(t) ? retry() : stale()) };
}

// --- ファイルの取り込み ---

export interface PickedImage {
  file: File;
  dataUrl: string;
  ext: string;
}

// パソコンから画像を選ぶ。やめたら空の配列（ページは変えない。IM-07）
export function pickImageFiles(multiple = false): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.multiple = multiple;
    let done = false;
    const finish = (files: File[]) => {
      if (done) return;
      done = true;
      resolve(files);
    };
    input.addEventListener('change', () => finish([...(input.files ?? [])]));
    input.addEventListener('cancel', () => finish([]));
    input.click();
  });
}

export function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error ?? new Error('読み込めませんでした'));
    r.readAsDataURL(file);
  });
}

function decodes(dataUrl: string): Promise<boolean> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(true);
    img.onerror = () => resolve(false);
    img.src = dataUrl;
  });
}

// 画像を読み込む。形式が違う・壊れているときは理由を返す（元の表示はそのまま）。
// 形式は名前や種類の表示ではなく、ファイルの中身で決める（名前が .png でも中身が JPEG なら jpg として扱う）
export async function readImage(file: File): Promise<PickedImage | string> {
  if (!extOf(file.type, file.name) && !file.type.startsWith('image/')) return `「${file.name}」は画像として使えない形式です（PNG・JPEG・GIF・WebP・SVG・AVIF が使えます）`;
  try {
    const ext = sniffImage(new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer()));
    if (!ext) return `「${file.name}」の中身は、使える画像の形式ではありません（PNG・JPEG・GIF・WebP・SVG・AVIF が使えます）。ファイルが壊れているかもしれません`;
    // データの種類（MIME）も中身に合わせる
    const read = await readAsDataUrl(file);
    const dataUrl = read.replace(/^data:[^,]*?(;base64)?,/, (_, b64: string | undefined) => `data:${IMAGE_TYPES[ext]}${b64 ?? ''},`);
    if (checkDataUrl(dataUrl) || !(await decodes(dataUrl))) return `「${file.name}」を画像として読み込めませんでした。ファイルが壊れているかもしれません`;
    return { file, dataUrl, ext };
  } catch {
    return `「${file.name}」を読み込めませんでした`;
  }
}

// 素材として取り込む（同じ中身がもうあれば、それを使う）。取り込んだ素材のパスを返す。
// 読み込んでいる間に別の制作物に移った・開き直したときは、何も入れずに null を返す
export async function importImages(files: File[], retry?: () => void, ticket: EditTicket | null = editTicket()): Promise<string[] | null> {
  const paths: string[] = [];
  for (const f of files) {
    if (!ticket || !sameSession(ticket)) return left(files);
    const r = await readImage(f);
    if (!sameSession(ticket)) return left(files);
    if (typeof r === 'string') {
      toast.warn(r, retry ? retryAction(ticket, retry) : undefined);
      continue;
    }
    const p = st().project!;
    // 同じ中身がもうあればそれを使う。名前を変える前の古い名前（履歴用に残しているもの）より、今の素材を優先する
    const same = preferredAsset(sameAssets(p.assets, r.dataUrl), currentScan()!, historyScans(), retiredOf());
    if (same) {
      paths.push(same);
      continue;
    }
    const path = assetPath([...Object.keys(p.assets), ...Object.keys(p.files)], f.name, r.ext);
    st().setAsset(path, r.dataUrl);
    paths.push(path);
    if (f.size > LARGE_IMAGE_BYTES) toast.warn(`「${f.name}」は ${(f.size / 1024 / 1024).toFixed(1)}MB あります。表示が遅くなることがあります（元のファイルのまま保存しています）`);
  }
  return paths;
}

function left(files: File[]): null {
  if (st().project) toast.warn(`読み込んでいる間に、制作物や案の切り替えがあったため、読み込み中だった画像（${files.map((f) => f.name).slice(0, 2).join('、')}${files.length > 2 ? ' など' : ''}）は追加していません`);
  return null;
}

// 素材として使える画像（パスの一覧）
export function imageAssets(): string[] {
  const p = st().project;
  if (!p) return [];
  // 改名前の名前（使っていないもの）は選ばせない（同じ画像が新しい名前である）
  const scan = currentScan()!;
  // データが壊れている素材も選ばせない（置いても表示されない）
  const broken = brokenAssets(p.assets);
  return Object.keys(p.assets).filter((a) => isImagePath(a) && statusOf(a, scan) !== 'retired' && !broken[a]).sort();
}

// 選ぶ画像：パソコンのファイル、またはプロジェクトにある素材のパス
export type ImageSource = File[] | string;

// 使う素材のパスと、パソコンから新しく取り込んだか。取りやめたときは null
async function toAssets(source: ImageSource | null, again: () => void, t: EditTicket): Promise<{ paths: string[]; imported: boolean } | null> {
  if (typeof source === 'string') return { paths: [source], imported: false };
  const files = source ?? (await pickImageFiles(true));
  if (!files.length) return null;
  const paths = await importImages(files, again, t);
  return paths?.length ? { paths, imported: true } : null;
}

// --- 挿入（IM-02・IM-03） ---

// 画像を足す。target がなければ、選んでいる要素の後ろ。足したら新しい画像を選ぶ
// prev：通知の「選び直す」からやり直すときの、最初の操作の回。ページとその中身が変わっていたら何もしない
export async function insertImages(target?: { parent: HNode; index: number } | null, source: ImageSource | null = null, prev?: EditTicket) {
  if (prev && !samePage(prev)) return stale();
  if (!canEditPage()) return;
  const t = editTicket();
  // 置く場所は、始めたときに決める（読み込んでいる間に選ぶ要素を変えても、最初の場所に置く）
  const start = target ?? defaultTarget();
  if (!t || !start) return;
  const at = { parent: start.parent.path, index: start.index };
  const got = await toAssets(source, () => insertImages(target, null, t), t);
  if (!got) return;
  if (!samePage(t)) return notPlaced(t, got.paths, got.imported);
  const paths = got.paths;
  const s = st();
  const parent = pageDoc(s)?.byPath.get(at.parent);
  if (!parent) return;
  const where = { parent, index: at.index };
  const html = paths.map((a) => imgHtml(urlPath(relativePath(s.page, a)), null)).join('\n');
  const r = insertNode(s.project!.files[s.page], where.parent, where.index, html);
  if (!r) return;
  const files: Record<string, string> = { [s.page]: r.html, ...imgBaseCss(r.html) };
  // <head> に link を足したときは、挿入した画像の位置がずれるので、ずれた分を足す
  const shift = files[s.page].length - r.html.length;
  s.applyFiles(files, { origin: 'canvas', select: { offset: r.offset + shift } });
  toast.ok(paths.length > 1 ? `画像を${paths.length}枚追加しました` : '画像を追加しました。内容を伝える画像なら、画像の説明を入れてください');
}

// 画像が入れた場所の幅からはみ出さないように、基本の指定（img { max-width: 100%; height: auto; }）がなければ足す
const IMG_BASE = 'img {\n  max-width: 100%;\n  height: auto;\n}';
function imgBaseCss(pageHtml: string): Record<string, string> {
  const s = st();
  const doc = docOf(pageHtml);
  const sheets = doc.stylesheets.map((l) => resolvePath(s.page, l.href)).filter((f): f is string => !!f && s.project!.files[f] !== undefined);
  for (const f of sheets) {
    if (parseCss(s.project!.files[f]).rules.some((r) => !r.media && splitSelectors(r.selector).some((x) => x.trim() === 'img'))) return {};
  }
  const sheet = mainSheet();
  if (!sheet) {
    const css = 'css/style.css';
    if (s.project!.files[css] !== undefined) return {};
    return { [css]: `${IMG_BASE}\n`, [s.page]: appendToHead(pageHtml, doc, '<link rel="stylesheet" href="css/style.css">') };
  }
  const css = s.project!.files[sheet];
  if (parseCss(css).error) return {};
  return { [sheet]: `${css.replace(/\s*$/, '')}${css.trim() ? '\n\n' : ''}${IMG_BASE}\n` };
}

// --- 差し替え（IM-04） ---

// 画像を別の画像に替える。大きさ・配置・リンク・代替テキストはそのまま
export async function replaceImage(path: string, source: ImageSource | null = null, prev?: EditTicket) {
  if (prev && !samePage(prev)) return stale();
  if (!canEditPage()) return;
  const t = editTicket();
  // 替える画像が、今のページにあるか
  if (!t || pageDoc(st())?.byPath.get(path)?.tag !== 'img') return prev ? stale() : undefined;
  const got = await toAssets(source, () => replaceImage(path, null, t), t);
  if (!got) return;
  // 読み込んでいる間にページが変わったら、同じ場所にある別の画像を替えてしまわないよう、置かない
  if (!samePage(t)) return notPlaced(t, got.paths, got.imported);
  const paths = got.paths;
  const s = st();
  const n = pageDoc(s)?.byPath.get(path);
  if (!n || n.tag !== 'img') return;
  const src = urlPath(relativePath(s.page, paths[0]));
  if (n.attrs.src === src) return;
  let html = setAttr(s.project!.files[s.page], n, 'src', src);
  // srcset があると src より優先されるので外す（別の画像の候補になってしまうため）
  for (const a of ['srcset', 'sizes']) {
    const m = docOf(html).byPath.get(path);
    if (m?.attrs[a] !== undefined) html = setAttr(html, m, a, null);
  }
  s.applyFiles({ [s.page]: html }, { origin: 'canvas', select: [path] });
  // 内容が変わったので、代替テキストを見直してもらう（装飾の画像は不要）
  s.set({ altReview: n.attrs.alt === '' ? null : path });
  toast.ok('画像を差し替えました');
}

// --- 背景（IM-05） ---

export const BG_TAGS = new Set(['section', 'div', 'header', 'footer', 'main', 'article', 'aside', 'figure', 'nav', 'li', 'a', 'body']);

export async function setBackground(path: string, source: ImageSource | null = null, prev?: EditTicket) {
  if (prev && !samePage(prev)) return stale();
  const ticket = editTicket();
  // 背景を付ける要素が、今のページにあるか
  const n = pageDoc(st())?.byPath.get(path);
  if (!ticket || !n || !BG_TAGS.has(n.tag)) return prev ? stale() : undefined;
  const got = await toAssets(source, () => setBackground(path, null, ticket), ticket);
  if (!got) return;
  if (!samePage(ticket)) return notPlaced(ticket, got.paths, got.imported);
  const paths = got.paths;
  const t = traceOf(path, st().styleState);
  const has = (p: string) => t?.trace.props.get(p)?.some((d) => d.status === 'applied') ?? false;
  const entries: [string, string][] = [['background-image', `url("${TOKEN(paths[0])}")`]];
  // 大きさと位置は、まだ決まっていなければ「全体を覆う・中央」にする（中の文字や要素はそのまま）
  if (!has('background-size')) entries.push(['background-size', 'cover']);
  if (!has('background-position')) entries.push(['background-position', 'center']);
  setStyleValues(path, entries, { key: `bg:${Date.now()}` });
  toast.ok('背景に画像を設定しました');
}

export function removeBackground(path: string) {
  resetStyles(path, ['background-image', 'background-size', 'background-position']);
}

// 要素に背景画像があるか（今の画面幅・状態で効いているもの）
export function backgroundOf(path: string): string | null {
  const t = traceOf(path, st().styleState);
  const v = t?.trace.props.get('background-image')?.find((d) => d.status === 'applied')?.value ?? null;
  return v && v !== 'none' ? v : null;
}

// --- 見え方の調整（CSS） ---

// いくつかの値をまとめて書く（1回の操作として履歴に残る。IM-14）
export function setStyleValues(path: string, entries: [string, string][], opts: { key?: string; scope?: Scope } = {}) {
  const ctx = styleContext(path);
  if (!ctx || !entries.length) return;
  const scope = opts.scope ?? effectiveScope(sharedInfo(path));
  const r = setStyles(ctx, entries, scope);
  const files = resolveTokens(r.files);
  if (!Object.keys(files).length) return;
  for (const f of Object.keys(files)) {
    if (st().errors[f]) {
      toast.warn(`${f} にエラーがあるため書き換えられません。コードを直すと続けられます`);
      return;
    }
  }
  st().applyFiles(files, { origin: 'canvas', key: opts.key ?? `styles:${path}:${entries.map((e) => e[0]).join(',')}` });
  st().set({ lastChange: null });
  if (r.at && st().codeOpen) st().revealAt(r.at.file, r.at.offset);
}

// この要素のために書いた値か（「この要素だけ」のクラスのルール・style 属性・当てはまる要素が1つだけのルール）
function ownDecl(path: string, d: { file: string | null; rule: { selector: string } | null }): boolean {
  if (d.file === null) return true;
  if (d.file === LAYOUT_FILE) return false; // 自由配置の配置の値は、ここでは消さない（消すと動かせなくなる）
  const n = pageDoc(st())?.byPath.get(path);
  if (!n) return false;
  const one = ownClass(n, classUsage(st().project!.files));
  if (one && d.rule && new RegExp(`\\.${one}(?![\\w-])`).test(d.rule.selector)) return true;
  const info = sharedInfo(path);
  // タグだけのルール（img など）や画像は、ほかの要素にも効くので、この要素のものとはみなさない
  return !!info && autoScope(info, n.tag) === 'shared' && !!d.rule && d.rule.selector === info.selector;
}

// 値を初期化できるか（今の画面幅・状態で、この要素の範囲で書いた値があるか）。共通のルールの値は「共通」のときだけ
export function resettable(path: string, prop: string): boolean {
  return resetTargets(path, [prop]).length > 0;
}

function resetTargets(path: string, props: string[]) {
  const s = st();
  const t = traceOf(path, s.styleState);
  if (!t) return [];
  const media = styleContext(path)?.media ?? null;
  const shared = effectiveScope(sharedInfo(path)) === 'shared';
  const norm = (m: string | null) => (m ?? '').replace(/\s+/g, ' ').trim();
  const out: { file: string | null; decl: NonNullable<ReturnType<typeof t.trace.props.get>>[number] }[] = [];
  for (const p of props) {
    const d = t.trace.props.get(p)?.find((x) => x.status === 'applied');
    if (!d || norm(d.media) !== norm(media) || d.stateful !== (s.styleState !== 'default')) continue;
    if (!shared && !ownDecl(path, d)) continue;
    out.push({ file: d.file, decl: d });
  }
  return out;
}

// 値を消して、元（ほかのルールや画像そのもの）の見え方に戻す。ほかの使用箇所は変えない（IM-14）
export function resetStyles(path: string, props: string[]) {
  const targets = resetTargets(path, props);
  if (!targets.length) return;
  const s = st();
  let files: Record<string, string> = { ...s.project!.files };
  const changed = new Set<string>();
  // 後ろにある宣言から消す（前の宣言の位置がずれないように）
  const sorted = [...targets].sort((a, b) => b.decl.decl.start - a.decl.decl.start);
  for (const t of sorted) {
    if (t.file === null) {
      const n = docOf(files[s.page]).byPath.get(path);
      if (!n) continue;
      files = { ...files, [s.page]: setInline(files[s.page], n, t.decl.prop, null) };
      changed.add(s.page);
    } else {
      files = { ...files, ...removeStyle(files, t.file, t.decl.decl) };
      changed.add(t.file);
    }
  }
  s.applyFiles(Object.fromEntries([...changed].map((f) => [f, files[f]])), { origin: 'canvas' });
}

// 元の縦横比に戻す。共通の定義で比率が決まっていても、この画像だけ戻す（ほかの画像はそのまま）
export function setOriginalRatio(path: string) {
  const ctx = styleContext(path);
  if (!ctx) return;
  const r = originalRatio(ctx, (d) => ownDecl(path, d));
  if (!Object.keys(r.files).length) return;
  for (const f of Object.keys(r.files)) {
    if (st().errors[f]) {
      toast.warn(`${f} にエラーがあるため書き換えられません。コードを直すと続けられます`);
      return;
    }
  }
  st().applyFiles(r.files, { origin: 'canvas', key: `ratio:${Date.now()}` });
  if (r.at && st().codeOpen) st().revealAt(r.at.file, r.at.offset);
}

// 貼り付けた・ドロップしたデータから画像ファイルを取り出す
export function imageFilesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  return [...data.files].filter((f) => f.type.startsWith('image/') || !!extOf(f.type, f.name));
}

export function hasFiles(data: DataTransfer | null): boolean {
  return !!data && [...data.types].includes('Files');
}
