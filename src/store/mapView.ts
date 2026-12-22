// Map の表示の状態（タブ・選択・表示位置と倍率・たたんだグループ・パネルの開閉・線の出し方・検索）。
// 編集の履歴と制作物（DocMeta.map）には入れず、ユーザー設定（StudioPrefs.map）に制作物ごとに覚える。
import { create } from 'zustand';
import { loadPrefs, savePrefs } from './docStorage';
import type { MapViewPos } from './studio';

export type MapTab = 'pages' | 'flow' | 'components' | 'files';
export type LinkLines = 'sel' | 'all' | 'off';

export interface MapPrefs {
  tab: MapTab;
  sel: string[]; // 選んでいるカード（ページのパス・'c:構想'・'m:メモ'・'g:グループ'）
  view: MapViewPos | null; // null = 全体が見えるように合わせる
  collapsed: string[]; // 左の一覧でたたんだグループ
  left: boolean;
  right: boolean;
  lines: LinkLines;
}

interface MapViewState extends MapPrefs {
  projectId: string | null;
  q: string; // 検索の文字（覚えない）
  fitSeq: number; // 増えたら全体が見えるように合わせる
  focusSeq: number; // 増えたら、選んだものの入力欄へ
  reveal: { key: string; seq: number } | null; // このカードが見える位置へ動かす
  hotLink: string | null; // 1 本だけ強調する線（'from>to'。右の詳細のリンクの行にフォーカス・ポインターがあるとき。保存しない）
  // 制作物を Map で開いた。初めてなら、覚えている状態（なければ Editor で編集中のページを選んだ状態）にする
  load(projectId: string, editorPage: string): void;
  patch(p: Partial<MapPrefs & { q: string; focusSeq: number }>): void;
  select(keys: string[]): void;
  fit(): void;
}

const DEFAULTS: MapPrefs = { tab: 'pages', sel: [], view: null, collapsed: [], left: true, right: true, lines: 'sel' };

function read(projectId: string): Partial<MapPrefs> | null {
  const v = loadPrefs().map?.[projectId];
  if (!v || typeof v !== 'object') return null;
  const out: Partial<MapPrefs> = {};
  if (v.tab === 'pages' || v.tab === 'flow' || v.tab === 'components' || v.tab === 'files') out.tab = v.tab;
  if (Array.isArray(v.sel)) out.sel = v.sel.filter((x): x is string => typeof x === 'string');
  const vw = v.view as MapViewPos | null;
  if (vw && [vw.x, vw.y, vw.z].every((n) => typeof n === 'number' && Number.isFinite(n)) && vw.z > 0) out.view = { x: vw.x, y: vw.y, z: vw.z };
  if (Array.isArray(v.collapsed)) out.collapsed = v.collapsed.filter((x): x is string => typeof x === 'string');
  if (typeof v.left === 'boolean') out.left = v.left;
  if (typeof v.right === 'boolean') out.right = v.right;
  if (v.lines === 'sel' || v.lines === 'all' || v.lines === 'off') out.lines = v.lines;
  return out;
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useMapView.getState();
    if (!s.projectId) return;
    const all = loadPrefs().map ?? {};
    // ほかの画面（Page Flow など）が同じ場所に覚えている項目は残す
    all[s.projectId] = { ...all[s.projectId], tab: s.tab, sel: s.sel, view: s.view, collapsed: s.collapsed, left: s.left, right: s.right, lines: s.lines };
    savePrefs({ map: all });
  }, 400);
}

export const useMapView = create<MapViewState>()((set, get) => ({
  ...DEFAULTS,
  projectId: null,
  q: '',
  fitSeq: 0,
  focusSeq: 0,
  reveal: null,
  hotLink: null,
  load(projectId, editorPage) {
    if (get().projectId === projectId) return;
    const saved = read(projectId);
    // 1366 幅などでは右のパネルを最初は閉じて、キャンバスを広くする
    const right = saved?.right ?? window.innerWidth >= 1500;
    set({ ...DEFAULTS, right, ...saved, sel: saved?.sel ?? [editorPage], projectId, q: '', reveal: null, hotLink: null });
  },
  patch(p) {
    set(p);
    persist();
  },
  select(keys) {
    const cur = get().sel;
    if (cur.length === keys.length && cur.every((k, i) => k === keys[i])) return;
    set({ sel: keys });
    persist();
  },
  fit() {
    set({ fitSeq: get().fitSeq + 1 });
  },
}));

// 制作物を閉じた・別の制作物を開いたときに、前の制作物の表示の状態を使わないようにする
export function resetMapView() {
  useMapView.setState({ ...DEFAULTS, projectId: null, q: '' });
}
