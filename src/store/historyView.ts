// History（保存地点・制作案）の画面の状態。履歴の一覧（head）は IndexedDB から読んだものを持つだけで、ここでは書き換えない。
// 並べ方・パネルの開閉はユーザー設定（StudioPrefs.history）に 1 つだけ覚える（DH-U02）。保存地点には入れない
import { create } from 'zustand';
import type { HistoryHead } from '../history/types';
import { hashAvailable } from '../history/hash';
import { loadHead } from '../history/historyDB';
import { loadPrefs, savePrefs } from './docStorage';

export type HistoryMode = 'map' | 'list';
// unavailable：このブラウザーでは使えない（crypto.subtle がない）／future：新しい版の履歴／broken：読めない／error：読み込みの失敗
export type HistoryStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'future' | 'broken' | 'error';
export type PointKindFilter = 'all' | 'normal' | 'backup';

export const WORK = 'work'; // 選択：いまの作業

interface HistoryViewState {
  projectId: string | null;
  status: HistoryStatus;
  reason: string;
  head: HistoryHead | null;
  mode: HistoryMode;
  left: boolean;
  right: boolean;
  sel: string; // WORK か地点の ID
  q: string;
  kind: PointKindFilter;
  memoOnly: boolean;
  looking: string | null; // 確認（読み取り専用）で開いている地点
  dialog: boolean; // 地点を保存するダイアログ
  saving: boolean;
  focusSeq: number; // 増えたら検索の欄へ
  load(projectId: string, force?: boolean): Promise<void>;
  setHead(head: HistoryHead | null): void;
  patch(p: Partial<Pick<HistoryViewState, 'mode' | 'left' | 'right'>>): void;
  set(p: Partial<HistoryViewState>): void;
}

function readPrefs(): Partial<Pick<HistoryViewState, 'mode' | 'left' | 'right'>> {
  const v = loadPrefs().history;
  if (!v || typeof v !== 'object') return {};
  const out: Partial<Pick<HistoryViewState, 'mode' | 'left' | 'right'>> = {};
  if (v.mode === 'map' || v.mode === 'list') out.mode = v.mode;
  if (typeof v.left === 'boolean') out.left = v.left;
  if (typeof v.right === 'boolean') out.right = v.right;
  return out;
}

let loadSeq = 0;

export const useHistoryView = create<HistoryViewState>()((set, get) => ({
  projectId: null,
  status: 'idle',
  reason: '',
  head: null,
  mode: 'map',
  left: true,
  right: true,
  ...readPrefs(),
  sel: WORK,
  q: '',
  kind: 'all',
  memoOnly: false,
  looking: null,
  dialog: false,
  saving: false,
  focusSeq: 0,
  async load(projectId, force = false) {
    const s = get();
    if (!force && s.projectId === projectId && s.status !== 'idle' && s.status !== 'error') return;
    const seq = ++loadSeq;
    const fresh = s.projectId !== projectId;
    set({ projectId, status: 'loading', reason: '', ...(fresh ? { head: null, sel: WORK, q: '', looking: null, dialog: false, saving: false } : {}) });
    if (!hashAvailable()) {
      set({ status: 'unavailable', reason: 'このブラウザー（または開き方）では、保存地点を使えません。https で開くか、デスクトップ版を使ってください。編集と自動保存はこれまでどおり使えます' });
      return;
    }
    try {
      const r = await loadHead(projectId);
      if (seq !== loadSeq || get().projectId !== projectId) return; // 別の制作物に移った
      if (r.kind === 'future') set({ status: 'future', head: null, reason: '新しい版の PageEdit で作られた履歴のため、表示できません（書き換えもしません）。編集と自動保存はこれまでどおり使えます' });
      else if (r.kind === 'broken') set({ status: 'broken', head: null, reason: `履歴を読めません（${r.reason}）。履歴は書き換えずに残しています。編集と自動保存はこれまでどおり使えます` });
      else {
        const head = r.kind === 'ok' ? r.head : null;
        const sel = get().sel;
        set({ status: 'ready', head, sel: sel === WORK || head?.points.some((p) => p.id === sel) ? sel : WORK });
      }
    } catch (e) {
      if (seq !== loadSeq) return;
      set({ status: 'error', reason: `履歴を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）` });
    }
  },
  setHead(head) {
    set({ head, status: 'ready' });
  },
  patch(p) {
    set(p);
    const s = get();
    savePrefs({ history: { mode: s.mode, left: s.left, right: s.right } });
  },
  set(p) {
    set(p);
  },
}));

// 制作物を閉じた・別の制作物を開いたとき
export function resetHistoryView() {
  loadSeq++;
  useHistoryView.setState({ projectId: null, status: 'idle', reason: '', head: null, sel: WORK, q: '', looking: null, dialog: false, saving: false });
}
