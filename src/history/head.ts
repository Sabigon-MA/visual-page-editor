// 履歴の一覧（HistoryHead）を読む・変える関数。画面にも IndexedDB にも依存しない
import { newId } from '../doc/samples';
import { HISTORY_FORMAT, HISTORY_VERSION, type HistoryHead, type PlanInfo, type PointInfo } from './types';

export const DEFAULT_PLAN_NAME = 'メインの案';

export const newPlanId = () => `pl_${newId().slice(2)}`;
export const newPointId = () => `pt_${newId().slice(2)}`;

// 保存してある head の状態
// none：まだ履歴がない／ok：読める／future：新しい版（表示も書き換えもしない）／broken：形が読めない（書き換えない）
export type HeadRead = { kind: 'none' } | { kind: 'ok'; head: HistoryHead } | { kind: 'future'; v: number } | { kind: 'broken'; reason: string };

export function readHead(raw: unknown): HeadRead {
  if (raw === undefined || raw === null) return { kind: 'none' };
  const h = raw as Partial<HistoryHead>;
  if (typeof h !== 'object' || h.format !== HISTORY_FORMAT || typeof h.v !== 'number') return { kind: 'broken', reason: '履歴の形式が読めません' };
  if (h.v > HISTORY_VERSION) return { kind: 'future', v: h.v };
  if (typeof h.projectId !== 'string' || typeof h.rev !== 'number' || typeof h.workEpoch !== 'number' || !Array.isArray(h.plans) || !Array.isArray(h.points)) return { kind: 'broken', reason: '履歴の情報が欠けています' };
  const plans = h.plans as PlanInfo[];
  if (!plans.some((p) => p && p.id === h.mainPlanId) || !plans.some((p) => p && p.id === h.editingPlanId)) return { kind: 'broken', reason: 'メインまたは編集中の案が見つかりません' };
  for (const p of h.points as PointInfo[]) {
    if (!p || typeof p.id !== 'string' || typeof p.planId !== 'string' || typeof p.name !== 'string' || typeof p.fp !== 'string' || typeof p.createdAt !== 'number') return { kind: 'broken', reason: '保存地点の情報が壊れています' };
  }
  return { kind: 'ok', head: h as HistoryHead };
}

export const editingPlan = (h: HistoryHead): PlanInfo => h.plans.find((p) => p.id === h.editingPlanId)!;
export const mainPlan = (h: HistoryHead): PlanInfo => h.plans.find((p) => p.id === h.mainPlanId)!;
export const pointsOf = (h: HistoryHead, planId: string): PointInfo[] => h.points.filter((p) => p.planId === planId).sort((a, b) => a.createdAt - b.createdAt);

// 最初の地点を保存したときの head（案を 1 つ作り、メイン＝編集中にする）
export function createHead(projectId: string, planName: string, point: Omit<PointInfo, 'planId' | 'parentId'>, now: number): HistoryHead {
  const planId = newPlanId();
  const plan: PlanInfo = { id: planId, name: planName.trim() || DEFAULT_PLAN_NAME, memo: '', createdAt: now, fromPointId: null, basePointId: point.id, archived: false, workUpdatedAt: now };
  return { format: HISTORY_FORMAT, v: HISTORY_VERSION, projectId, rev: 1, mainPlanId: planId, editingPlanId: planId, workEpoch: 1, plans: [plan], points: [{ ...point, planId, parentId: null }], createdAt: now };
}

// 編集中の案に地点を足す（親は同じ案の最後の地点。なければ分かれ目）
export function addPoint(h: HistoryHead, point: Omit<PointInfo, 'planId' | 'parentId'>, now: number): HistoryHead {
  const plan = editingPlan(h);
  const last = pointsOf(h, plan.id).pop();
  const info: PointInfo = { ...point, planId: plan.id, parentId: last?.id ?? plan.fromPointId };
  return { ...h, rev: h.rev + 1, points: [...h.points, info], plans: h.plans.map((p) => (p.id === plan.id ? { ...p, basePointId: point.id, workUpdatedAt: now } : p)) };
}

// 名前とメモだけを変える（地点の中身と指紋は変えない）。地点がなければ null
export function editPointText(h: HistoryHead, id: string, text: { name: string; memo: string }): HistoryHead | null {
  if (!h.points.some((p) => p.id === id)) return null;
  return { ...h, rev: h.rev + 1, points: h.points.map((p) => (p.id === id ? { ...p, name: text.name.trim() || p.name, memo: text.memo } : p)) };
}
