import { describe, expect, it } from 'vitest';
import { hasFixedHeight, snapAspect } from './resizeMode';

describe('大きさを変えたときの、高さの決まり方', () => {
  const css = '.pe-box1 { grid-row: a / b; height: 160px; align-self: start; }\n.pe-text1 { grid-row: a / b; margin: 0; align-self: start; }\n.pe-area1 { min-height: 520px; }\n.pe-line1 { line-height: 20px; }';
  it('高さが数字で書いてあるものだけ、高さを変えられるものとして扱う', () => {
    expect(hasFixedHeight(['card', 'pe-box1'], css)).toBe(true);
    for (const c of ['pe-text1', 'pe-area1', 'pe-line1', 'pe-none', 'card']) expect(hasFixedHeight([c], css), c).toBe(false);
  });
});

describe('縦横比を保ったままの吸着', () => {
  const orig = { x: 100, y: 50, w: 480, h: 320 };
  const big = { x: 100, y: 50, w: 540, h: 360 };
  it('縦に吸着しても、横に吸着しても、比は変わらない', () => {
    for (const [dx, dy] of [[0, -4], [5, 0], [3, -5], [-5, 2]]) {
      const r = snapAspect(orig, big, 'br', dx, dy);
      expect(r.w / r.h).toBeCloseTo(1.5, 5);
    }
    expect(snapAspect(orig, big, 'br', 0, -4).h).toBeCloseTo(356, 5);
    expect(snapAspect(orig, big, 'br', 5, 0).w).toBe(545);
  });
  it('反対側の角は動かない', () => {
    const r = snapAspect(orig, { x: 40, y: 10, w: 540, h: 360 }, 'tl', 0, -4);
    expect(r.x + r.w).toBeCloseTo(580, 5);
    expect(r.y + r.h).toBeCloseTo(370, 5);
  });
  it('近くに線がなければ、そのまま', () => expect(snapAspect(orig, big, 'br', 0, 0)).toBe(big));
});
