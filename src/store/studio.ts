// 新しい編集基盤（設計書 v1.1）のストア。
// 元データはファイルの中身（project.files）だけ。キャンバス・コード・レイヤー・Style Trace は、どれもこのファイルを読み書きする。
// 元に戻す／やり直すは、ファイルの中身の写し（画像の素材は入れない）を積む。どの編集方法の変更も同じ履歴に入る（UF-16）。
import { create } from 'zustand';
import { parseCss, type CssSheet, type StyleState } from '../doc/css';
import { nodeStartingAt, parseHtml, type HDoc } from '../doc/html';
import type { Scope } from '../doc/styleEdit';
import { isCss, isHtml, pageList, type DocMeta, type DocProject } from '../doc/types';
import { readMap, removeKeys, renameKey, type MapData } from '../doc/map';
import { loadPrefs, logActivity, putProject, savePrefs } from './docStorage';
import { SaveQueue, type SaveError, type SaveStatus } from './saveQueue';
import { cleanupRetired, scanRefs } from '../doc/assetRefs';
import { brokenAssets } from '../doc/assetCheck';
import { editScope, releaseAssetUrls } from '../doc/assetUrls';
import { UNBOUND, type PlanBind } from '../history/types';

export type Device = 'pc' | 'tablet' | 'sp';
export const DEVICE_WIDTH: Record<Device, number> = { pc: 1280, tablet: 768, sp: 390 };
export const DEVICE_LABEL: Record<Device, string> = { pc: 'PC', tablet: 'タブレット', sp: 'スマホ' };
// 画面幅ごとの書き込み先（PC は基本のスタイル）
export const DEVICE_MEDIA: Record<Device, string | null> = { pc: null, tablet: '(max-width: 1023px)', sp: '(max-width: 767px)' };
export const DEVICE_RANGE: Record<Device, string> = { pc: '1024px〜', tablet: '768〜1023px', sp: '〜767px' };
export const deviceOf = (w: number): Device => (w <= 767 ? 'sp' : w <= 1023 ? 'tablet' : 'pc');

export type LeftPanel = 'add' | 'pages' | 'layers' | 'files' | 'theme';
// right：キャンバスの右に並べる／tab：右のパネルで Style Trace と切り替える（キャンバスを広く使える）／float：浮かせる
export type CodeMode = 'right' | 'tab' | 'float';
export type Pin = 'none' | 'bottom' | 'side';
export type ChangeOrigin = 'canvas' | 'code' | 'history' | 'page' | 'map';
export type Workspace = 'editor' | 'map' | 'history';
// 自動整列の前の表示位置と倍率（元に戻すときに一緒に戻す）
export interface MapViewPos {
  x: number;
  y: number;
  z: number;
}

export interface FileError {
  message: string;
  offset: number;
}

// 元に戻す／やり直すの 1 回分。Editor と Map で 1 本の履歴を使う（Map の作業情報とページの並び順も一緒に戻す）
interface Snapshot {
  files: Record<string, string>;
  page: string;
  selected: string[];
  map: unknown; // DocMeta.map（そのままの値）
  order: string[] | undefined; // DocMeta.pageOrder
  // この状態から次の状態にした操作（通知に出す）。どちらの画面の操作か
  label?: string;
  ws?: Workspace;
  view?: MapViewPos; // 自動整列の前の表示
}

// 直前に元に戻した／やり直した操作（画面が通知を出す）
export interface HistoryNote {
  dir: 'undo' | 'redo';
  label?: string;
  ws?: Workspace;
  view?: MapViewPos;
  seq: number;
}

interface Layout {
  codeOpen: boolean;
  codeMode: CodeMode;
  codeWidth: number;
  floatRect: { x: number; y: number; w: number; h: number };
  pin: Pin;
  leftPanel: LeftPanel | null;
  leftBeforeCode: LeftPanel | null;
  viewWidth: number;
  codeFocus: boolean;
  rightOpen: boolean; // 右のパネル（Style Trace・属性）を開いているか。畳むとキャンバスが広くなる
  trayOpen: boolean; // 素材トレイ（キャンバスの下）を開いているか（AS-01）
  trayHeight: number;
  trayPin: boolean; // ピン留め：置いたあとも開いたまま（続けて置くとき）。外すと、1つ置いたら閉じる
}

