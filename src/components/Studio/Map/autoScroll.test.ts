import { describe, expect, it } from 'vitest';
import { EDGE_ZONE, MAX_SPEED, edgeSpeed, scrollStep } from './autoScroll';

describe('edgeSpeed', () => {
  it('端から離れていれば動かない', () => {
    expect(edgeSpeed(500, 0, 1000)).toBe(0);
    expect(edgeSpeed(EDGE_ZONE, 0, 1000)).toBe(0);
  });
  it('端に近づくほど速い', () => {
    const a = edgeSpeed(50, 0, 1000);
    const b = edgeSpeed(20, 0, 1000);
    const c = edgeSpeed(2, 0, 1000);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(c).toBeGreaterThan(b);
  });
  it('最高速を超えない（端の外に出ても）', () => {
    expect(edgeSpeed(-300, 0, 1000)).toBe(MAX_SPEED);
    expect(edgeSpeed(1400, 0, 1000)).toBe(-MAX_SPEED);
  });
  it('右・下の端では逆向き', () => {
    expect(edgeSpeed(990, 0, 1000)).toBeLessThan(0);
  });
});

describe('scrollStep', () => {
  const r = { left: 0, top: 0, right: 1000, bottom: 600 };
  it('時間に合わせて動き、遅れた 1 回で大きく飛ばない', () => {
    const a = scrollStep(5, 300, r, 16);
    const b = scrollStep(5, 300, r, 500);
    expect(a.dy).toBe(0);
    expect(a.dx).toBeGreaterThan(0);
    expect(b.dx).toBeLessThanOrEqual((MAX_SPEED * 50) / 1000);
  });
});
