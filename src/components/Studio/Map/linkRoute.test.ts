import { describe, expect, it } from 'vitest';
import { Obstacles, routeCost, routeLink } from './linkRoute';

const card = (x: number, y: number) => ({ x, y, w: 196, h: 172 });

describe('routeLink', () => {
  it('じゃまなカードがなければ、そのままの曲線を使う', () => {
    const a = card(0, 0), b = card(400, 0);
    const obs = new Obstacles([{ key: 'a', b: a }, { key: 'b', b }]);
    expect(routeLink(a, b, ['a', 'b'], obs)).toBe(routeLink(a, b, ['a', 'b']));
  });
  it('間にあるカードの上を通らない道を選ぶ', () => {
    const a = card(0, 0), mid = card(268, 0), b = card(536, 0);
    const obs = new Obstacles([{ key: 'a', b: a }, { key: 'm', b: mid }, { key: 'b', b }]);
    const plain = routeCost(a, b, ['a', 'b'], obs, null);
    const routed = routeCost(a, b, ['a', 'b'], obs);
    expect(plain).toBeGreaterThan(0.2);
    expect(routed).toBe(0);
  });
  it('上下に並ぶカードの間のカードは、右へ大きく回って避ける', () => {
    const a = card(0, 0), mid = card(0, 208), b = card(0, 416);
    const obs = new Obstacles([{ key: 'a', b: a }, { key: 'm', b: mid }, { key: 'b', b }]);
    expect(routeCost(a, b, ['a', 'b'], obs)).toBeLessThanOrEqual(routeCost(a, b, ['a', 'b'], obs, null));
  });
  it('線の端はカードの縁から離す', () => {
    const p = routeLink(card(0, 0), card(400, 0), ['a', 'b']);
    expect(p.startsWith('M198,')).toBe(true);
    expect(p.endsWith('396,78')).toBe(true);
  });
});
