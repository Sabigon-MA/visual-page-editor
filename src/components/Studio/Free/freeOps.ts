// 自由配置（UX-02）の操作。キャンバスの表示（iframe の DOM）で位置を測り、HTML と CSS に書く。
// 1 回の操作（ドラッグ・揃える・矢印の連続など）は、1 回の applyFiles にまとめる（元に戻すと 1 回で戻る）
import { create } from 'zustand';
import { parseCss, splitSelectors } from '../../../doc/css';
import {
  alignBoxes, AREA_PAD, areaEntries, areaSel, childSel, distributeBoxes, FREE_BASE, FREE_CLASS, isFreeArea, isPeClass, kindOf, mediaOf, NEW_AREA_HEIGHT, newPeClass,
  pct, px, readingIndex, SpMemory, renameSpRules, reorderZ, SP_MEDIA, SPLIT_MARK, spClusters, spRowOf, spRules, spSplitOf, takenPeClasses, upsertRule, ruleValue, writeSpDiff,
  type AlignMode, type Box, type FreeDevice, type FreeKind, type SpItem, type ZAction,
} from '../../../doc/free';
import { addRules, cloneItems, copyRules, ctxForPage, makeCtx, missingAssets, onlyOurShapes, placementClass, shapeOf, sharedPlacement, type CopiedRule, type Role } from '../../../doc/freeCopy';
import { appendToHead, classList, insertNode, nodeHtml, parseHtml, setAttr, type HDoc, type HNode } from '../../../doc/html';
import { imgHtml } from '../../../doc/images';
import { shapeAttr, shapeById, shapeCss, type Shape } from '../../../doc/shapes';
import { relativePath, urlPath } from '../../../doc/types';
import { deviceOf, docOf, pageDoc, useStudio } from '../../../store/studio';
import { toast } from '../../common/Toast';
import { canEditPage, clearClip, mainSheet, needOf, sheetTarget } from '../actions';
import { useFrame } from '../bridge';
import { onColor, tint } from '../Change/looks';
import { mainColor } from '../siteColor';
import { editTicket, importImages, pickImageFiles, samePage, setStyleValues, stale, type ImageSource } from '../imageOps';
import { LAYOUT_FILE, WRAP_CLASS } from '../../../doc/freeGrid';
import { contentEdges, gridAreaHeight, gridInsert, gridInsertImage, gridMove, gridPaste, gridReshape, gridResize, gridZ, isGridPath, newGridSection, pageUsesGrid } from './gridOps';

const st = () => useStudio.getState();

export type FreeTool = 'select' | 'text' | 'heading' | 'image' | 'button' | 'shape';

export interface Guide {
  v: number[]; // 縦線（iframe の中の x）
  h: number[]; // 横線（y）
  area: Box; // 線を引く範囲（エリアの内側。iframe の中の座標）
}

interface FreeState {
  tool: FreeTool;
  shape: string; // 置く図形（tool が shape のとき）
  fresh: string | null; // 置いたばかりの文字（空のまま確定したら置かない）
  editAfter: string | null; // 描き直したあと、文字の入力を始める要素
  guides: Guide | null;
  marquee: Box | null; // 範囲選択（iframe の中の座標）
  dragging: boolean; // ドラッグ中（操作バーを隠す）
  draft: Box | null; // テキストボックスを作っているときの枠
  autoFit: { area: string; key: string } | null; // 描き直したあと、はみ出していたらエリアを伸ばす（同じ key で 1 回の操作にまとめる）
  widen: { area: string; path: string; key: string } | null; // 描き直したあと、1 行だったボタンが折り返していたら、1 行で入る幅に広げる（同じ key）
  settle: { area: string; key: string; label: string; items: { id: string; vy: number }[] } | null; // 案D-3：描き直したあと、置いた位置とのずれを確かめる
  set(p: Partial<FreeState>): void;
}

export const useFree = create<FreeState>()((set) => ({ tool: 'select', shape: 'rect', fresh: null, editAfter: null, guides: null, marquee: null, dragging: false, draft: null, autoFit: null, widen: null, settle: null, set: (p) => set(p) }));

export const TOOL_LABEL: Record<FreeTool, string> = { select: '選択', text: 'テキスト', heading: '見出し', image: '画像', button: 'ボタン', shape: '四角形' };

// --- 画面（iframe の DOM）の測り方 ---

export const frameDoc = () => useFrame.getState().doc;
export const elOf = (path: string): HTMLElement | null => (frameDoc()?.querySelector(`[data-pe="${path}"]`) as HTMLElement | null) ?? null;
export const isAreaEl = (el: Element | null): el is HTMLElement => !!el && el.classList.contains(FREE_CLASS) && el.hasAttribute('data-pe');
// 独立した列の入れ物（案D-3。PageEdit が内部で使う。選ぶ対象にはしない）
export const isWrapperEl = (el: Element | null): boolean => !!el && el.classList.contains(WRAP_CLASS) && isAreaEl(el.parentElement);
// 要素の自由配置のエリア（エリアの直接の子、または入れ物の中の子）
export const areaElOf = (el: Element | null): HTMLElement | null => {
  if (!el || isWrapperEl(el)) return null;
  const p: Element | null = el.parentElement;
  if (isAreaEl(p)) return p;
  if (p && isWrapperEl(p)) return p.parentElement as HTMLElement;
  return null;
};
export const isFreeEl = (el: Element | null): boolean => !!areaElOf(el) && el!.hasAttribute('data-pe');
export const device = (): FreeDevice => deviceOf(st().viewWidth);

// エリアの内側（位置の基準。枠線の内側の左上）
export function innerOf(area: Element): Box {
  const r = area.getBoundingClientRect();
  return { x: r.left + area.clientLeft, y: r.top + area.clientTop, w: area.clientWidth, h: area.clientHeight };
}

// 要素の位置（エリアの内側の左上から）。ドラッグ中の見た目の移動（translate）は含めない
export function boxIn(el: Element, inner: Box): Box {
  const r = el.getBoundingClientRect();
  const t = (el as HTMLElement).style?.translate;
  let dx = 0;
  let dy = 0;
  if (t) {
    const [a, b] = t.split(/\s+/).map((v) => parseFloat(v) || 0);
    dx = a;
    dy = b ?? 0;
  }
  return { x: r.left - dx - inner.x, y: r.top - dy - inner.y, w: r.width, h: r.height };
}