export interface StudioState extends Layout {
  screen: 'home' | 'editor';
  workspace: Workspace; // 編集画面の中の Editor／Map
  historyNote: HistoryNote | null;
  project: DocProject | null;
  page: string;
  selected: string[];
  hover: string | null;
  activeFile: string;
  openFiles: string[];
  cursor: { file: string; offset: number; line: number; column: number } | null; // コードのカーソル（Code Focus の元）
  reveal: { file: string; offset: number; seq: number } | null; // コードのこの位置を見せてほしい
  quickOpen: boolean;
  rightTab: 'style' | 'attrs' | 'code';
  bodyWidth: number; // 画面の幅（コードの置き方を決める。0 = まだ測っていない）
  trayAsset: string | null; // 素材トレイで詳しく見ている素材
  trayBroken: boolean; // true なら、素材トレイが「見つからない画像」の一覧を開いて false に戻す（Map の Files から移ったとき）
  cropping: string | null; // 切り抜き中の画像（要素のパス）
  altReview: string | null; // 差し替えたので、代替テキストを見直してほしい画像
  focusAlt: number; // 増えたら、画像の説明（代替テキスト）の入力欄へ移る
  cssDetail: boolean; // 右のパネルで「CSSの設定をすべて見る」を開いている（コードを書く人向け。保存しない）
  guideOpen: boolean; // 「画面の見方」を開いている（押したときだけ開く）
  zoom: number | 'fit';
  styleState: StyleState;
  scope: Scope | null; // null = 自動（その要素だけに使われているクラスなら共通）
  errors: Record<string, FileError[]>;
  good: Record<string, string>; // 最後に正しく読めた中身（エラーの間はこれを表示する）
  past: Snapshot[];
  future: Snapshot[];
  // 編集の回数（元に戻す履歴に関わる変更のたびに増える。ズーム・選択では増えない）。
  // 通知の「元に戻す」が、出したときの操作をまだ指しているかを確かめるのに使う
  editRev: number;
  saveState: SaveStatus;
  saveSession: number; // 今開いている制作物の保存の回（前の回の保存の結果を混ぜないため）
  saveRetrying: boolean;
  saveError: SaveError | null;
  editingText: string | null;
  preview: boolean;
  lastChange: { prop: string; before: string; after: string } | null; // ステータスバーに出す直前の変更
  layoutTick: number; // キャンバスの表示が変わった（枠の位置を測り直す）
  // History の操作（案の切り替えなど）の途中。理由の文を入れる。この間は、ファイル・Map・素材・名前を変える操作は何もしない
  hold: string | null;
  // この編集の回の中身が、どの案のどの回の作業か（開いたとき・切り替えに成功したときだけ変わる。履歴を読み直しても変えない）
  planBind: PlanBind;

  // bind：開いた中身がどの案の作業か（projects と histories を 1 つのトランザクションで読んだもの。履歴がなければ UNBOUND）
  openProject(p: DocProject, bind?: PlanBind): void;
  // 編集中の案を入れ替える（切り替えのトランザクションが成功したあとだけ呼ぶ）。今の案の元に戻すの記録はしまい、切り替え先の分を出す。
  // openProject と違い、改名前の名前の整理はしない。trimmed：切り替え先の記録が上限のため一部だけ残っている
  // keepView：画面（ページ・選択）をそのままにする（UX-04「別案を試す」。中身が同じなので、そのまま続けて編集できる）
  switchPlan(a: { project: DocProject; stamp: number; from: string; to: string; epoch: number; keepView?: boolean }): { trimmed: boolean };
  // 復元が確定したあとだけ呼ぶ（段階 6-6）。前の回を閉じて新しい回を開き、その案の元に戻す・やり直すの記録を空にする
  restoreWork(a: { project: DocProject; stamp: number; planId: string; epoch: number }): void;
  // 編集画面を閉じてホームへ（保存の確認は呼び出し側で済ませておく。saveUi.ts の leaveEditor を使う）
  closeEditor(): void;
  setPage(page: string): void;
  select(paths: string[]): void;
  setHover(path: string | null): void;
  // ファイルを書き換える。key が直前の変更と同じなら、元に戻すときに1回にまとめる（ドラッグ・入力中など）
  // map：Map の情報も同じ 1 回の変更として書き換える（読める Map 情報があるときだけ）。order：ページの並び順も変える。label：履歴の通知に出す名前
  // mapBase：まだ Map 情報がない制作物で map を使うときの、元にする配置（画面に出している配置）
  applyFiles(files: Record<string, string>, opts?: { origin?: ChangeOrigin; key?: string; select?: { offset: number } | string[]; remove?: string[]; map?: (m: MapData) => MapData; mapBase?: MapData; order?: string[]; label?: string }): void;
  // ファイル名を変える。changes（ほかのファイルのリンクの書き換え）・Map 情報・並び順と合わせて、1 回の変更にする
  renameFile(from: string, to: string, changes?: Record<string, string>): void;
  // Map の作業情報を書き換える（1 回の元に戻すになる）。view：自動整列の前の表示（元に戻すときに戻す）
  // force：読めない Map 情報を、利用者がはっきり選んで作り直すときだけ
  applyMap(map: MapData, opts: { label: string; key?: string; view?: MapViewPos; force?: boolean }): void;
  setWorkspace(w: Workspace): void;
  setAsset(path: string, dataUrl: string | null): void;
  // 素材をまとめて置き換える（名前の変更など）。元に戻す履歴には入れない
  setAssets(assets: Record<string, string>, retired: Record<string, string>): void;
  setProjectName(name: string): void;
  undo(): void;
  redo(): void;
  setLayout(patch: Partial<Layout>): void;
  openCode(file?: string): void;
  closeCode(): void;
  setCodeMode(mode: CodeMode): void;
  showRight(tab: 'style' | 'attrs' | 'code'): void;
  openFile(file: string, reveal?: number): void;
  closeFile(file: string): void;
  setCursor(c: StudioState['cursor']): void;
  revealAt(file: string, offset: number): void;
  set(patch: Partial<StudioState>): void;
  bumpLayout(): void;
}

