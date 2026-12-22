import { describe, expect, it } from 'vitest';
import { startView, type ViewBox } from './viewFit';

const clamp = (z: number) => Math.min(2, Math.max(0.15, z));
const fitView = (b: ViewBox, W: number, H: number) => {
  const z = clamp(Math.min(1, (W - 40) / b.w, (H - 70) / b.h));
  return { x: (W - b.w * z) / 2 - b.x * z, y: 20 - b.y * z, z };
};

describe('最初の表示位置', () => {
  it('全体が読める倍率で入るなら、全体を見せる', () => {
    const b = { x: 0, y: 0, w: 600, h: 400 };
    const fit = fitView(b, 1000, 700);
    expect(fit.z).toBe(1);
    expect(startView(b, { x: 0, y: 0, w: 200, h: 100 }, 1000, 0.8, fit)).toEqual(fit);
  });
  it('入らなければ、読める倍率でトップページの周りを見せる（左上の何もない所は見せない）', () => {
    const b = { x: -20, y: -50, w: 4000, h: 3000 };
    const top = { x: 0, y: 0, w: 236, h: 300 };
    const fit = fitView(b, 1000, 700);
    expect(fit.z).toBeLessThan(0.8);
    const v = startView(b, top, 1000, 0.8, fit);
    expect(v.z).toBe(0.8);
    // トップページが画面の中にある
    const sx = top.x * v.z + v.x;
    const sy = top.y * v.z + v.y;
    expect(sx).toBeGreaterThanOrEqual(0);
    expect(sx + top.w * v.z).toBeLessThanOrEqual(1000);
    expect(sy).toBeGreaterThanOrEqual(0);
    expect(sy).toBeLessThan(200);
    // 全体の左端・上端より外は見せない
    expect(b.x * v.z + v.x).toBeLessThanOrEqual(16);
    expect(b.y * v.z + v.y).toBeLessThanOrEqual(16);
  });
  it('トップページが分からなければ全体', () => {
    const b = { x: 0, y: 0, w: 4000, h: 3000 };
    const fit = fitView(b, 1000, 700);
    expect(startView(b, null, 1000, 0.8, fit)).toEqual(fit);
  });
});
