// 履歴の一覧（HistoryHead）を読む・変える関数。画面にも IndexedDB にも依存しない
import { newId } from '../doc/samples';
import { HISTORY_FORMAT, HISTORY_VERSION, type HistoryHead, type PlanInfo, type PointInfo } from './types';

// 最初の案の名前。「メイン」は案の役割を示す札（mainPlanId）で、名前とは分ける（UX-04）。
// 以前の既定の名前「メインの案」で作られた案は、そのまま残す（名前は変えない）
export const DEFAULT_PLAN_NAME = 'デザイン案 1';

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

// 地点から別案を作る（分かれ目＝その地点。編集中の案とメインは変えない）
// main：新しい案をメインにする（地点から新しい案を作ってメインにする。編集中の案は変えない）
export function addPlan(h: HistoryHead, plan: { id: string; name: string; memo: string; fromPointId: string }, now: number, main = false): HistoryHead {
  const info: PlanInfo = { id: plan.id, name: plan.name.trim() || '新しい案', memo: plan.memo, createdAt: now, fromPointId: plan.fromPointId, basePointId: plan.fromPointId, archived: false, workUpdatedAt: now };
  return { ...h, rev: h.rev + 1, plans: [...h.plans, info], ...(main ? { mainPlanId: plan.id } : {}) };
}

// --- UX-04：別案を試す（保存地点がなくても、いまの作業から案を作ってすぐ切り替える） ---

// 自動で付ける名前：案の数の次の番号から（最初の案が「デザイン案 1」なら、別案は「デザイン案 2」「デザイン案 3」…）。
// 履歴がないとき（h が null）は、いまの作業が「デザイン案 1」になるので「デザイン案 2」。
// しまった案も含めて、ほかの案の名前と重なる番号は飛ばす。今ある案の名前は変えない
export const QUICK_PLAN_PREFIX = 'デザイン案 ';
export function quickPlanName(h: HistoryHead | null): string {
  const used = new Set((h?.plans ?? []).map((p) => p.name.trim()));
  let n = (h?.plans.length ?? 1) + 1;
  while (used.has(`${QUICK_PLAN_PREFIX}${n}`)) n++;
  return `${QUICK_PLAN_PREFIX}${n}`;
}

// 地点のない head（まだ履歴がない制作物で「別案を試す」を押したとき）。いまの作業を最初の案にする
export function createEmptyHead(projectId: string, planId: string, now: number): HistoryHead {
  const plan: PlanInfo = { id: planId, name: DEFAULT_PLAN_NAME, memo: '', createdAt: now, fromPointId: null, basePointId: null, archived: false, workUpdatedAt: now };
  return { format: HISTORY_FORMAT, v: HISTORY_VERSION, projectId, rev: 1, mainPlanId: planId, editingPlanId: planId, workEpoch: 1, plans: [plan], points: [], createdAt: now };
}

// 編集中の案のいまの作業から別案を作り、その案に切り替える（メインは変えない）。
// fp：いまの作業の指紋。元にした地点と同じなら、その地点を分かれ目にする（地点は足さない）。
// 違えば分かれ目の地点はなし（null）とし、元の案の ID と、そのときの指紋を残す（ありもしない分かれ目を見せない）
export function addQuickPlan(h: HistoryHead, plan: { id: string; name: string }, fp: string, now: number): HistoryHead {
  const from = editingPlan(h);
  const base = from.basePointId ? h.points.find((p) => p.id === from.basePointId && p.planId === from.id) : undefined;
  const same = !!base && base.fp === fp;
  const info: PlanInfo = same
    ? { id: plan.id, name: plan.name, memo: '', createdAt: now, fromPointId: base!.id, basePointId: base!.id, archived: false, workUpdatedAt: now }
    : { id: plan.id, name: plan.name, memo: '', createdAt: now, fromPointId: null, basePointId: null, archived: false, workUpdatedAt: now, fromPlanId: from.id, fromFp: fp };
  return {
    ...h,
    rev: h.rev + 1,
    editingPlanId: plan.id,
    workEpoch: h.workEpoch + 1,
    plans: [...h.plans.map((p) => (p.id === from.id ? { ...p, workUpdatedAt: now } : p)), info],
  };
}

// 最初の案か（地点からも、ほかの案の作業からも分かれていない、いちばん古い案）
export function isFirstPlan(h: HistoryHead, plan: PlanInfo): boolean {
  if (plan.fromPointId || plan.fromPlanId) return false;
  const roots = h.plans.filter((p) => !p.fromPointId && !p.fromPlanId).sort((a, b) => a.createdAt - b.createdAt);
  return roots[0]?.id === plan.id;
}