const HISTORY_LIMIT = 200;
// 編集中ではない案の、元に戻すの記録（読み込み直すと消える）。合わせて PLAN_UNDO_LIMIT 回分まで（J-05）
interface PlanUndo {
  past: Snapshot[];
  future: Snapshot[];
  page: string;
  selected: string[];
  usedAt: number;
  trimmed: boolean;
}
export const PLAN_UNDO_LIMIT = 200;
const undoByPlan = new Map<string, PlanUndo>();
let undoClock = 0;
function stashUndo(planId: string, u: Omit<PlanUndo, 'usedAt' | 'trimmed'>) {
  const prev = undoByPlan.get(planId);
  undoByPlan.set(planId, { ...u, usedAt: ++undoClock, trimmed: prev?.trimmed ?? false });
  // 上限を超えたら、いちばん長く使っていない案の、古い方から捨てる
  const total = () => [...undoByPlan.values()].reduce((n, x) => n + x.past.length + x.future.length, 0);
  while (total() > PLAN_UNDO_LIMIT) {
    const oldest = [...undoByPlan.values()].filter((x) => x.past.length + x.future.length > 0).sort((a, b) => a.usedAt - b.usedAt)[0];
    if (oldest.past.length) oldest.past = oldest.past.slice(1);
    else oldest.future = oldest.future.slice(0, -1);
    oldest.trimmed = true;
  }
}
// テスト用：しまってある記録の数
export const stashedUndo = (planId: string) => undoByPlan.get(planId);
let noteSeq = 0;

// 読める Map 情報があるときだけ書き換える（まだ無い・新しい版・壊れているときは、そのまま残す）
// base：まだ Map 情報がないときに使う、画面に出している配置（Map の初めての変更で、全体を書き込む）
function editMap(meta: DocMeta, fn: (m: MapData) => MapData, base?: MapData): DocMeta {
  const r = readMap(meta.map);
  const data = r.kind === 'ok' ? r.data : r.kind === 'none' && base ? base : null;
  if (!data) return meta;
  const next = fn(data);
  return next === data && r.kind === 'ok' ? meta : { ...meta, map: next };
}
const MERGE_MS = 1500;
let lastKey: string | null = null;
let lastTime = 0;
let revealSeq = 0;

// 解析の結果を使い回す（同じ中身なら同じ結果）
const htmlCache = new Map<string, HDoc>();
const cssCache = new Map<string, CssSheet>();
function cached<T>(m: Map<string, T>, src: string, make: (s: string) => T): T {
  let v = m.get(src);
  if (!v) {
    v = make(src);
    if (m.size > 40) m.delete(m.keys().next().value as string);
    m.set(src, v);
  }
  return v;
}
export const docOf = (src: string) => cached(htmlCache, src, parseHtml);
export const sheetOf = (src: string) => cached(cssCache, src, parseCss);

function checkFile(path: string, text: string): FileError[] {
  if (isCss(path)) {
    const e = sheetOf(text).error;
    return e ? [e] : [];
  }
  if (isHtml(path)) return docOf(text).errors;
  return [];
}

function checkAll(files: Record<string, string>, prevGood: Record<string, string>) {
  const errors: Record<string, FileError[]> = {};
  const good: Record<string, string> = {};
  for (const [f, t] of Object.entries(files)) {
    const e = checkFile(f, t);
    if (e.length) {
      errors[f] = e;
      good[f] = prevGood[f] ?? t;
    } else good[f] = t;
  }
  return { errors, good };
}

const prefs = loadPrefs();
const savedLayout = (prefs.layout ?? {}) as Partial<Layout>;
const DEFAULT_LAYOUT: Layout = {
  codeOpen: false,
  codeMode: 'right',
  codeWidth: 520,
  floatRect: { x: 0, y: 0, w: 520, h: 420 },
  pin: 'none',
  leftPanel: 'add',
  leftBeforeCode: null,
  viewWidth: 1280,
  codeFocus: true,
  rightOpen: true,
  trayOpen: false,
  trayHeight: 230,
  trayPin: false,
};

// 開いたときに知らせること（画面の準備ができてから出す）
let openNotice: string | null = null;
export function takeOpenNotice(): string | null {
  const n = openNotice;
  openNotice = null;
  return n;
}