const zOf = (el: Element) => parseInt(el.ownerDocument.defaultView!.getComputedStyle(el).zIndex, 10) || 0;
// エリアの中の要素（入れ物の中も。入れ物そのものは含めない）
export const freeKids = (area: Element) => [...area.children].flatMap((c) => (isWrapperEl(c) ? [...c.children] : [c])).filter((c) => c.hasAttribute('data-pe'));
// 案D-3 のエリアで、位置を変えられる幅か（PC の幅だけ。狭い幅の配置は自動）
export function gridWidthOk(): boolean {
  if (device() === 'pc') return true;
  toast.info(device() === 'sp' ? 'スマホの幅では、自由に置いたものは上から順に自動で並びます。位置や大きさは PC の幅（1024px 以上）で変えてください' : 'タブレットの幅では、PC の配置が自動で縮みます。位置や大きさは PC の幅（1024px 以上）で変えてください');
  return false;
}

// --- 書く ---

export interface FreeEdit {
  path: string; // 書いたあとの HTML での道筋
  box?: Box; // 新しい位置（エリアの内側から。今の画面幅）
  width?: boolean; // 幅を書く（大きさを変えた・足したとき。動かすだけなら書かない）
  height?: 'none' | 'min' | 'fixed';
  aspect?: string | null; // 画像の縦横比（切り抜きの形）。null は元の比率に戻す
  z?: number;
  extra?: [string, string][]; // 見た目（ボタン・四角形の色など）。PC のルールに書く
  margin?: { l: number; t: number }; // まだ表示されていない要素の余白（貼り付けたとき）
}

interface WriteOpts {
  key?: string;
  select?: string[] | { offset: number };
  html?: string; // 先に書き換えた HTML（要素を足したときなど）
  files?: Record<string, string>; // 先に書き換えたほかのファイル
  newBoxes?: Record<string, Box>; // まだ表示されていない要素の位置（高さの見込み）
  zOrder?: string[]; // 重なりの順（背面 → 前面。道筋）を振り直す
  label?: string;
}

// ページの CSS を決める（なければ css/style.css を作って読み込む）
function sheetFor(html: string, files: Record<string, string>): { sheet: string; html: string; created: boolean } {
  const s = st();
  const found = mainSheet();
  if (found) return { sheet: found, html, created: false };
  const sheet = 'css/style.css';
  const linked = files[sheet] !== undefined ? html : appendToHead(html, docOf(html), '<link rel="stylesheet" href="css/style.css">');
  void s;
  return { sheet, html: linked, created: files[sheet] === undefined };
}

// エリアと、その中の要素の、位置を書くクラス（配置用のクラス）を決める。道筋は変わらない。
// - PageEdit が付けたと確かめられるクラスを使う。確かめられない pe- のクラス（利用者の pe-title など）は残して、新しい名前を足す
// - 以前の複製で、ほかの要素と共有している配置用のクラス：書き換える要素（heal）だけ新しい名前にして、ルールを写す（開いただけでは変えない）
interface Prepared {
  html: string;
  area: string; // 今のエリアのクラス
  oldArea: string | null; // 書く前のエリアのクラス（なかったら null）
  cls: Map<string, string>; // 子の道筋 → 配置用のクラス
  oldCls: Map<string, string | null>; // 子の道筋 → 書く前の配置用のクラス
  renames: Map<string, string>; // 共有していたクラス → 新しい名前
  copies: CopiedRule[];
}
function prepareClasses(page: string, html: string, areaPath: string, files: Record<string, string>, heal: Set<string>, before: Set<string>): Prepared {
  const ctx = makeCtx(files);
  const taken = new Set([...takenPeClasses(files), ...before]);
  const trusted = new Set([...takenPeClasses({ x: html })].filter((c) => !before.has(c)));
  const doc = docOf(html);
  const area = doc.byPath.get(areaPath)!;
  const renames = new Map<string, string>();
  const shapedOnly = new Set<string>();
  const sets = new Map<HNode, string[]>();
  const pick = (n: HNode, role: Role, doHeal: boolean): { cls: string; old: string | null } => {
    const pc = placementClass(ctx, n, role, trusted);
    if (pc) return { cls: pc, old: pc };
    const shared = sharedPlacement(ctx, n, role);
    if (shared && !doHeal) return { cls: shared, old: shared };
    const nn = newPeClass(taken);
    const cur = sets.get(n) ?? classList(n);
    if (shared) {
      renames.set(shared, nn);
      if (onlyOurShapes(ctx, shared)) {
        sets.set(n, cur.map((c) => (c === shared ? nn : c)));
        return { cls: nn, old: shared };
      }
      shapedOnly.add(shared);
    }
    sets.set(n, [...cur, nn]);
    return { cls: nn, old: shared };
  };
  if (!classList(area).includes(FREE_CLASS)) sets.set(area, [...classList(area), FREE_CLASS]);
  const a = pick(area, 'area', true);
  const cls = new Map<string, string>();
  const oldCls = new Map<string, string | null>();
  for (const c of area.children) {
    if (c.implied) continue;
    const r = pick(c, 'child', heal.has(c.path));
    cls.set(c.path, r.cls);
    oldCls.set(c.path, r.old);
  }
  let out = html;
  for (const [n, list] of [...sets].sort((p, q) => q[0].start - p[0].start)) out = setAttr(out, n, 'class', list.join(' '));
  // 共有していたクラスのルールを写すのは、このページが読み込む CSS からだけ（ほかのページだけが使う CSS は写さない）
  const copies = renames.size ? copyRules(ctxForPage(ctx, page, files), new Map([...renames].map(([o, n]) => [`.${o}`, `.${n}`])), { shapedOnly }) : [];
  return { html: out, area: a.cls, oldArea: a.old, cls, oldCls, renames, copies };
}

// 余白（手書きの margin があれば、その分を差し引いて、置いた場所に合わせる）
export function marginOf(el: Element | null): { l: number; t: number } {
  if (!el) return { l: 0, t: 0 };
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  return { l: parseFloat(cs.marginLeft) || 0, t: parseFloat(cs.marginTop) || 0 };
}

// この作業中に、PageEdit がスマホの並びに最後に書いた値（制作物・CSS ファイルごと。保存しない。開き直すと空になる）
const spWrote = new SpMemory();