// 編集中の案を切り替える（回を必ず変える：日時ではなく 1 つ増やす）
export function switchHead(h: HistoryHead, to: string, now: number): HistoryHead {
  return { ...h, rev: h.rev + 1, editingPlanId: to, workEpoch: h.workEpoch + 1, plans: h.plans.map((p) => (p.id === h.editingPlanId ? { ...p, workUpdatedAt: now } : p)) };
}

// しまえない理由（しまえるなら null）
export function archiveBlocked(h: HistoryHead, planId: string): string | null {
  if (planId === h.mainPlanId) return 'メインの案はしまえません';
  if (planId === h.editingPlanId) return '編集中の案はしまえません。先にほかの案に切り替えてください';
  return null;
}

// しまう・再表示する（一覧から隠すだけ。地点と容量は変わらない）
export function setArchived(h: HistoryHead, planId: string, archived: boolean, now: number): HistoryHead | null {
  if (!h.plans.some((p) => p.id === planId)) return null;
  if (archived && archiveBlocked(h, planId)) return null;
  return { ...h, rev: h.rev + 1, plans: h.plans.map((p) => (p.id === planId ? (archived ? { ...p, archived: true, archivedAt: now } : { ...p, archived: false, archivedAt: undefined }) : p)) };
}

// 案の名前とメモを変える（中身は変えない）。案がなければ null
export function editPlanText(h: HistoryHead, id: string, text: { name: string; memo: string }): HistoryHead | null {
  if (!h.plans.some((p) => p.id === id)) return null;
  return { ...h, rev: h.rev + 1, plans: h.plans.map((p) => (p.id === id ? { ...p, name: text.name.trim() || p.name, memo: text.memo } : p)) };
}

// --- 段階 6-6：メイン・復元・削除 ---

// メインにする案を変える（mainPlanId だけ。編集中の案・ファイル・地点は変えない）
export function setMain(h: HistoryHead, planId: string): HistoryHead | null {
  const p = h.plans.find((x) => x.id === planId);
  if (!p || p.archived) return null;
  return { ...h, rev: h.rev + 1, mainPlanId: planId };
}

// 復元が確定したときの head：回を変え、その案の元にした地点を戻した地点にする
export function restoreHead(h: HistoryHead, planId: string, pointId: string, now: number): HistoryHead {
  return { ...h, rev: h.rev + 1, workEpoch: h.workEpoch + 1, plans: h.plans.map((p) => (p.id === planId ? { ...p, basePointId: pointId, workUpdatedAt: now } : p)) };
}

// 地点を削除できない理由（できるなら null）。分かれ目の地点は消せない（分かれた案の元が分からなくなる）
export function pointDeleteBlocked(h: HistoryHead, pointId: string): string | null {
  if (!h.points.some((p) => p.id === pointId)) return 'この保存地点が見つかりません';
  const forks = h.plans.filter((p) => p.fromPointId === pointId);
  if (forks.length) return `この地点から分かれた案（${forks.map((p) => `「${p.name}」`).join('・')}）があるため、削除できません`;
  return null;
}

// 地点を消した head：このあとの地点の 1 つ前を、消した地点の 1 つ前につなぎ直す。元にした地点だったら、元は分からない（null）にする
export function removePoint(h: HistoryHead, pointId: string): HistoryHead | null {
  if (pointDeleteBlocked(h, pointId)) return null;
  const gone = h.points.find((p) => p.id === pointId)!;
  return {
    ...h,
    rev: h.rev + 1,
    points: h.points.filter((p) => p.id !== pointId).map((p) => (p.parentId === pointId ? { ...p, parentId: gone.parentId } : p)),
    plans: h.plans.map((p) => (p.basePointId === pointId ? { ...p, basePointId: null } : p)),
  };
}

// 案を削除できない理由（できるなら null）
export function planDeleteBlocked(h: HistoryHead, planId: string): string | null {
  const plan = h.plans.find((p) => p.id === planId);
  if (!plan) return 'この制作案が見つかりません';
  if (planId === h.mainPlanId) return 'メインの案は削除できません。先にほかの案をメインにしてください';
  if (planId === h.editingPlanId) return '編集中の案は削除できません。先にほかの案に切り替えてください';
  const mine = new Set(h.points.filter((p) => p.planId === planId).map((p) => p.id));
  const forks = h.plans.filter((p) => p.id !== planId && p.fromPointId && mine.has(p.fromPointId));
  if (forks.length) return `この案の地点から分かれた案（${forks.map((p) => `「${p.name}」`).join('・')}）があるため、削除できません。しまうことはできます`;
  return null;
}

export function removePlan(h: HistoryHead, planId: string): HistoryHead | null {
  if (planDeleteBlocked(h, planId)) return null;
  return { ...h, rev: h.rev + 1, plans: h.plans.filter((p) => p.id !== planId), points: h.points.filter((p) => p.planId !== planId) };
}
