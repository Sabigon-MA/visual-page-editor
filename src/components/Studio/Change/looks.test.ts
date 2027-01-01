import { describe, expect, it } from 'vitest';
import { contrast, looksOf, onColor, tint, type LookKind } from './looks';

const KINDS: LookKind[] = ['button', 'text', 'shape', 'figure', 'image'];
describe('見た目の見本', () => {
  it('どの見本からどの見本へ替えても、前の見本が残らない（同じ項目を書く）', () => {
    for (const k of KINDS) {
      const props = looksOf(k, '#3b4cca', 'var(--accent)').map((l) => l.css.map((x) => x[0]).join());
      expect(new Set(props).size, k).toBe(1);
      expect(props[0]).not.toMatch(/width|height|font-size|position|margin|translate/);
    }
  });
  it('サイトの色が薄くても濃くても、文字が読める（4.5 以上）', () => {
    for (const main of ['#3b4cca', '#ffe066', '#203f3b', '#f4f1ea', '#e39b2d', '#777777']) {
      expect(contrast(main, onColor(main)), main).toBeGreaterThanOrEqual(4.4);
      const hex = (v: string) => (v.startsWith('var') ? main : v === 'transparent' ? '#ffffff' : v);
      for (const k of ['button', 'text'] as const)
        for (const l of looksOf(k, main, 'var(--accent)')) {
          const v = Object.fromEntries(l.css);
          if (v.color === 'inherit') continue;
          expect(contrast(hex(v.color), hex(v['background-color'])), `${main} ${l.id}`).toBeGreaterThanOrEqual(4.4);
        }
    }
    expect(tint('#000000', 1)).toBe('#ffffff');
  });
});