export function writeFree(areaPath: string, edits: FreeEdit[], opts: WriteOpts = {}) {
  if (!canEditPage()) return false;
  const s = st();
  const d = device();
  if (d === 'sp' && edits.some((e) => e.box)) {
    toast.info('スマホの幅では、自由に置いたものは上から順に自動で並びます。位置や大きさは PC かタブレットの幅で変えてください');
    return false;
  }
  const files0 = s.project!.files;
  const files = { ...files0, ...(opts.files ?? {}) };
  let html = opts.html ?? files[s.page];
  const sh = sheetFor(html, files);
  html = sh.html;
  const cssFiles: Record<string, string> = {};
  const cssOf = (f: string) => cssFiles[f] ?? files[f] ?? '';
  if (parseCss(cssOf(sh.sheet)).error) {
    toast.warn(`${sh.sheet} にエラーがあるため書き換えられません。コードを直すと続けられます`);
    return false;
  }
  const cssBefore = cssOf(sh.sheet);
  // 配置用のクラスを決める（共有していれば、書き換える要素だけ独立させる）
  const prep = prepareClasses(s.page, html, areaPath, { ...files, [s.page]: html }, new Set(edits.map((e) => e.path)), takenPeClasses(files0));
  html = prep.html;
  Object.assign(cssFiles, addRules({ ...files, ...cssFiles }, prep.copies, (f) => f));
  const areaCls = prep.area;
  const doc = docOf(html);
  const areaNode = doc.byPath.get(areaPath);
  if (!areaNode) return false;
  let css = cssOf(sh.sheet);
  // すべてのエリアに共通のルール
  if (!ruleValue(parseCss(css), `.${FREE_CLASS}`, null, 'position')) css = upsertRule(css, `.${FREE_CLASS}`, null, FREE_BASE);

  // 今の表示の位置。足したばかりの要素（newBoxes）を飛ばして、画面の子と順に対応させる（足すと道筋がずれるため）
  const areaEl = elOf(areaPath);
  const inner = areaEl ? innerOf(areaEl) : { x: 0, y: 0, w: 1080, h: NEW_AREA_HEIGHT };
  const kids = areaNode.children.filter((c) => !c.implied);
  const domKids = areaEl ? freeKids(areaEl) : [];
  const elBy = new Map<string, Element>();
  let di = 0;
  for (const k of kids) {
    if (opts.newBoxes?.[k.path]) continue;
    const el = domKids[di++];
    if (el) elBy.set(k.path, el);
  }
  const editBy = new Map(edits.map((e) => [e.path, e]));
  const domBox = new Map<string, Box>();
  for (const [p, el] of elBy) domBox.set(p, boxIn(el, inner));
  const boxes = new Map<string, Box>();
  for (const k of kids) {
    const b = editBy.get(k.path)?.box ?? opts.newBoxes?.[k.path] ?? domBox.get(k.path);
    if (b) boxes.set(k.path, b);
  }
  const media = mediaOf(d);
  for (const e of edits) {
    const cls = prep.cls.get(e.path);
    if (!cls) continue;
    const sel = childSel(cls, d, areaCls);
    if (e.box) {
      // 動かすだけなら位置だけを書く。幅・高さは、大きさを変えたときだけ
      const m = e.margin ?? marginOf(elBy.get(e.path) ?? null);
      const entries: [string, string][] = [['position', 'absolute'], ['left', pct(e.box.x - m.l, inner.w)], ['top', px(e.box.y - m.t)]];
      if (d === 'pc' && ruleValue(parseCss(css), sel, null, 'margin') === null) entries.push(['margin', '0']);
      if (e.width) entries.push(['width', pct(e.box.w, inner.w)]);
      if (e.height === 'fixed') entries.push(['height', px(e.box.h)]);
      else if (e.height === 'min') entries.push(['min-height', px(e.box.h)]);
      if (d === 'pc' && e.z !== undefined) entries.push(['z-index', String(e.z)]);
      css = upsertRule(css, sel, media, entries);
      if (e.aspect !== undefined) css = upsertRule(css, sel, media, e.aspect ? [['height', 'auto'], ['aspect-ratio', e.aspect], ['object-fit', 'cover']] : [['height', 'auto'], ['aspect-ratio', 'auto']]);
    }
    if (e.extra?.length) css = upsertRule(css, childSel(cls, 'pc', areaCls), null, e.extra);
    if (e.z !== undefined && (d !== 'pc' || !e.box)) css = upsertRule(css, childSel(cls, 'pc', areaCls), null, [['z-index', String(e.z)]]);
  }
  // 重なりの順を 1 から振り直す
  const zs = new Map<string, number>();
  if (opts.zOrder) {
    opts.zOrder.forEach((p, i) => {
      const cls = prep.cls.get(p);
      if (!cls) return;
      zs.set(p, i + 1);
      css = upsertRule(css, childSel(cls, 'pc', areaCls), null, [['z-index', String(i + 1)]]);
    });
  }
  // エリアの高さ：中身のいちばん下＋余白まで伸ばす（縮めはしない。はみ出しは切らない）
  const bottom = Math.max(0, ...[...boxes.values()].map((b) => b.y + b.h));
  if (bottom + AREA_PAD > inner.h + 0.5) css = upsertRule(css, areaSel(areaCls, d), media, [['min-height', `${Math.ceil(bottom + AREA_PAD)}px`]]);
  // スマホの並び（PC・タブレットの位置から決める）。同じ時点に測った寸法で、書く前と書いたあとを計算し、変わった宣言だけ書く
  if (d !== 'sp') {
    const sheet0 = parseCss(cssBefore);
    const sheet = parseCss(css);
    const oldItems: SpItem[] = [];
    const items: SpItem[] = [];
    for (const k of kids) {
      const el = elBy.get(k.path) ?? null;
      const kind = kindOf(k.tag, k.hasText);
      const oc = prep.oldCls.get(k.path);
      const ob = domBox.get(k.path);
      if (oc && ob && prep.oldArea && el) oldItems.push({ cls: oc, kind, box: ob, z: zOf(el), split: spSplitOf(sheet0, prep.oldArea, oc) });
      const b = boxes.get(k.path);
      const cls = prep.cls.get(k.path);
      if (!b || !cls) continue;
      items.push({ cls, kind, box: b, z: zs.get(k.path) ?? editBy.get(k.path)?.z ?? (el ? zOf(el) : 0), split: spSplitOf(sheet, areaCls, cls) });
    }
    const old = prep.oldArea ? renameSpRules(spRules(prep.oldArea, inner.w, spClusters(oldItems)), prep.renames) : [];
    const mem = spWrote.take({ project: s.project!.id, plan: s.planBind.planId, epoch: s.planBind.epoch, session: s.saveSession }, sh.sheet, cssBefore);
    css = writeSpDiff(css, old, spRules(areaCls, inner.w, spClusters(items)), mem);
    spWrote.keep(sh.sheet, css, mem);
  }
  cssFiles[sh.sheet] = css;
  const out: Record<string, string> = { ...(opts.files ?? {}), [s.page]: html, ...cssFiles };
  s.applyFiles(out, { origin: 'canvas', key: opts.key, select: opts.select, label: opts.label });
  return true;
}

