// History（保存地点・制作案）の画面の状態。履歴の一覧（head）は IndexedDB から読んだものを持つだけで、ここでは書き換えない。
// ただし head.editingPlanId は、いつも「このタブが編集している案」にそろえて持つ（tabPlan.ts の seenHead。ほかのタブが切り替えたら stale に記録）。
// 並べ方・パネルの開閉はユーザー設定（StudioPrefs.history）に 1 つだけ覚える（DH-U02）。保存地点には入れない
import { create } from 'zustand';
import type { HistoryHead } from '../history/types';
import { hashAvailable } from '../history/hash';
import { loadHead } from '../history/historyDB';
import { loadPrefs, savePrefs } from './docStorage';
import { seenHead } from './tabPlan';

export type HistoryMode = 'map' | 'list';
// unavailable：このブラウザーでは使えない（crypto.subtle がない）／future：新しい版の履歴／broken：読めない／error：読み込みの失敗
export type HistoryStatus = 'idle' | 'loading' | 'ready' | 'unavailable' | 'future' | 'broken' | 'error';
export type PointKindFilter = 'all' | 'normal' | 'backup';

export const WORK = 'work'; // 選択：いまの作業

export interface CompareSel {
  a: string;
  b: string;
  back: string | null;
  wide?: boolean; // 左右のパネルを閉じて広く表示
  autoLeft?: boolean; // 狭い画面のため、比較を開いたときに左のパネルを閉じた（閉じたら戻す）
}
// メインにする案と、確認で見せた中身（採用する中身が、見せたものより新しくならないように）
export interface MainAsk {
  planId: string;
  stamp?: number; // 編集中の案：いまの作業の保存の印
  workUpdatedAt?: number; // 編集中ではない案：その案の作業の日時
}

interface HistoryViewState {
  projectId: string | null;
  status: HistoryStatus;
  reason: string;
  head: HistoryHead | null;
  stale: string | null; // ほかのタブで編集中の案が切り替わった（その案の名前）。このタブの中身は古い
  staleId: string | null; // そのときの、ほかのタブで編集中の案の ID
  mode: HistoryMode;
  left: boolean;
  right: boolean;
  sel: string; // WORK か地点の ID
  q: string;
  kind: PointKindFilter;
  memoOnly: boolean;
  looking: string | null; // 確認（読み取り専用）で開いている地点
  dialog: boolean; // 地点を保存するダイアログ
  branchFrom: string | null; // 別案を作るダイアログ（元にする地点）
  exportOpen: boolean; // 書き出す案を選ぶダイアログ
  planEdit: string | null; // 名前とメモを変え始める案（左のメニューから）
  saving: boolean;
  // 比較（段階 6-6）。a・b：比べるもの（WORK・'work:案の ID'・地点の ID）。back：比較の前に確認していた地点（閉じたら戻る）
  cmp: CompareSel | null;
  tray: string[]; // 履歴マップで比較に選んだもの（2 つまで）
  branchMain: boolean; // 別案を作るダイアログを「新しい案を作ってメインにする」で開いた
  mainAsk: MainAsk | null; // メインにする確認
  restoreAsk: string | null; // 復元の確認（地点の ID）
  delAsk: { kind: 'point' | 'plan'; id: string } | null; // 削除の確認
  capOpen: boolean; // 容量の内訳
  // 履歴マップで折りたたんでいる案（画面の中だけ。保存データ・元に戻すの記録には入れない。別の制作物を開いたら戻す）
  folded: Record<string, true>;
  focusSeq: number; // 増えたら検索の欄へ
  load(projectId: string, force?: boolean): Promise<void>;
  setHead(head: HistoryHead | null): void;
  fold(planId: string, on: boolean): void;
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

// 比較・確認のダイアログを閉じた状態（別の制作物を開いたとき）
export const CLOSED = { cmp: null, tray: [], branchMain: false, mainAsk: null, restoreAsk: null, delAsk: null, capOpen: false } satisfies Partial<HistoryViewState>;

// 選択が今の履歴にあるか（なければ、いまの作業に戻す）。'work:案の ID'：編集中ではない案のいまの作業
function validSel(head: HistoryHead | null, sel: string): string {
  if (sel === WORK || !head) return WORK;
  if (sel.startsWith('work:')) {
    const plan = head.plans.find((p) => p.id === sel.slice(5));
    return plan && !plan.archived && plan.id !== head.editingPlanId ? sel : WORK;
  }
  return head.points.some((p) => p.id === sel) ? sel : WORK;
}

export const useHistoryView = create<HistoryViewState>()((set, get) => ({
  projectId: null,
  status: 'idle',
  reason: '',
  head: null,
  stale: null,
  staleId: null,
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
  branchFrom: null,
  exportOpen: false,
  planEdit: null,
  saving: false,
  cmp: null,
  tray: [],
  branchMain: false,
  mainAsk: null,
  restoreAsk: null,
  delAsk: null,
  capOpen: false,
  folded: {},
  focusSeq: 0,
  async load(projectId, force = false) {
    const s = get();
    if (!force && s.projectId === projectId && s.status !== 'idle' && s.status !== 'error') return;
    const seq = ++loadSeq;
    const fresh = s.projectId !== projectId;
    set({ projectId, status: 'loading', reason: '', ...(fresh ? { head: null, stale: null, staleId: null, sel: WORK, q: '', looking: null, dialog: false, branchFrom: null, exportOpen: false, saving: false, folded: {}, ...CLOSED } : {}) });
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
        // 読んでいるあいだに、もっと新しい履歴が入っていたら（切り替え・地点の保存のあと）、古い方で戻さない
        const now = get().head;
        if (r.kind === 'ok' && now && now.projectId === projectId && r.head.rev < now.rev) {
          set({ status: 'ready' });
          return;
        }
        const seen = seenHead(r.kind === 'ok' ? r.head : null);
        set({ status: 'ready', ...seen, sel: validSel(seen.head, get().sel) });
      }
    } catch (e) {
      if (seq !== loadSeq) return;
      set({ status: 'error', reason: `履歴を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）` });
    }
  },
  setHead(head) {
    const seen = seenHead(head);
    set({ ...seen, status: 'ready', sel: validSel(seen.head, get().sel) });
  },
  fold(planId, on) {
    const f = { ...get().folded };
    if (on) f[planId] = true;
    else delete f[planId];
    set({ folded: f });
  },
  patch(p) {
    set(p);
    const s = get();
    savePrefs({ history: { mode: s.mode, left: s.left, right: s.right } });
  },
  set(p) {
    // 履歴を入れるときは、このタブの案にそろえる
    set('head' in p ? { ...p, ...seenHead(p.head ?? null) } : p);
  },
}));

// 制作物を閉じた・別の制作物を開いたとき
export function resetHistoryView() {
  loadSeq++;
  useHistoryView.setState({ projectId: null, status: 'idle', reason: '', head: null, stale: null, staleId: null, sel: WORK, q: '', looking: null, dialog: false, branchFrom: null, exportOpen: false, saving: false, folded: {}, ...CLOSED });
}
