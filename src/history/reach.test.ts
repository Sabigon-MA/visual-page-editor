// @vitest-environment node
// 削除の可否・つなぎ直し・素材の到達の調べ（テスト計画 5-03・5-04・6-06）。IndexedDB は使わない
import { describe, expect, it } from 'vitest';
import { planDeleteBlocked, pointDeleteBlocked, removePlan, removePoint, restoreHead, setMain } from './head';
import { tableOf, unusedHashes } from './reach';
import type { HistoryHead, PlanInfo, PointInfo } from './types';

const plan = (id: string, fromPointId: string | null, basePointId: string | null = null): PlanInfo => ({ id, name: id, memo: '', createdAt: 0, fromPointId, basePointId, archived: false, workUpdatedAt: 0 });
const pt = (id: string, planId: string, parentId: string | null, at: number): PointInfo => ({ id, planId, parentId, kind: 'normal', name: id, memo: '', createdAt: at, page: 'index.html', fp: `fp-${id}`, size: { text: 1, pages: 1, assets: 0, assetBytes: 0 } });
// main：a1 → a2 → a3。b は a2 から分かれた（b1）
const head = (): HistoryHead => ({
  format: 'pageedit-history',
  v: 1,
  projectId: 'p',
  rev: 5,
  mainPlanId: 'main',
  editingPlanId: 'main',
  workEpoch: 1,
  createdAt: 0,
  plans: [plan('main', null, 'a3'), plan('b', 'a2', 'b1'), plan('c', null, null)],
  points: [pt('a1', 'main', null, 1), pt('a2', 'main', 'a1', 2), pt('a3', 'main', 'a2', 3), pt('b1', 'b', 'a2', 4)],
});

describe('削除できるか（5-03）', () => {
  it('分かれ目の地点は削除できない', () => {
    expect(pointDeleteBlocked(head(), 'a2')).toContain('「b」');
    expect(pointDeleteBlocked(head(), 'a3')).toBeNull();
  });
  it('メイン・編集中・ほかの案の分かれ目を持つ案は削除できない', () => {
    const h = { ...head(), editingPlanId: 'c' };
    expect(planDeleteBlocked(h, 'main')).toContain('メイン');
    expect(planDeleteBlocked(h, 'c')).toContain('編集中');
    expect(planDeleteBlocked({ ...h, plans: [...h.plans, plan('d', 'b1')] }, 'b')).toContain('「d」');
    expect(planDeleteBlocked(h, 'b')).toBeNull();
  });
});

describe('つなぎ直し（6-06）', () => {
  it('このあとの地点の 1 つ前を、消した地点の 1 つ前にする。元にした地点だったら、元は分からない（null）にする', () => {
    const h = removePoint(head(), 'a3')!;
    expect(h.points.map((p) => p.id)).toEqual(['a1', 'a2', 'b1']);
    expect(h.plans[0].basePointId).toBeNull();
    const h2 = removePoint({ ...head(), points: [...head().points, pt('a4', 'main', 'a3', 5)] }, 'a3')!;
    expect(h2.points.find((p) => p.id === 'a4')!.parentId).toBe('a2');
    expect(h2.rev).toBe(6);
    expect(removePoint(head(), 'a2')).toBeNull();
  });
  it('案を消すと、その案の地点も消える', () => {
    const h = removePlan(head(), 'b')!;
    expect(h.plans.map((p) => p.id)).toEqual(['main', 'c']);
    expect(h.points.map((p) => p.id)).toEqual(['a1', 'a2', 'a3']);
  });
  it('メインにする・復元の head', () => {
    expect(setMain(head(), 'b')).toMatchObject({ mainPlanId: 'b', editingPlanId: 'main', rev: 6 });
    expect(setMain({ ...head(), plans: head().plans.map((p) => (p.id === 'b' ? { ...p, archived: true } : p)) }, 'b')).toBeNull();
    const r = restoreHead(head(), 'main', 'a1', 9);
    expect(r).toMatchObject({ workEpoch: 2, rev: 6 });
    expect(r.plans[0]).toMatchObject({ basePointId: 'a1', workUpdatedAt: 9 });
  });
});

describe('素材の到達（5-04）', () => {
  const blobData = new Map([
    ['h1', 'data:1'],
    ['h2', 'data:2'],
    ['h3', 'data:3'],
  ]);
  it('残る地点・works・いまの作業のどれかが使う素材は消さない', () => {
    const r = unusedHashes({ candidates: ['h1', 'h2', 'h3'], tables: [{ a: 'h1' }], current: ['data:2'], currentHashes: [], blobData });
    expect(r).toEqual({ unused: ['h3'], unknown: false });
    expect(unusedHashes({ candidates: ['h3'], tables: [], current: [], currentHashes: ['h3'], blobData }).unused).toEqual([]);
  });
  it('読めない本体が 1 つでもあれば、何も消さない', () => {
    expect(unusedHashes({ candidates: ['h3'], tables: [{ a: 'h1' }, null], current: [], currentHashes: [], blobData })).toEqual({ unused: [], unknown: true });
    expect(unusedHashes({ candidates: ['h3'], tables: [{ a: 5 }], current: [], currentHashes: [], blobData }).unknown).toBe(true);
    expect(tableOf({ v: 99, assets: {} })).toBeNull();
    expect(tableOf({ v: 1, assets: { a: 'h' } })).toEqual({ a: 'h' });
    expect(tableOf(undefined)).toBeNull();
  });
});