// --- 動かす・大きさ ---

export function commitMove(moves: { path: string; box: Box }[], key: string) {
  const groups = byArea(moves.map((m) => m.path));
  let first = true;
  for (const [area, paths] of groups) {
    const list = paths.map((p) => ({ path: p, box: moves.find((m) => m.path === p)!.box }));
    if (isGridPath(area)) {
      if (gridWidthOk()) gridMove(area, list, key);
    } else writeFree(area, list.map((x) => ({ path: x.path, box: x.box })), { key, select: first ? st().selected : undefined });
    first = false;
  }
}

function byArea(paths: string[]): Map<string, string[]> {
  const m = new Map<string, string[]>();
  for (const p of paths) {
    const area = areaPathOf(p);
    m.set(area, [...(m.get(area) ?? []), p]);
  }
  return m;
}

// from：変える前の大きさ（ドラッグ中は、画面の要素がもう変えたあとの大きさになっているので、画面から測れない）
// padY：ボタンの高さを変えたときの、上下の余白（文字はまん中のまま）
export interface ResizeHow {
  kind: FreeKind;
  edge: boolean;
  vertical: boolean;
  from?: Box;
  padY?: number;
}
export function commitResize(path: string, box: Box, how: ResizeHow, key: string) {
  const area = areaPathOf(path);
  if (isGridPath(area)) {
    if (!gridWidthOk()) return;
    if (how.vertical && how.padY !== undefined) {
      const pad = `${Math.round(how.padY * 10) / 10}px`;
      setStyleValues(path, [['padding-top', pad], ['padding-bottom', pad]], { key, scope: 'single' });
    }
    gridResize(area, path, box, how, key);
    return;
  }
  const e: FreeEdit = { path, box, width: true };
  if (how.kind === 'image') e.aspect = how.edge ? `${Math.round(box.w)} / ${Math.round(box.h)}` : undefined;
  else if (how.kind === 'shape' || how.kind === 'other') e.height = 'fixed';
  else if (how.vertical) e.height = 'min';
  writeFree(area, [e], { key });
}

// 自由配置の画像の縦横比（切り抜き・右のパネルの縦横比・元の比率）。自由配置では縦横比も配置の値なので、
// 幅はそのままに、枠の高さを変える操作として配置の CSS に書く（style.css に書くと、動かせなくなる）。自由配置の画像でなければ false
export function setFreeImageRatio(path: string, ratio: string | null, key: string): boolean {
  const el = elOf(path);
  if (!el || el.tagName !== 'IMG' || !isFreeEl(el)) return false;
  const b = selectedBoxes([path])[0];
  if (!b) return true;
  const img = el as HTMLImageElement;
  const [a, c] = (ratio ?? '').split('/').map((x) => parseFloat(x));
  const r = ratio ? (c ? a / c : a) : img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : 0;
  if (!(r > 0) || !isFinite(r)) return true;
  const h = Math.max(8, Math.round(b.box.w / r));
  if (Math.abs(h - b.box.h) >= 1) commitResize(path, { ...b.box, h }, { kind: 'image', edge: true, vertical: true }, key);
  return true;
}

// 今の位置（選んだ要素。エリアごと）
export function selectedBoxes(paths = st().selected): { path: string; area: string; box: Box; el: HTMLElement }[] {
  const out: { path: string; area: string; box: Box; el: HTMLElement }[] = [];
  for (const p of paths) {
    const el = elOf(p);
    const a = areaElOf(el);
    if (!el || !a) continue;
    out.push({ path: p, area: a.getAttribute('data-pe')!, box: boxIn(el, innerOf(a)), el });
  }
  return out;
}

export const freeSelection = (paths = st().selected) => paths.length > 0 && selectedBoxes(paths).length === paths.length;

// 矢印キー：1px（Shift で 10px）。続けて押すと 1 回の「元に戻す」にまとまる
export function nudge(dx: number, dy: number) {
  const list = selectedBoxes();
  if (!list.length || device() === 'sp') return false;
  if (list.some((x) => isGridPath(x.area)) && !gridWidthOk()) return true;
  commitMove(list.map((x) => ({ path: x.path, box: { ...x.box, x: x.box.x + dx, y: x.box.y + dy } })), `nudge:${list.map((x) => x.path).join(',')}`);
  return true;
}

export function align(mode: AlignMode) {
  const list = selectedBoxes();
  if (!list.length) return;
  const a = elOf(list[0].area)!;
  const inner = innerOf(a);
  if (new Set(list.map((x) => x.area)).size > 1) return toast.info('揃えられるのは、同じセクションの中のものどうしです');
  const next = alignBoxes(list.map((x) => x.box), mode, inner);
  commitMove(list.map((x, i) => ({ path: x.path, box: next[i] })), `align:${Date.now()}`);
}

export function distribute(axis: 'x' | 'y') {
  const list = selectedBoxes();
  if (list.length < 3) return toast.info('等間隔にするには、3 つ以上選んでください');
  if (new Set(list.map((x) => x.area)).size > 1) return toast.info('等間隔にできるのは、同じセクションの中のものどうしです');
  const next = distributeBoxes(list.map((x) => x.box), axis);
  commitMove(list.map((x, i) => ({ path: x.path, box: next[i] })), `dist:${Date.now()}`);
}