// 保存の順番と状態（制作物を開くたびに新しい回にする）
export const projectSaves = new SaveQueue({
  put: putProject,
  onChange(session, state) {
    const s = useStudio.getState();
    if (session !== s.saveSession) return; // 前の回（別の制作物・開き直す前）の結果は、今の表示に混ぜない
    if (s.saveState !== state.status || s.saveError !== state.error || s.saveRetrying !== state.retrying) useStudio.setState({ saveState: state.status, saveError: state.error, saveRetrying: state.retrying });
  },
});

// --- 画面の広さに合わせたコードの置き方 ---
// パネルの組み合わせでキャンバスが狭くなりすぎないようにする。保存している設定（codeMode・codeWidth）は変えず、
// 表示のときだけ幅を縮める・右のパネルのタブに入れる。幅は Studio.module.css の値に合わせている
export const MIN_CANVAS = 420; // キャンバスにいつも残す幅
const MIN_CODE = 320; // 右固定のコードの最小の幅
// 1366 × 768 で左右のパネルを開いても、キャンバスに 732px 以上残す（UX-03）
export const PANEL = { rail: 64, left: 248, right: 292, folded: 40, gap: 6, pad: 12 };

export interface CodeLayout {
  mode: CodeMode; // 実際の置き方
  width: number; // 右固定のコードの幅、またはタブのときの右のパネルの幅
  auto: boolean; // 画面が狭いため、設定と違う置き方・幅にしている
}

export function codeLayout(l: Pick<Layout, 'codeMode' | 'codeWidth' | 'leftPanel' | 'rightOpen'>, bodyWidth: number): CodeLayout {
  if (!bodyWidth || l.codeMode === 'float') return { mode: l.codeMode, width: l.codeWidth, auto: false };
  // 左の帯・左のパネル・すき間を引いた残り
  const side = PANEL.pad + PANEL.rail + PANEL.gap + (l.leftPanel ? PANEL.left + PANEL.gap : 0);
  const tabWidth = (auto: boolean) => {
    const w = Math.max(PANEL.right, Math.min(l.codeWidth, bodyWidth - side - PANEL.gap - MIN_CANVAS));
    return { mode: 'tab' as const, width: w, auto: auto || w < l.codeWidth };
  };
  if (l.codeMode === 'tab') return tabWidth(false);
  const right = l.rightOpen ? PANEL.right : PANEL.folded;
  const room = bodyWidth - side - PANEL.gap - right - PANEL.gap - MIN_CANVAS;
  if (room >= MIN_CODE) return { mode: 'right', width: Math.min(l.codeWidth, room), auto: room < l.codeWidth };
  return tabWidth(true);
}

export const codeLayoutOf = (s: StudioState) => codeLayout(s, s.bodyWidth);

