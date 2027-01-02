import { describe, expect, it } from 'vitest';
import { areaInnerHtml, generateGrid, gridCssText, parseGridArea, structureOf, type GPage } from './freeGrid';
import { parseHtml } from './html';
import { shapeAttr, shapeById, shapeCss, shapeOf, shapeTraits, SHAPES } from './shapes';

describe('図形', () => {
  it('どの形も、枠いっぱい（0〜100%）に収まる。形を替えたとき、前の形が残らない', () => {
    expect(new Set(SHAPES.map((s) => s.id)).size).toBe(SHAPES.length);
    for (const s of SHAPES) {
      expect(shapeCss(s).map((x) => x[0]).join()).toBe('border-radius,clip-path');
      if (!s.clip) continue;
      const pts = [...s.clip.matchAll(/(-?[\d.]+)% (-?[\d.]+)%/g)].map((m) => [+m[1], +m[2]]);
      for (const k of [0, 1]) {
        expect(Math.min(...pts.map((p) => p[k])), s.id).toBeCloseTo(0, 1);
        expect(Math.max(...pts.map((p) => p[k])), s.id).toBeCloseTo(100, 1);
      }
    }
  });
  it('HTML から、どの図形か分かる。今までの四角形も四角形のまま', () => {
    const one = (h: string) => shapeOf(parseHtml(`<body>${h}</body>`).body!.children[0]);
    expect(one('<div class="pe-aaaaa"></div>')?.id).toBe('rect');
    expect(one('<div class="pe-aaaaa" data-shape="star"></div>')?.id).toBe('star');
    expect(one('<div class="card"></div>')).toBeNull();
    expect(one('<div class="pe-aaaaa">文字</div>')).toBeNull();
  });
  it('配置の CSS から、大きさと種類を読み戻せる（丸は縦横の比、四角形は高さ）', () => {
    for (const s of SHAPES) {
      const page: GPage = { minH: 520, els: [{ id: 'pe-aaaaa', kind: 'rect', ...shapeTraits(s), x: 200, y: 60, w: s.w, h: s.h, z: 1 }] };
      const g = generateGrid('pe-zzzzz', page, null, () => 'pe-wwwww');
      const html = `<body><section class="pe-free pe-zzzzz">${areaInnerHtml(g.order, new Map([['pe-aaaaa', `<div class="pe-aaaaa"${shapeAttr(s.id)}></div>`]]), '  ', '  ', '')}</section></body>`;
      const css = gridCssText(g.rules);
      const p = parseGridArea(parseHtml(html).body!.children[0], 'pe-zzzzz', css, html);
      expect(p.problems).toEqual([]);
      const e = p.page.els[0];
      expect([e.kind, !!e.keep, !!e.user], s.id).toEqual(['rect', !!s.keep, false]);
      expect(e.w, s.id).toBeCloseTo(s.w, 0);
      expect(Math.abs(e.h - s.h), s.id).toBeLessThan(0.6);
      // もう一度書いても、同じ CSS になる（手で直したと間違えない）
      expect(gridCssText(generateGrid('pe-zzzzz', p.page, { wrapOf: p.wrapOf }, () => 'pe-wwwww').rules), s.id).toBe(css);
      expect(structureOf(p.wrapOf)).toBe('');
      expect(shapeById(s.id)).toBe(s);
    }
  });
  it('上に文字を置いても、丸や星は比を保ち、吹き出しは文字を包む。読み戻しても同じ', () => {
    for (const s of SHAPES.filter((x) => !x.line)) {
      const page: GPage = { minH: 520, els: [{ id: 'pe-aaaaa', kind: 'rect', ...shapeTraits(s), x: 200, y: 60, w: s.w, h: s.h, z: 1 }, { id: 'pe-bbbbb', kind: 'text', x: 230, y: 90, w: 60, h: 27, z: 2 }] };
      const g = generateGrid('pe-zzzzz', page, null, () => 'pe-wwwww');
      const d = new Map(g.rules.find((r) => r.sel === '.pe-aaaaa' && !r.media)!.decls);
      const round = !!s.keep && !s.hug;
      expect([d.has('aspect-ratio'), d.get('align-self')], s.id).toEqual(round ? [true, 'start'] : [false, 'stretch']);
      const raw = new Map([['pe-aaaaa', `<div class="pe-aaaaa"${shapeAttr(s.id)}></div>`], ['pe-bbbbb', '<p class="pe-bbbbb">a</p>']]);
      const html = `<body><section class="pe-free pe-zzzzz">${areaInnerHtml(g.order, raw, '  ', '  ', '')}</section></body>`;
      const css = gridCssText(g.rules);
      const p = parseGridArea(parseHtml(html).body!.children[0], 'pe-zzzzz', css, html);
      expect(p.problems).toEqual([]);
      expect(Math.abs(p.page.els.find((e) => e.id === 'pe-aaaaa')!.h - s.h), s.id).toBeLessThan(0.6);
      expect(gridCssText(generateGrid('pe-zzzzz', p.page, { wrapOf: p.wrapOf }, () => 'pe-wwwww').rules), s.id).toBe(css);
    }
  });
});