export function zorder(action: ZAction) {
  const list = selectedBoxes();
  if (!list.length) return;
  const area = list[0].area;
  const a = elOf(area);
  if (!a) return;
  if (isGridPath(area)) {
    const sel = list.filter((x) => x.area === area).map((x) => x.path);
    gridZ(area, sel, action);
    return;
  }
  const kids = freeKids(a).map((el) => ({ path: el.getAttribute('data-pe')!, z: zOf(el) }));
  // 今の重なりの順（z-index が同じなら HTML の順）
  const order = kids.map((k, i) => ({ ...k, i })).sort((p, q) => p.z - q.z || p.i - q.i).map((k) => k.path);
  const next = reorderZ(order, new Set(list.filter((x) => x.area === area).map((x) => x.path)), action);
  writeFree(area, [], { zOrder: next, key: `z:${Date.now()}`, select: st().selected });
}

// --- 足す ---

const FRESH_TEXT = 'テキストを入力';

function html(kind: FreeTool, cls: string): string {
  switch (kind) {
    case 'heading': return `<h2 class="${cls}">見出しを入力</h2>`;
    case 'button': return `<a class="${cls}" href="#">ボタン</a>`;
    case 'shape': return `<div class="${cls}"${shapeAttr(useFree.getState().shape)}></div>`;
    default: return `<p class="${cls}">${FRESH_TEXT}</p>`;
  }
}

// 図形の色：四角形は、文字の下に敷くことが多いので、うすい色。ほかは、はっきり見える主役の色
const shapeLook = (s: Shape, hex: string, use: string): [string, string][] => [['background', s.id === 'rect' || s.id === 'bubble' ? tint(hex, 0.88) : use], ...(s.id === 'rect' ? [['border-radius', '12px'] as [string, string]] : shapeCss(s))];

// 置いたときの見た目。色は、サイトの主役の色に合わせる
function lookOf(kind: FreeTool, areaPath: string): [string, string][] | undefined {
  if (kind !== 'button' && kind !== 'shape') return undefined;
  const { hex, use } = mainColor(elOf(areaPath)?.ownerDocument);
  return kind === 'button'
    ? [['display', 'inline-block'], ['padding', '12px 28px'], ['border-radius', '999px'], ['background', use], ['color', onColor(hex)], ['text-decoration', 'none'], ['text-align', 'center']]
    : shapeLook(shapeById(useFree.getState().shape), hex, use);
}

// エリアの中の、box の位置に要素を足す（box.w が 0 なら幅は文字に合わせる）
export function insertAt(kind: Exclude<FreeTool, 'select' | 'image'>, areaPath: string, box: Box) {
  if (!canEditPage()) return;
  if (device() === 'sp') return toast.info('スマホの幅では、自由に置いたものは自動で並びます。PC かタブレットの幅で置いてください');
  const s = st();
  if (isGridPath(areaPath)) {
    if (!gridWidthOk()) return;
    const path = gridInsert(areaPath, kind, box, (c) => html(kind, c), lookOf(kind, areaPath), `insert:${Date.now()}`, undefined, kind === 'shape' ? shapeById(useFree.getState().shape) : undefined);
    if (path && (kind === 'text' || kind === 'heading' || kind === 'button')) useFree.getState().set({ fresh: path, editAfter: path });
    return;
  }
  const src = s.project!.files[s.page];
  const doc = docOf(src);
  const area = doc.byPath.get(areaPath);
  if (!area) return;
  const taken = takenPeClasses(s.project!.files);
  const cls = newPeClass(taken);
  const at = insertIndex(area, box);
  const r = insertNode(src, area, at, html(kind, cls));
  if (!r) return;
  const path = `${areaPath}.${at}`;
  const shape = kind === 'shape';
  const b: Box = shape ? { ...box, w: box.w || shapeById(useFree.getState().shape).w, h: box.h || shapeById(useFree.getState().shape).h } : { ...box, h: box.h || (kind === 'heading' ? 56 : 40) };
  const z = topZ(areaPath) + 1;
  const ok = writeFree(areaPath, [{ path, box: b, width: b.w > 0, height: shape ? 'fixed' : box.h > 30 && kind !== 'button' ? 'min' : 'none', z, extra: lookOf(kind, areaPath) }], { html: r.html, select: [path], newBoxes: { [path]: b }, key: `insert:${cls}` });
  if (ok && (kind === 'text' || kind === 'heading' || kind === 'button')) useFree.getState().set({ fresh: path, editAfter: path });
}

function insertIndex(area: HNode, box: Box): number {
  const areaEl = elOf(area.path);
  if (!areaEl) return area.children.length;
  const inner = innerOf(areaEl);
  const kids = area.children.filter((c) => !c.implied);
  const boxes = kids.map((k) => {
    const el = elOf(k.path);
    return el ? boxIn(el, inner) : { x: 0, y: 0, w: 0, h: 0 };
  });
  return readingIndex(boxes, { ...box, h: box.h || 40 });
}

function topZ(areaPath: string): number {
  const a = elOf(areaPath);
  return a ? Math.max(0, ...freeKids(a).map(zOf)) : 0;
}