export const useStudio = create<StudioState>()((set, get) => {
  // 変わった制作物を保存に回す（少し待ってから、最新の状態を保存する）
  const scheduleSave = () => {
    const s = get();
    if (s.project) projectSaves.change(s.saveSession, s.project);
  };

  const rememberWorkspace = () => {
    const s = get();
    if (!s.project) return;
    const ws = loadPrefs().workspace ?? {};
    ws[s.project.id] = { page: s.page, activeFile: s.activeFile, openFiles: s.openFiles, cursor: s.cursor ? { file: s.cursor.file, offset: s.cursor.offset } : null };
    savePrefs({ workspace: ws, lastProject: s.project.id });
  };

  const snapshot = (label?: string, view?: MapViewPos): Snapshot => {
    const s = get();
    return { files: s.project!.files, page: s.page, selected: s.selected, map: s.project!.meta.map, order: s.project!.meta.pageOrder, label, ws: s.workspace, view };
  };
  // 履歴の写しを今の制作物に戻す（Map の情報と並び順も戻す）
  const restoreMeta = (meta: DocMeta, snap: Snapshot): DocMeta => {
    const m = { ...meta, pageOrder: snap.order, map: snap.map };
    if (snap.order === undefined) delete m.pageOrder;
    if (snap.map === undefined) delete m.map;
    return m;
  };

  return {
    ...DEFAULT_LAYOUT,
    ...savedLayout,
    screen: 'home',
    workspace: 'editor',
    historyNote: null,
    project: null,
    page: 'index.html',
    selected: [],
    hover: null,
    activeFile: 'index.html',
    openFiles: [],
    cursor: null,
    reveal: null,
    quickOpen: false,
    rightTab: 'style',
    bodyWidth: 0,
    trayAsset: null,
    trayBroken: false,
    cropping: null,
    altReview: null,
    focusAlt: 0,
    cssDetail: false,
    guideOpen: false,
    zoom: 'fit',
    styleState: 'default',
    scope: null,
    errors: {},
    good: {},
    past: [],
    future: [],
    editRev: 0,
    saveState: 'saved',
    saveError: null,
    saveSession: 0,
    saveRetrying: false,
    editingText: null,
    preview: false,
    lastChange: null,
    layoutTick: 0,
    hold: null,
    planBind: UNBOUND,

    openProject(opened, bind = UNBOUND) {
      undoByPlan.clear();
      // ホームの縮小表示と、前に開いていた制作物の表示用 URL を解放する（画面を移るので、もう使わない）
      releaseAssetUrls((s) => s.startsWith('home:') || (s.startsWith('edit:') && s !== editScope(opened.id)));
      // 不要になった改名前の名前を整理する（条件を満たすものだけ。保存に失敗しても、保存してあるデータは元のまま）
      const c = cleanupRetired(opened.files, opened.assets, opened.meta.retiredAssets, []);
      const cleaned = c.removed.length > 0 || c.restored.length > 0 || Object.keys(c.retired).length !== Object.keys(opened.meta.retiredAssets ?? {}).length;
      const p: DocProject = cleaned ? { ...opened, assets: c.assets, meta: { ...opened.meta, retiredAssets: c.retired } } : opened;
      const ws = loadPrefs().workspace?.[p.id];
      const pages = pageList(p);
      const page = ws?.page && p.files[ws.page] !== undefined ? ws.page : p.meta.lastPage && p.files[p.meta.lastPage] !== undefined ? p.meta.lastPage : pages[0] ?? 'index.html';
      const openFiles = (ws?.openFiles ?? [page]).filter((f) => p.files[f] !== undefined);
      const activeFile = ws?.activeFile && p.files[ws.activeFile] !== undefined ? ws.activeFile : page;
      const { errors, good } = checkAll(p.files, {});
      lastKey = null;
      // 読み込んだ時点の保存の印。ほかのタブが先に保存・削除していたら、自動保存はそれを上書きしない
      const session = projectSaves.open(opened, { stamp: opened.meta.updatedAt });
      set({
        saveSession: session, saveError: null, saveRetrying: false,
        screen: 'editor', workspace: 'editor', historyNote: null, project: p, page, selected: [], hover: null, activeFile, openFiles: openFiles.length ? openFiles : [activeFile],
        cursor: null, past: [], future: [], errors, good, saveState: 'saved', editingText: null, preview: false, lastChange: null, quickOpen: false, cropping: null, altReview: null, trayAsset: null, hold: null, planBind: bind,
      });
      if (cleaned) projectSaves.change(session, p);
      logActivity({ kind: 'open', projectId: p.id, name: p.name });
      rememberWorkspace();
      // 見つからない素材があれば知らせる（素材トレイの「見つからない画像」で指定し直せる）
      const broken = scanRefs(p.files, Object.keys(p.assets)).broken.length;
      const bad = Object.keys(brokenAssets(p.assets)).length;
      const notes = [
        broken ? `見つからない画像が ${broken} 件あります（画像置き場の「見つからない画像」から指定し直せます）` : '',
        bad ? `データが壊れている画像が ${bad} 件あります（画像置き場で「画像を選び直す」と直せます）` : '',
      ].filter(Boolean);
      if (notes.length) openNotice = notes.join('。');
    },

    switchPlan({ project: p, stamp, from, to, epoch, keepView }) {
      const s = get();
      // 今の案の記録をしまい、切り替え先の記録を出す（切り替えそのものは元に戻すの記録に入れない）
      stashUndo(from, { past: s.past, future: s.future, page: s.page, selected: s.selected });
      const back = undoByPlan.get(to);
      undoByPlan.delete(to);
      // 前の回は閉じる（待っている保存と再試行を捨てる）。切り替えの前に保存は済ませてある
      projectSaves.close(s.saveSession);
      const session = projectSaves.open(p, { stamp });
      const pages = pageList(p);
      const want = keepView ? s.page : (back?.page ?? p.meta.lastPage);
      const page = want && p.files[want] !== undefined ? want : pages[0] ?? 'index.html';
      const { errors, good } = checkAll(p.files, {});
      const doc = docOf(errors[page] ? good[page] : p.files[page] ?? '');
      const openFiles = s.openFiles.filter((f) => p.files[f] !== undefined);
      lastKey = null;
      set({
        saveSession: session, saveError: null, saveRetrying: false, saveState: 'saved', hold: null, planBind: { planId: to, epoch },
        project: p, page, selected: (keepView ? s.selected : (back?.selected ?? [])).filter((x) => doc.byPath.has(x)), hover: null, past: back?.past ?? [], future: back?.future ?? [], editRev: s.editRev + 1, errors, good,
        openFiles: openFiles.length ? openFiles : [page], activeFile: p.files[s.activeFile] !== undefined ? s.activeFile : page,
        historyNote: null, editingText: null, preview: false, lastChange: null, cropping: null, altReview: null, trayAsset: null, cursor: null,
      });
      rememberWorkspace();
      return { trimmed: !!back?.trimmed };
    },

    restoreWork({ project: p, stamp, planId, epoch }) {
      const s = get();
      undoByPlan.delete(planId);
      projectSaves.close(s.saveSession);
      const session = projectSaves.open(p, { stamp });
      const pages = pageList(p);
      const page = p.files[s.page] !== undefined ? s.page : p.meta.lastPage && p.files[p.meta.lastPage] !== undefined ? p.meta.lastPage : (pages[0] ?? 'index.html');
      const { errors, good } = checkAll(p.files, {});
      const openFiles = s.openFiles.filter((f) => p.files[f] !== undefined);
      lastKey = null;
      set({
        saveSession: session, saveError: null, saveRetrying: false, saveState: 'saved', hold: null, planBind: { planId, epoch },
        project: p, page, selected: [], hover: null, past: [], future: [], editRev: s.editRev + 1, errors, good,
        openFiles: openFiles.length ? openFiles : [page], activeFile: p.files[s.activeFile] !== undefined ? s.activeFile : page,
        historyNote: null, editingText: null, preview: false, lastChange: null, cropping: null, altReview: null, trayAsset: null, cursor: null,
      });
      rememberWorkspace();
    },

    closeEditor() {
      undoByPlan.clear();
      rememberWorkspace();
      // 編集画面とプレビューの表示用 URL を解放する
      const open = get().project;
      if (open) releaseAssetUrls(editScope(open.id));
      projectSaves.close(get().saveSession);
      set({ screen: 'home', workspace: 'editor', project: null, selected: [], preview: false, saveSession: 0, saveState: 'saved', saveError: null, saveRetrying: false, past: [], future: [], hold: null, planBind: UNBOUND });
    },

    setPage(page) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const p = get().project;
      if (!p || p.files[page] === undefined || page === get().page) return;
      const openFiles = get().openFiles.includes(page) ? get().openFiles : [...get().openFiles, page];
      const activeFile = isHtml(get().activeFile) ? page : get().activeFile;
      set({ page, selected: [], hover: null, editingText: null, cropping: null, openFiles, activeFile, project: { ...p, meta: { ...p.meta, lastPage: page } } });
      scheduleSave();
      rememberWorkspace();
    },

    select(paths) {
      const cur = get().selected;
      if (cur.length === paths.length && cur.every((x, i) => x === paths[i])) return;
      const s = get();
      // ほかの要素を選んだら、切り抜きはやめる（確定していない調整は捨てる）
      // 「共通・この要素だけ」は選び直すたびに自動に戻す（前の要素で選んだ範囲が、ほかの要素に及ばないように）
      set({ selected: paths, lastChange: null, scope: null, cropping: s.cropping && paths.includes(s.cropping) ? s.cropping : null });
    },

    setHover(path) {
      if (get().hover !== path) set({ hover: path });
    },

    applyFiles(changes, opts = {}) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const s = get();
      const p = s.project;
      if (!p) return;
      const files = { ...p.files, ...changes };
      for (const r of opts.remove ?? []) delete files[r];
      if (Object.keys(changes).every((f) => p.files[f] === changes[f]) && !opts.remove?.length) return;
      const now = Date.now();
      const merge = opts.origin !== 'history' && opts.key != null && opts.key === lastKey && now - lastTime < MERGE_MS;
      const past = merge ? s.past : [...s.past, snapshot(opts.label)].slice(-HISTORY_LIMIT);
      // 消したページ・新しく作ったページの Map 情報を外す（同じ名前で作り直しても、前のページの配置や所属が混ざらないように）
      const removed = (opts.remove ?? []).filter(isHtml);
      const created = Object.keys(changes).filter((f) => isHtml(f) && p.files[f] === undefined);
      let meta: DocMeta = { ...p.meta, updatedAt: now };
      if (opts.order) meta.pageOrder = opts.order;
      if (removed.length || created.length) meta = editMap(meta, (m) => removeKeys(m, [...removed, ...created]));
      if (opts.map) meta = editMap(meta, opts.map, opts.mapBase);
      lastKey = opts.key ?? null;
      lastTime = now;
      const { errors, good } = checkAll(files, s.good);
      let selected = s.selected;
      if (Array.isArray(opts.select)) selected = opts.select;
      else if (opts.select) {
        const n = nodeStartingAt(docOf(files[s.page]), opts.select.offset);
        selected = n ? [n.path] : [];
      } else if (changes[s.page] !== undefined) {
        // 選んでいた要素がなくなったら選択を外す
        const doc = docOf(errors[s.page] ? good[s.page] : files[s.page]);
        selected = selected.filter((x) => doc.byPath.has(x));
      }
      const openFiles = s.openFiles.filter((f) => files[f] !== undefined);
      set({
        project: { ...p, files, meta }, past, future: [], editRev: s.editRev + 1, errors, good, selected,
        openFiles: openFiles.length ? openFiles : [s.page], activeFile: files[s.activeFile] !== undefined ? s.activeFile : s.page,
      });
      scheduleSave();
    },

    renameFile(from, to, changes = {}) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const s = get();
      const p = s.project;
      if (!p || p.files[from] === undefined || p.files[to] !== undefined) return;
      const files: Record<string, string> = {};
      for (const [k, v] of Object.entries({ ...p.files, ...changes })) files[k === from ? to : k] = v;
      const order = p.meta.pageOrder?.map((x) => (x === from ? to : x));
      // 古い Map 情報に同じ名前（to）が残っていたら外してから、キーを付け替える
      const meta = editMap({ ...p.meta, pageOrder: order, lastPage: p.meta.lastPage === from ? to : p.meta.lastPage, updatedAt: Date.now() }, (m) => renameKey(removeKeys(m, [to]), from, to));
      if (order === undefined) delete meta.pageOrder;
      const { errors, good } = checkAll(files, Object.fromEntries(Object.entries(s.good).map(([k, v]) => [k === from ? to : k, v])));
      set({
        project: { ...p, files, meta },
        past: [...s.past, snapshot(`${from} の名前の変更`)].slice(-HISTORY_LIMIT), future: [], editRev: s.editRev + 1,
        page: s.page === from ? to : s.page,
        activeFile: s.activeFile === from ? to : s.activeFile,
        openFiles: s.openFiles.map((f) => (f === from ? to : f)),
        good, errors,
      });
      lastKey = null;
      scheduleSave();
    },

    setAsset(path, dataUrl) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const p = get().project;
      if (!p) return;
      const assets = { ...p.assets };
      const meta = { ...p.meta, updatedAt: Date.now() };
      if (dataUrl === null) {
        delete assets[path];
        // 消した名前の「改名前の名前」の印も外す
        if (meta.retiredAssets?.[path] !== undefined) {
          meta.retiredAssets = { ...meta.retiredAssets };
          delete meta.retiredAssets[path];
        }
      } else assets[path] = dataUrl;
      set({ project: { ...p, assets, meta } });
      scheduleSave();
    },

    setAssets(assets, retired) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const p = get().project;
      if (!p) return;
      set({ project: { ...p, assets, meta: { ...p.meta, updatedAt: Date.now(), retiredAssets: retired } } });
      scheduleSave();
    },

    setProjectName(name) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const p = get().project;
      if (!p || !name.trim()) return;
      set({ project: { ...p, name: name.trim(), meta: { ...p.meta, updatedAt: Date.now() } } });
      logActivity({ kind: 'rename', projectId: p.id, name: name.trim() });
      scheduleSave();
    },

    undo() {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const s = get();
      const prev = s.past[s.past.length - 1];
      if (!prev || !s.project) return;
      lastKey = null;
      const { errors, good } = checkAll(prev.files, s.good);
      set({
        historyNote: { dir: 'undo', label: prev.label, ws: prev.ws, view: prev.view, seq: ++noteSeq },
        project: { ...s.project, files: prev.files, meta: restoreMeta(s.project.meta, prev) }, past: s.past.slice(0, -1), future: [{ ...snapshot(prev.label), ws: prev.ws, view: prev.view }, ...s.future].slice(0, HISTORY_LIMIT), editRev: s.editRev + 1,
        page: prev.files[prev.page] !== undefined ? prev.page : s.page, selected: prev.selected, errors, good, editingText: null, lastChange: null,
        openFiles: s.openFiles.filter((f) => prev.files[f] !== undefined),
        activeFile: prev.files[s.activeFile] !== undefined ? s.activeFile : prev.page,
      });
      scheduleSave();
    },

    redo() {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const s = get();
      const next = s.future[0];
      if (!next || !s.project) return;
      lastKey = null;
      const { errors, good } = checkAll(next.files, s.good);
      set({
        historyNote: { dir: 'redo', label: next.label, ws: next.ws, seq: ++noteSeq },
        project: { ...s.project, files: next.files, meta: restoreMeta(s.project.meta, next) }, past: [...s.past, { ...snapshot(next.label), ws: next.ws, view: next.view }], future: s.future.slice(1), editRev: s.editRev + 1,
        page: next.files[next.page] !== undefined ? next.page : s.page, selected: next.selected, errors, good, editingText: null, lastChange: null,
        openFiles: s.openFiles.filter((f) => next.files[f] !== undefined),
        activeFile: next.files[s.activeFile] !== undefined ? s.activeFile : next.page,
      });
      scheduleSave();
    },

    applyMap(map, opts) {
      if (get().hold) return; // History の操作（切り替えなど）の途中は変えない
      const s = get();
      const p = s.project;
      if (!p) return;
      const kind = readMap(p.meta.map).kind;
      if (kind !== 'none' && kind !== 'ok' && !opts.force) return; // 新しい版・壊れた情報は書き換えない
      const now = Date.now();
      const merge = opts.key != null && opts.key === lastKey && now - lastTime < MERGE_MS;
      lastKey = opts.key ?? null;
      lastTime = now;
      set({
        project: { ...p, meta: { ...p.meta, map, updatedAt: now } },
        past: merge ? s.past : [...s.past, snapshot(opts.label, opts.view)].slice(-HISTORY_LIMIT), future: [], editRev: s.editRev + 1,
      });
      scheduleSave();
    },

    setWorkspace(w) {
      if (get().workspace === w || !get().project) return;
      set({ workspace: w, editingText: null, cropping: null, quickOpen: false, preview: false });
    },

    setLayout(patch) {
      set(patch);
      const s = get();
      const layout: Layout = { codeOpen: s.codeOpen, codeMode: s.codeMode, codeWidth: s.codeWidth, floatRect: s.floatRect, pin: s.pin, leftPanel: s.leftPanel, leftBeforeCode: s.leftBeforeCode, viewWidth: s.viewWidth, codeFocus: s.codeFocus, rightOpen: s.rightOpen, trayOpen: s.trayOpen, trayHeight: s.trayHeight, trayPin: s.trayPin };
      savePrefs({ layout: layout as unknown as Record<string, unknown> });
    },

    // コードを開く：左の一覧は畳んで（呼び出し口は残す）、キャンバスとコードを並べる（ED-01）
    // 「タブ」のときは右のパネルのコードのタブを見せる
    openCode(file) {
      const s = get();
      if (file) get().openFile(file);
      if (codeLayoutOf(s).mode === 'tab') {
        set({ rightTab: 'code' });
        if (!s.rightOpen) get().setLayout({ rightOpen: true });
      }
      if (s.codeOpen) return;
      get().setLayout({ codeOpen: true, leftBeforeCode: s.leftPanel, leftPanel: null });
    },

    // コードを閉じる：開いていたファイルとカーソルは覚えたまま、直前のパネル配置に戻す（ED-07）
    closeCode() {
      const s = get();
      get().setLayout({ codeOpen: false, leftPanel: s.leftBeforeCode ?? s.leftPanel, leftBeforeCode: null });
      set({ quickOpen: false, rightTab: s.rightTab === 'code' ? 'style' : s.rightTab });
    },

    // コードの置き場所を変える（右のパネルのタブも合わせる）
    setCodeMode(mode) {
      const s = get();
      if (mode === s.codeMode) return;
      if (mode === 'tab') {
        get().setLayout({ codeMode: mode, rightOpen: true });
        set({ rightTab: 'code' });
      } else {
        get().setLayout({ codeMode: mode });
        if (s.rightTab === 'code') set({ rightTab: 'style' });
      }
    },

    // 右のパネルを開いて、指定のタブを見せる
    showRight(tab) {
      const s = get();
      if (tab === 'code' && !s.codeOpen) return get().openCode();
      set({ rightTab: tab });
      if (!s.rightOpen) get().setLayout({ rightOpen: true });
    },

    openFile(file, reveal) {
      const s = get();
      if (!s.project || s.project.files[file] === undefined) return;
      set({ activeFile: file, openFiles: s.openFiles.includes(file) ? s.openFiles : [...s.openFiles, file] });
      if (reveal !== undefined) get().revealAt(file, reveal);
      rememberWorkspace();
    },

    closeFile(file) {
      const s = get();
      const openFiles = s.openFiles.filter((f) => f !== file);
      const list = openFiles.length ? openFiles : [s.page];
      set({ openFiles: list, activeFile: s.activeFile === file ? list[list.length - 1] : s.activeFile });
      rememberWorkspace();
    },

    setCursor(c) {
      set({ cursor: c });
    },

    revealAt(file, offset) {
      set({ reveal: { file, offset, seq: ++revealSeq } });
    },

    set(patch) {
      set(patch);
    },

    bumpLayout() {
      set({ layoutTick: get().layoutTick + 1 });
    },
  };
});

// 表示するときに使う中身（エラーのあるファイルは、最後に正しかった中身）
export function renderFiles(s: StudioState): Record<string, string> {
  const p = s.project;
  if (!p) return {};
  if (!Object.keys(s.errors).length) return p.files;
  return { ...p.files, ...Object.fromEntries(Object.keys(s.errors).map((f) => [f, s.good[f] ?? p.files[f]])) };
}

// 表示中のページの解析結果（エラーの間は最後に正しかった中身）
export function pageDoc(s: StudioState): HDoc | null {
  const p = s.project;
  if (!p) return null;
  const src = s.errors[s.page] ? s.good[s.page] : p.files[s.page];
  return src === undefined ? null : docOf(src);
}

// 画面の変更をコードへ書くときに、エラーで止めるか（書きかけのコードを守る）
export function blockedBy(s: StudioState, file: string): FileError | null {
  return s.errors[file]?.[0] ?? null;
}
