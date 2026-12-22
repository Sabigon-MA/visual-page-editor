// Page Flow の表示の状態（見方・選んだリンク・絞り込み・表示位置・コード欄）と、href の下書き。
// 表示の状態はユーザー設定（StudioPrefs.map[制作物].flow）に覚える。下書きと遷移テストはメモリの中だけ（保存しない・履歴に入れない）
import { create } from 'zustand';
import type { FlowTarget, LinkStatus } from '../doc/links';
import { loadPrefs, savePrefs } from './docStorage';
import { useStudio, type MapViewPos } from './studio';

export type FlowMode = 'graph' | 'list' | 'page';
export type FlowFilter = 'all' | LinkStatus;

export interface FlowPrefs {
  mode: FlowMode;
  sel: string | null; // 選んだリンク（LinkItem.id）
  page: string | null; // 選んだページ（ファイル）・構想（'c:…'）
  detail: string | null; // ページ詳細で見ているページ
  filter: FlowFilter;
  view: MapViewPos | null;
  code: boolean; // 下のコード欄を開いているか
}

// href の下書き（未確定の入力）。base は下書きを始めたときのリンク、page はそのときのページの HTML
// （あとでそのページの HTML が少しでも変わったら「古い下書き」として適用しない）
export interface FlowDraft {
  linkId: string;
  base: FlowTarget;
  page: string;
  value: string;
  session: number; // 制作物を開いた回（別の制作物に混ぜない）
}

// 遷移テスト（訪問者として移動してみる）。履歴にも保存にも入れない
export interface FlowTestState {
  list: { page: string; hash: string; missing?: string }[];
  at: number;
  problems: { key: string; text: string; page: string; note: string; linkId: string | null; fixed?: boolean }[];
  paused: boolean; // 「このリンクを直す」で一時停止中
  width: number | null;
  before: { mode: FlowMode; sel: string | null; page: string | null; view: MapViewPos | null }; // テストの前の見方（終えたら戻す）
}

interface FlowViewState extends FlowPrefs {
  projectId: string | null;
  connecting: { linkId: string; via: 'drag' | 'click' } | null; // つないでいる途中
  picker: string | null; // 行き先の選び方を開いているリンク
  drafts: Record<string, FlowDraft>;
  test: FlowTestState | null;
  fitSeq: number;
  reveal: { key: string; seq: number } | null; // このページ（カード）が見える位置へ
  load(projectId: string): void;
  patch(p: Partial<FlowPrefs>): void;
  set(p: Partial<FlowViewState>): void;
  setDraft(d: FlowDraft | null, linkId: string): void;
}

const DEFAULTS: FlowPrefs = { mode: 'graph', sel: null, page: null, detail: null, filter: 'all', view: null, code: true };

function read(projectId: string): Partial<FlowPrefs> {
  const v = loadPrefs().map?.[projectId]?.flow as Record<string, unknown> | undefined;
  if (!v || typeof v !== 'object') return {};
  const out: Partial<FlowPrefs> = {};
  if (v.mode === 'graph' || v.mode === 'list' || v.mode === 'page') out.mode = v.mode;
  for (const k of ['sel', 'page', 'detail'] as const) if (typeof v[k] === 'string') out[k] = v[k] as string;
  if (['all', 'ok', 'none', 'broken', 'check'].includes(v.filter as string)) out.filter = v.filter as FlowFilter;
  const vw = v.view as MapViewPos | null;
  if (vw && [vw.x, vw.y, vw.z].every((n) => typeof n === 'number' && Number.isFinite(n)) && vw.z > 0) out.view = { x: vw.x, y: vw.y, z: vw.z };
  if (typeof v.code === 'boolean') out.code = v.code;
  return out;
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useFlowView.getState();
    if (!s.projectId) return;
    const all = loadPrefs().map ?? {};
    const flow: FlowPrefs = { mode: s.mode, sel: s.sel, page: s.page, detail: s.detail, filter: s.filter, view: s.view, code: s.code };
    all[s.projectId] = { ...all[s.projectId], flow };
    savePrefs({ map: all });
  }, 400);
}

export const useFlowView = create<FlowViewState>()((set, get) => ({
  ...DEFAULTS,
  projectId: null,
  connecting: null,
  picker: null,
  drafts: {},
  test: null,
  fitSeq: 0,
  reveal: null,
  load(projectId) {
    if (get().projectId === projectId) return;
    // 別の制作物に移ったら、前の制作物の下書き・テストは使わない
    set({ ...DEFAULTS, ...read(projectId), projectId, connecting: null, picker: null, drafts: {}, test: null, reveal: null });
  },
  patch(p) {
    set(p);
    persist();
  },
  set(p) {
    set(p);
  },
  setDraft(d, linkId) {
    const drafts = { ...get().drafts };
    if (d) drafts[linkId] = d;
    else delete drafts[linkId];
    set({ drafts });
  },
}));

// 今の制作物に、まだ HTML に書き込んでいない下書きがあるか（制作物を閉じる前の確認に使う）
export function pendingDrafts(): FlowDraft[] {
  const session = useStudio.getState().saveSession;
  return Object.values(useFlowView.getState().drafts).filter((d) => d.session === session);
}