// 画像を置く（パソコンから、または素材トレイの素材）
export async function insertImageAt(areaPath: string, box: Box, source: ImageSource | null = null) {
  if (!canEditPage()) return;
  if (device() === 'sp') return toast.info('スマホの幅では、自由に置いたものは自動で並びます。PC かタブレットの幅で置いてください');
  const t = editTicket();
  if (!t) return;
  let paths: string[] | null;
  if (typeof source === 'string') paths = [source];
  else {
    const files = source ?? (await pickImageFiles(false));
    if (!files.length) return;
    paths = await importImages(files.slice(0, 1), undefined, t);
  }
  if (!paths?.length) return;
  if (!samePage(t)) {
    // 読み込んでいる間にページや中身が変わった（取り込んだ画像は素材トレイに残る）
    if (typeof source !== 'string') toast.warn('読み込んでいる間にページが変わったため、画像はページに置かず画像置き場に入れました');
    return;
  }
  const s = st();
  const src = s.project!.files[s.page];
  const area = docOf(src).byPath.get(areaPath);
  const areaEl = elOf(areaPath);
  if (!area || !areaEl) return stale();
  if (isGridPath(areaPath)) {
    if (!gridWidthOk()) return;
    const url = urlPath(relativePath(s.page, paths[0]));
    const ratio = await imageRatio(s.project!.assets[paths[0]]);
    if (!samePage(t)) return;
    gridInsertImage(areaPath, box, (c) => imgHtml(url, null).replace('<img ', `<img class="${c}" `), ratio, `insert:${Date.now()}`);
    toast.ok('画像を置きました。内容を伝える画像なら、右の「画像の説明」に、何が写っているかを書いてください');
    return;
  }
  const cls = newPeClass(takenPeClasses(s.project!.files));
  const img = imgHtml(urlPath(relativePath(s.page, paths[0])), null).replace('<img ', `<img class="${cls}" `);
  const inner = innerOf(areaEl);
  const w = box.w > 0 ? box.w : Math.min(inner.w * 0.4, 480);
  const b: Box = { x: Math.min(box.x, Math.max(0, inner.w - w)), y: box.y, w, h: box.h > 0 ? box.h : w * 0.66 };
  const at = insertIndex(area, b);
  const r = insertNode(src, area, at, img);
  if (!r) return;
  const path = `${areaPath}.${at}`;
  writeFree(areaPath, [{ path, box: b, width: true, z: topZ(areaPath) + 1 }], { html: r.html, select: [path], newBoxes: { [path]: b }, key: `insert:${cls}` });
  toast.ok('画像を置きました。内容を伝える画像なら、右の「画像の説明」に、何が写っているかを書いてください');
}

// 画像の縦横比（高さ ÷ 幅）。読めなければ 2 / 3
function imageRatio(data: string | undefined): Promise<number> {
  return new Promise((res) => {
    if (!data) return res(2 / 3);
    const img = new Image();
    const done = () => res(img.naturalWidth > 0 && img.naturalHeight > 0 ? img.naturalHeight / img.naturalWidth : 2 / 3);
    img.onload = done;
    img.onerror = () => res(2 / 3);
    img.src = data;
    if (img.complete) done();
  });
}

// 空のまま確定した文字は置かない（足した操作ごと取り消す。やり直しにも残さない）
export function dropFresh(path: string): boolean {
  const f = useFree.getState();
  if (f.fresh !== path) return false;
  f.set({ fresh: null });
  const s = st();
  if (!s.past.length) return false;
  s.undo();
  st().set({ future: st().future.slice(1), historyNote: null });
  return true;
}
export const isFreshText = (text: string) => !text.trim() || text.trim() === FRESH_TEXT;

// --- 図形（UX-06） ---

export function reshape(path: string, id: string) {
  const area = areaPathOf(path);
  if (!canEditPage() || !isGridPath(area) || !gridWidthOk()) return;
  gridReshape(area, path, id);
}
// 線の太さ（長さは変えない）
export function setLineWidth(path: string, line: 'x' | 'y', v: number) {
  const el = elOf(path);
  const area = areaElOf(el);
  if (!el || !area || !canEditPage()) return;
  const b = boxIn(el, innerOf(area));
  commitResize(path, line === 'x' ? { ...b, h: v } : { ...b, w: v }, { kind: 'shape', edge: true, vertical: true, from: b }, `line:${path}:${Date.now()}`);
}

// --- 複製・コピー・貼り付け ---
// 要素の HTML と、その要素の配置のルールを写す。写した方には新しい配置用のクラスを付ける（元の要素と CSS は変えない）。
// 共通の処理（cloneFragment）は doc/freeCopy.ts。ページの複製・通常のコピーと同じものを使う

interface Clip {
  fromGrid?: boolean; // 案D-3 のエリアからコピーした（案C のエリアに貼り付けるときは、幅も書く）
  page: string; // コピーしたページ
  files: Record<string, string>; // コピーした時点のファイル（あとで元を消しても、写すルールが残る）
  need: Record<string, string>; // 使っている素材 → 中身を見分ける値（貼り付ける先に同じ素材があるか確かめる）
  items: { html: string; box: Box; margin: { l: number; t: number } }[];
}
let clip: Clip | null = null;
export const hasFreeClip = () => !!clip;
export const clearFreeClip = () => void (clip = null);

export function duplicateFree(offset = 20) {
  const list = selectedBoxes();
  if (!list.length || !canEditPage()) return false;
  if (device() === 'sp') {
    toast.info('スマホの幅では複製できません。PC かタブレットの幅で複製してください');
    return true;
  }
  const s = st();
  const doc = pageDoc(s)!;
  const src = s.project!.files[s.page];
  const items = list.map((x) => ({ html: nodeHtml(src, doc.byPath.get(x.path)!), box: x.box, margin: marginOf(x.el) }));
  pasteItems({ page: s.page, files: s.project!.files, need: {}, items, fromGrid: isGridPath(list[0].area) }, list[0].area, offset, 'dup');
  return true;
}

export function copyFree(): boolean {
  const list = selectedBoxes();
  if (!list.length) return false;
  const s = st();
  const doc = pageDoc(s)!;
  const files = s.project!.files;
  const items = list.map((x) => ({ html: nodeHtml(files[s.page], doc.byPath.get(x.path)!), box: x.box, margin: marginOf(x.el) }));
  clip = { page: s.page, files, need: needOf(items.map((i) => i.html).join('\n'), true, s.page, files, s.project!.assets), items, fromGrid: isGridPath(list[0].area) };
  clearClip();
  navigator.clipboard?.writeText(items.map((i) => i.html).join('\n')).catch(() => undefined);
  toast.ok(list.length > 1 ? `選んだ ${list.length} 個をコピーしました` : '選んだものをコピーしました');
  return true;
}

// 貼り付ける先のエリア：選んでいる自由配置の要素のエリア、選んでいるエリア
export function pasteTargetArea(): string | null {
  const s = st();
  const p = s.selected[0];
  if (!p) return null;
  const el = elOf(p);
  if (isAreaEl(el)) return p;
  const a = areaElOf(el);
  return a ? a.getAttribute('data-pe') : null;
}

export function pasteFree(): boolean {
  if (!clip) return false;
  const area = pasteTargetArea();
  if (!area) {
    toast.info('自由に置いたものは、自由に置けるセクション（またはその中のもの）を選んでから貼り付けてください');
    return true;
  }
  if (device() === 'sp') {
    toast.info('スマホの幅では貼り付けられません。PC かタブレットの幅で貼り付けてください');
    return true;
  }
  pasteItems(clip, area, 20, 'paste');
  return true;
}

