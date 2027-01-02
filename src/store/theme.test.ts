import { describe, expect, it } from 'vitest';
import { asMode, isDark, THEME_KEY } from './theme';

const files = import.meta.glob(['/src/**/*.css', '/src/**/*.ts', '/src/**/*.tsx', '!/src/**/*.test.ts', '/index.html'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const css = files['/src/theme.css'].replace(/\/\*[\s\S]*?\*\//g, '');
const names = (block: string) => [...block.matchAll(/(--t-[\w-]+)\s*:/g)].map((m) => m[1]);
const [light, dark] = css.split(":root[data-theme='dark'] {").slice(0, 2);

describe('画面の明るさ', () => {
  it('選んでいない・知らない値は「明るい」。「パソコンに合わせる」は、パソコンの設定のとおり', () => {
    expect([null, '', 'x', 'light', 'dark', 'auto'].map(asMode)).toEqual(['light', 'light', 'light', 'light', 'dark', 'auto']);
    expect([isDark('light', true), isDark('dark', false), isDark('auto', true), isDark('auto', false)]).toEqual([false, true, true, false]);
  });
  it('index.html の短いスクリプトと、覚える名前が同じ', () => {
    expect(files['/index.html']).toContain(`localStorage.getItem('${THEME_KEY}')`);
  });
  it('色の表を読めている（空のまま合格しない）', () => expect(names(light).length).toBeGreaterThan(100));
  it('どの色も、明るい色と暗い色の両方がある。使っている名前は、すべて表にある', () => {
    expect(new Set(names(light)).size).toBe(names(light).length);
    expect(names(dark).sort()).toEqual(names(light).sort());
    const known = new Set(names(light));
    for (const [f, text] of Object.entries(files)) for (const m of text.matchAll(/var\((--t-[\w-]+)/g)) expect(known.has(m[1]), `${f}: ${m[1]}`).toBe(true);
  });
  // 白い面を直書きすると、ダークモードでそこだけ白く光る。白いままでよいのは、ページの紙・つまみ・透明の市松模様だけ
  it('部品の CSS に、白い面を直書きしていない', () => {
    const paper = /^(\.stage|\.frame|\.handle|\.areaHandle|\.warnTag button|\.cropGrid|\.pageThumb|\.pageFrame|\.none|\.thumb|\.preview|\.imgThumb|\.imgCard div|\.summary \.thumbBox|\.tw|\.pvsize iframe|\.fs|\.pkThumb|\.pairThumb|\.thumb iframe|\.testView iframe|\.fadeRight|\.fadeBottom)$/;
    for (const [f, text] of Object.entries(files).filter(([x]) => x.startsWith('/src/components/Studio/') && x.endsWith('.css'))) {
      for (const m of text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        if (!/background[\w-]*:[^;]*(#fff\b|#ffffff|\bwhite\b)/i.test(m[2])) continue;
        const sel = m[1].trim().split(',').map((x) => x.trim());
        expect(sel.some((x) => paper.test(x)), `${f}: ${sel.join(', ')}`).toBe(true);
      }
    }
  });
});
