// 比較（段階 6-6A）を開く・閉じる・2 つ選ぶ。比較は見るだけで、制作物・履歴・元に戻すの記録は変えない
import { useHistoryView, WORK } from '../../../store/historyView';
import { toast } from '../../common/Toast';
import { checkTab, planOfSel } from './planOps';

const hv = () => useHistoryView.getState();

export const MODE_KEY = 'pageedit.history.compareMode';
export type CompareMode = 'ab' | 'side';

// 自分で選んだ並べ方（保存できない環境では、開いている間だけ覚える）
let memMode: CompareMode | null = null;
export function loadCompareMode(): CompareMode | null {
  try {
    const v = localStorage.getItem(MODE_KEY);
    return v === 'ab' || v === 'side' ? v : null;
  } catch {
    return memMode;
  }
}
export function saveCompareMode(v: CompareMode | null) {
  memMode = v;
  try {
    if (v) localStorage.setItem(MODE_KEY, v);
    else localStorage.removeItem(MODE_KEY);
  } catch {
    // 保存できない環境：memMode だけで覚える
  }
}

// 自動で選ぶ並べ方（6.1）：1 枚あたりの幅 =（中央の幅 − 24）÷ 2 − 44。端末の幅に対して 0.45 以上なら左右
export function autoCompareMode(centerWidth: number, deviceWidth: number): CompareMode {
  const pane = (centerWidth - 24) / 2 - 44;
  return pane / deviceWidth >= 0.45 ? 'side' : 'ab';
}

// 比べるものが今の履歴にあるか
export function refAlive(ref: string): boolean {
  const head = hv().head;
  if (ref === WORK) return true;
  if (!head) return false;
  const pl = planOfSel(ref);
  if (pl) return head.plans.some((p) => p.id === pl && !p.archived && p.id !== head.editingPlanId);
  return head.points.some((p) => p.id === ref);
}

let opening = false;
// 比較を開く。このタブの中身と案を先に確かめる（6-5.1 の checkTab。違えば開かない）
export async function openCompare(a: string, b: string): Promise<boolean> {
  if (opening) return false;
  const head = hv().head;
  // 地点がなくても、ほかの案（「別案を試す」で作った案）があれば比べられる
  if (!head || (!head.points.length && !head.plans.some((p) => !p.archived && p.id !== head.editingPlanId))) {
    toast.info('比べるには、記録か、ほかの案が 1 つ以上必要です。「今の状態を記録」で残すか、「＋ 別案を試す」で案を増やしてください');
    return false;
  }
  if (a === b) {
    toast.warn('同じものどうしは比べられません。ほかの案か記録を選んでください');
    return false;
  }
  opening = true;
  try {
    const g = await checkTab();
    if (!g.ok) {
      toast.warn(g.reason);
      return false;
    }
    if (!refAlive(a) || !refAlive(b)) {
      toast.warn('比べるものが見つかりません（ほかの画面で変わった可能性があります）');
      return false;
    }
    const back = hv().looking;
    // 狭い画面では、左のパネルを閉じて比べる場所を広くする（設定には残さない。閉じたら戻す）
    const autoLeft = hv().left && typeof window !== 'undefined' && window.innerWidth < 1500;
    hv().set({ cmp: { a, b, back, autoLeft }, looking: null, tray: [], ...(autoLeft ? { left: false } : {}) });
    return true;
  } finally {
    opening = false;
  }
}

// 比較の初めの組み合わせ：選んでいるもの × いまの作業（いまの作業を選んでいれば、最新の地点）
export function defaultPair(): [string, string] | null {
  const head = hv().head;
  if (!head) return null;
  const sel = hv().sel;
  const latest = head.points.slice().sort((x, y) => y.createdAt - x.createdAt)[0];
  if (sel !== WORK && refAlive(sel)) return [sel, WORK];
  const main = head.mainPlanId !== head.editingPlanId ? `work:${head.mainPlanId}` : null;
  if (main && refAlive(main)) return [main, WORK];
  if (latest) return [latest.id, WORK];
  // 地点がなくても、ほかの案があれば、その案のいまの作業と比べる（UX-04「別案を試す」で作った案）
  const other = head.plans.find((p) => !p.archived && p.id !== head.editingPlanId);
  return other && refAlive(`work:${other.id}`) ? [`work:${other.id}`, WORK] : null;
}

export function closeCompare() {
  const c = hv().cmp;
  if (!c) return;
  hv().set({ cmp: null, looking: c.back && hv().head?.points.some((p) => p.id === c.back) ? c.back : null, ...(c.autoLeft ? { left: true } : {}) });
}

// 2 つ選んで比較（4.8）：3 つ目を選ぶと、いちばん古いものと入れ替える。もう一度選ぶと外す
export function toggleTray(ref: string) {
  const t = hv().tray;
  if (t.includes(ref)) hv().set({ tray: t.filter((x) => x !== ref) });
  else hv().set({ tray: [...t, ref].slice(-2) });
}