function pasteItems(from: Clip, areaPath: string, offset: number, why: 'dup' | 'paste') {
  const s = st();
  if (!canEditPage()) return;
  // 素材：貼り付ける先にない、または中身が違うときは、何も貼り付けない
  const miss = missingAssets(from.need, s.project!.assets);
  if (miss.length) return toast.warn(`貼り付けを中止しました。この制作物（制作案）に、同じ画像がありません：${miss.join('、')}`);
  const files = { ...s.project!.files };
  let src = files[s.page];
  const areaNode = docOf(src).byPath.get(areaPath);
  if (!areaNode) return;
  const ctx = makeCtx(files);
  const areaCls = placementClass(ctx, areaNode, 'area');
  const taken = new Set([...takenPeClasses(files), ...takenPeClasses(from.files)]);
  const target = sheetTarget(s.page, files);
  const marks: { cls: string; box: Box; margin: { l: number; t: number } }[] = [];
  const toGrid = isGridPath(areaPath);
  if (toGrid && !gridWidthOk()) return;
  // まとめて写す（写した要素どうしの id の参照を、まとめて付け替える）
  const out = cloneItems(from.items.map((it) => it.html), { rootInFree: true, src: { page: from.page, files: from.files }, dst: { page: s.page, files }, area: areaCls, taken, noSp: true });
  if (!out) return toast.warn('貼り付けを中止しました。コピーした内容を読み取れませんでした');
  // 貼り付ける先の配置の方式に合わせる（FR-14）：配置のルールは写さず、貼り付けたあとに計算し直す。見た目のルールだけ写す
  const css = addRules(files, rulesForTarget(out.rules, toGrid), target);
  if (toGrid) {
    const items = from.items.map((it, i) => {
      const n = parseHtml(`<body>${out.parts[i].html}</body>`).body?.children[0];
      return { html: out.parts[i].html, cls: out.parts[i].root, box: { ...it.box, x: it.box.x + offset, y: it.box.y + offset }, tag: n?.tag ?? 'div', empty: !!n && !n.children.length && !n.hasText, shape: n?.attrs['data-shape'] };
    });
    gridPaste(areaPath, items, css, `${why}:${Date.now()}`);
    return;
  }
  from.items.forEach((it, i) => {
    const box = { ...it.box, x: it.box.x + offset, y: it.box.y + offset };
    marks.push({ cls: out.parts[i].root, box, margin: it.margin });
    const area = docOf(src).byPath.get(areaPath)!;
    const at = insertIndex(area, box);
    const r = insertNode(src, area, Math.min(at, area.children.length), out.parts[i].html);
    if (r) src = r.html;
  });
  // 足した要素の道筋（新しいクラスで探す）
  const area = docOf(src).byPath.get(areaPath)!;
  const edits: FreeEdit[] = [];
  const newBoxes: Record<string, Box> = {};
  let z = topZ(areaPath);
  for (const m of marks) {
    const n = area.children.find((c) => classList(c).includes(m.cls));
    if (!n) continue;
    edits.push({ path: n.path, box: m.box, z: ++z, margin: m.margin, ...(from.fromGrid ? { width: true } : {}) });
    newBoxes[n.path] = m.box;
  }
  writeFree(areaPath, edits, { html: src, files: css, newBoxes, select: edits.map((e) => e.path), key: `${why}:${Date.now()}` });
}

// 貼り付ける先に合わせて、写すルールを選ぶ。配置専用の CSS のルールは写さない（貼り付けたあとに計算し直す）。
// 案D-3 のエリアへ：案C の配置のルール（PageEdit の形のセレクター）からは、位置・大きさの宣言を外す（!important は利用者の指定として残す）
const C_PLACE = new Set(['position', 'left', 'top', 'right', 'bottom', 'margin', 'width', 'height', 'min-height', 'max-width', 'z-index', 'aspect-ratio', 'object-fit', 'grid-row', 'grid-column', 'justify-self', 'align-self']);
export function rulesForTarget(rules: CopiedRule[], toGrid: boolean): CopiedRule[] {
  const out: CopiedRule[] = [];
  for (const r of rules) {
    if (r.file === LAYOUT_FILE) continue;
    if (!toGrid || !splitSelectors(r.selector).every((p) => shapeOf(p))) {
      out.push(r);
      continue;
    }
    if (r.media) continue;
    const decls = r.decls.filter(([p, v]) => !C_PLACE.has(p) || /!important/.test(v));
    if (decls.length) out.push({ ...r, decls });
  }
  return out;
}

// --- エリア ---

// 自由配置のセクションを足す（parent の index 番目）
export function insertFreeSection(target: { parent: HNode; index: number } | null) {
  if (!target || !canEditPage()) return;
  const s = st();
  const taken = takenPeClasses(s.project!.files);
  const cls = newPeClass(taken);
  const r = insertNode(s.project!.files[s.page], target.parent, target.index, `<section class="${FREE_CLASS} ${cls}"></section>`);
  if (!r) return;
  const path = docOf(r.html).all.find((n) => classList(n).includes(cls))?.path;
  if (!path) return;
  // 配置専用の CSS を読み込んでいるページ（白紙から作った制作物）：案D-3 のエリア
  if (pageUsesGrid(s.page, s.project!.files)) {
    const layout = s.project!.files[LAYOUT_FILE];
    if (parseCss(layout).error) return toast.warn(`${LAYOUT_FILE} にエラーがあるため書き換えられません。コードを直すと続けられます`);
    const g = newGridSection(layout, cls, NEW_AREA_HEIGHT);
    if (!g) return toast.warn('自由に置けるセクションを足せませんでした。配置専用の CSS に、手で書いた同じ名前のルールがあります');
    s.applyFiles({ [s.page]: r.html, [LAYOUT_FILE]: g.css }, { origin: 'canvas', select: [path] });
    toast.ok('自由に置けるセクションを足しました。左の「部品を足す」で「文章」や「画像」を押してから、置きたい場所をクリックしてください');
    return;
  }
  const files = { ...s.project!.files };
  const sh = sheetFor(r.html, files);
  let css = files[sh.sheet] ?? '';
  if (parseCss(css).error) return toast.warn(`${sh.sheet} にエラーがあるため書き換えられません。コードを直すと続けられます`);
  if (!ruleValue(parseCss(css), `.${FREE_CLASS}`, null, 'position')) css = upsertRule(css, `.${FREE_CLASS}`, null, FREE_BASE);
  css = upsertRule(css, areaSel(cls, 'pc'), null, areaEntries(NEW_AREA_HEIGHT));
  for (const rr of spRules(cls, 1080, [])) css = upsertRule(css, rr.selector, SP_MEDIA, rr.entries);
  const html = sh.html;
  const sel = docOf(html).all.find((n) => classList(n).includes(cls))?.path ?? path;
  s.applyFiles({ [s.page]: html, [sh.sheet]: css }, { origin: 'canvas', select: [sel] });
  toast.ok('自由に置けるセクションを足しました。左の「部品を足す」で「文章」や「画像」を押してから、置きたい場所をクリックしてください');
}

// エリアの高さ（今の画面幅）。fit：中身に合わせる
export function setAreaHeight(areaPath: string, h: number | 'fit', key?: string) {
  const a = elOf(areaPath);
  if (!a || !canEditPage()) return;
  const d = device();
  if (d === 'sp') return toast.info('スマホの幅では、セクションの高さは中身に合わせて自動で決まります');
  if (isGridPath(areaPath)) {
    if (gridWidthOk()) gridAreaHeight(areaPath, h, key ?? `area-h:${areaPath}`);
    return;
  }
  const inner = innerOf(a);
  const bottom = Math.max(0, ...freeKids(a).map((k) => boxIn(k, inner)).map((b) => b.y + b.h));
  const value = h === 'fit' ? Math.ceil(bottom + AREA_PAD) : Math.max(40, Math.round(h));
  const s = st();
  const n = pageDoc(s)?.byPath.get(areaPath);
  if (!n) return;
  const files = s.project!.files;
  const prep = prepareClasses(s.page, files[s.page], areaPath, files, new Set(), takenPeClasses(files));
  const sh = sheetFor(prep.html, files);
  const changed = addRules(files, prep.copies, (f) => f);
  let css = changed[sh.sheet] ?? files[sh.sheet] ?? '';
  if (parseCss(css).error) return;
  css = upsertRule(css, areaSel(prep.area, d), mediaOf(d), [['min-height', `${value}px`]]);
  s.applyFiles({ ...changed, [s.page]: sh.html, [sh.sheet]: css }, { origin: 'canvas', key: key ?? `area-h:${areaPath}`, select: s.selected });
}

// スマホで重なりを保てないとき：ばらして縦に並べる（その重なりの要素を、別々の行にする）
export function splitOnPhone(paths: string[]) {
  const s = st();
  const doc = pageDoc(s);
  if (!doc || !canEditPage()) return;
  const first = doc.byPath.get(paths[0]);
  const area = first?.parent;
  const ctx = makeCtx(s.project!.files);
  const areaCls = area ? placementClass(ctx, area, 'area') : null;
  const sheetName = mainSheet();
  if (!area || !areaCls || !sheetName) return;
  let css = s.project!.files[sheetName];
  const sheet = parseCss(css);
  const clsOf = new Map(area.children.map((c) => [c, placementClass(ctx, c, 'child')] as const));
  const peClassOfKid = (n: HNode) => clsOf.get(n) ?? null;
  const kids = area.children.filter((c) => peClassOfKid(c));
  const row = (n: HNode) => spRowOf(sheet, areaCls, peClassOfKid(n)!) ?? 0;
  const target = row(first!);
  const same = kids.filter((k) => row(k) === target);
  if (same.length < 2) return;
  const extra = same.length - 1;
  // 後ろの行をずらしてから、重なっていた要素に 1 行ずつ割り当てる（PC の上から順）
  for (const k of kids) if (row(k) > target) css = upsertRule(css, childSel(peClassOfKid(k)!, 'sp', areaCls), SP_MEDIA, [['grid-row', String(row(k) + extra)]]);
  const order = same.map((k) => ({ k, el: elOf(k.path) })).sort((p, q) => zOfSafe(p.el) - zOfSafe(q.el));
  order.forEach(({ k }, i) => {
    const kind = kindOf(k.tag, k.hasText);
    const entries: [string, string][] = [['grid-row', String(target + i)], ['margin', '0'], ['align-self', 'start'], SPLIT_MARK];
    if (kind === 'text') entries.push(['justify-self', 'stretch'], ['max-width', '100%']);
    else entries.push(['height', 'auto']);
    css = upsertRule(css, childSel(peClassOfKid(k)!, 'sp', areaCls), SP_MEDIA, entries);
  });
  s.applyFiles({ [sheetName]: css }, { origin: 'canvas', key: `sp-split:${Date.now()}`, select: s.selected });
  toast.ok('スマホでは、重なっていたものを縦に並べました（PC とタブレットの配置はそのままです）');
}
const zOfSafe = (el: Element | null) => (el ? zOf(el) : 0);
void contentEdges;

// エリアの外に、はみ出している要素（左右・下）
export function overflowOf(area: Element): { el: Element; side: 'left' | 'right' | 'bottom' | 'top' }[] {
  const inner = innerOf(area);
  const out: { el: Element; side: 'left' | 'right' | 'bottom' | 'top' }[] = [];
  for (const k of freeKids(area)) {
    const b = boxIn(k, inner);
    if (b.x < -1) out.push({ el: k, side: 'left' });
    else if (b.x + b.w > inner.w + 1) out.push({ el: k, side: 'right' });
    else if (b.y + b.h > inner.h + 1) out.push({ el: k, side: 'bottom' });
    else if (b.y < -1) out.push({ el: k, side: 'top' });
  }
  return out;
}

export const isPe = isPeClass;
// 要素のエリアの道筋（入れ物の中の要素は、入れ物の親のエリア）
export const areaPathOf = (path: string) => {
  const a = areaElOf(elOf(path));
  if (a) return a.getAttribute('data-pe')!;
  const n = pageDoc(st())?.byPath.get(path);
  if (n?.parent && classList(n.parent).includes(WRAP_CLASS) && n.parent.parent) return n.parent.parent.path;
  return path.slice(0, path.lastIndexOf('.'));
};
export const freeAreaNode = (doc: HDoc | null, path: string) => (doc && isFreeArea(doc.byPath.get(path)) ? doc.byPath.get(path)! : null);
