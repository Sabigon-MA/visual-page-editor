import { describe, expect, it } from 'vitest';
import {
  areaInnerHtml, editedRule, generateGrid, gridCssText, gridDiff, gridRulesOf, inferBands, LAYOUT_FALLBACK, LAYOUT_HEAD, looksGenerated, orderIds, parseGridArea, patchGridCss, structureOf,
  type GEl, type GPage, type GOut,
} from './freeGrid';
import { parseHtml } from './html';

const AREA = 'pe-area1';
let keyN = 0;
const newKey = () => `pe-w${String(keyN++).padStart(4, '0')}`;

const el = (id: string, kind: GEl['kind'], x: number, y: number, w: number, h: number, z = 1, user = false): GEl => ({ id, kind, x, y, w, h, z, ...(user ? { user } : {}) });
const rawOf = (e: GEl) => (e.kind === 'image' ? `<img class="${e.id}" src="images/a.jpg" alt="">` : e.kind === 'heading' ? `<h2 class="${e.id}">見出し</h2>` : e.kind === 'button' ? `<a class="${e.id}" href="#">ボタン</a>` : e.kind === 'rect' ? `<div class="${e.id}"></div>` : e.user ? `<p class="${e.id} note" id="n-${e.id}">手書き</p>` : `<p class="${e.id}">文章</p>`);

function filesOf(page: GPage, g: GOut) {
  const raw = new Map(page.els.map((e) => [e.id, rawOf(e)]));
  const inner = areaInnerHtml(g.order, raw, '    ', '  ', '  ');
  const html = `<!DOCTYPE html>\n<html>\n<head>\n<link rel="stylesheet" href="css/pageedit-layout.css">\n</head>\n<body>\n  <section class="pe-free ${AREA}">${inner}</section>\n</body>\n</html>\n`;
  return { html, css: gridCssText(g.rules, LAYOUT_HEAD) };
}
function reopen(html: string, css: string) {
  const doc = parseHtml(html);
  const area = doc.body!.children[0];
  return parseGridArea(area, AREA, css, html);
}

// 問題①②の作例（試作 v2 と同じ位置）
const bigImage = (): GPage => ({ minH: 0, els: [el('pe-img01', 'image', 62, 80, 1156, 300), el('pe-tit01', 'heading', 100, 420, 600, 50)] });
const crossHead = (): GPage => ({ minH: 0, els: [el('pe-hda01', 'heading', 62, 80, 210, 40), el('pe-hdb01', 'heading', 300, 80, 230, 40)] });
const twoCols = (): GPage => ({
  minH: 0,
  els: [el('pe-lh001', 'heading', 100, 60, 480, 40), el('pe-lp001', 'text', 100, 120, 480, 110), el('pe-lb001', 'button', 100, 260, 160, 51), el('pe-ri001', 'image', 660, 60, 520, 340)],
});
const overText = (): GPage => ({ minH: 0, els: [el('pe-bg001', 'image', 0, 0, 1280, 560, 1), el('pe-ov001', 'heading', 160, 200, 600, 60, 2), el('pe-ov002', 'text', 160, 280, 520, 60, 3)] });

describe('案D-3 改善版：配置の CSS', () => {
  it('問題①：大きな画像は名前付きの線で置き、縦横比を保つ（固定の幅や translate を使わない）', () => {
    const g = generateGrid(AREA, bigImage(), null, newKey);
    const img = g.rules.find((r) => r.sel === '.pe-img01' && !r.media)!;
    const d = new Map(img.decls);
    expect(d.get('grid-column')).toBe('pe-img01-l / pe-img01-r');
    expect(d.get('width')).toBe('100%');
    expect(d.get('aspect-ratio')).toBe('1156 / 300');
    expect(d.has('translate')).toBe(false);
    const area = new Map(g.rules.find((r) => r.sel === `.${AREA}` && !r.media)!.decls);
    // 左右の余白の中の線は、余白が狭くなると同じ割合で縮む
    expect(area.get('grid-template-columns')).toContain('min(38px, (100% - var(--pe-cw)) * 38 / 200)');
    expect(area.get('grid-template-columns')).toContain('[content-start');
  });

  it('問題②：横に並べた見出しは、別々の列の線で置く（重ならない）', () => {
    const g = generateGrid(AREA, crossHead(), null, newKey);
    const a = new Map(g.rules.find((r) => r.sel === '.pe-hda01' && !r.media)!.decls);
    const b = new Map(g.rules.find((r) => r.sel === '.pe-hdb01' && !r.media)!.decls);
    expect(a.get('grid-column')).toBe('pe-hda01-l / pe-hda01-r');
    expect(b.get('grid-column')).toBe('pe-hdb01-l / pe-hdb01-r');
    expect(a.has('z-index')).toBe(false); // 重ならないので z-index を書かない
  });

  it('2 列の文章と画像：PageEdit が作った要素の 2 つ以上のまとまりだけを入れ物にする', () => {
    const g = generateGrid(AREA, twoCols(), null, newKey);
    expect(g.wrappers).toHaveLength(1);
    expect(g.wrappers[0].ids.sort()).toEqual(['pe-lb001', 'pe-lh001', 'pe-lp001']);
    const w = new Map(g.rules.find((r) => r.sel === `.${g.wrappers[0].key}` && !r.media)!.decls);
    expect(w.get('grid-template-columns')).toBe('subgrid');
    // 文字の行は「置いたときの高さ」を下限にして伸びる
    expect(w.get('grid-template-rows')).toContain('minmax(');
  });

  it('利用者が書いた HTML の要素がある帯は、入れ物にしない', () => {
    const p = twoCols();
    p.els[1].user = true;
    const g = generateGrid(AREA, p, null, newKey);
    expect(g.wrappers).toHaveLength(0);
    // 並びも、もとの位置のまま
    expect(orderIds(g.order).indexOf('pe-lp001')).toBe(1);
  });

  it('画像の上の文字：画像は背景（行と一緒に伸びる）、z-index を書く。スマホでは画像を何行にもまたがらせる', () => {
    const g = generateGrid(AREA, overText(), null, newKey);
    const bg = new Map(g.rules.find((r) => r.sel === '.pe-bg001' && !r.media)!.decls);
    expect(bg.get('contain')).toBe('size');
    expect(bg.get('object-fit')).toBe('cover');
    expect(bg.get('z-index')).toBe('1');
    const sp = new Map(g.rules.find((r) => r.sel === '.pe-bg001' && r.media)!.decls);
    expect(sp.get('grid-row')).toBe('1 / 5');
    const t = new Map(g.rules.find((r) => r.sel === '.pe-ov001' && r.media)!.decls);
    expect(t.get('grid-row')).toBe('2 / 3');
  });
});

describe('案D-3 改善版：HTML と CSS だけから開き直す', () => {
  const cases: [string, () => GPage][] = [['bigImage', bigImage], ['crossHead', crossHead], ['twoCols', twoCols], ['overText', overText]];
  for (const [name, make] of cases) {
    it(`${name}：開き直すと同じモデル・同じ CSS・同じ入れ物になる`, () => {
      const page = make();
      const g = generateGrid(AREA, page, null, newKey);
      const f = filesOf(page, g);
      const P = reopen(f.html, f.css);
      expect(P.problems).toEqual([]);
      expect(P.unplaced).toHaveLength(0);
      expect(structureOf(P.wrapOf)).toBe(structureOf(g.wrapOf));
      for (const e of page.els) {
        const q = P.page.els.find((x) => x.id === e.id)!;
        expect(q.x).toBeCloseTo(e.x, 0);
        expect(q.y).toBeCloseTo(e.y, 0);
        expect(q.w).toBeCloseTo(e.w, 0);
        expect(q.h).toBeCloseTo(e.h, 0);
      }
      const bands = inferBands(AREA, P.page, P.wrapOf, newKey);
      expect(bands).not.toBeUndefined();
      const g2 = generateGrid(AREA, P.page, { wrapOf: P.wrapOf, bands }, newKey);
      expect(gridDiff(g.rules, g2.rules).rules).toBe(0);
      // 開いただけでは書き換えない：同じルールを当てても、ファイルの文字は変わらない
      const p = patchGridCss(f.css, g2.rules, g2.rules);
      expect(p.text).toBe(f.css.endsWith('\n') ? f.css : `${f.css}\n`);
    });
  }

  it('配置の CSS にだけ残った要素（コードで消した）は、次の操作で片付ける。ほかの要素は動かない', () => {
    const page = twoCols();
    const g = generateGrid(AREA, page, null, newKey);
    const f = filesOf(page, g);
    const html = f.html.replace(/\s*<a class="pe-lb001" href="#">ボタン<\/a>/, '');
    const P = reopen(html, f.css);
    expect(P.problems).toEqual([]);
    expect(P.ghosts).toEqual(['pe-lb001']);
    const before = generateGrid(AREA, P.page, { wrapOf: P.wrapOf }, newKey);
    expect(gridDiff(g.rules, before.rules).rules).toBe(0);
    const after = generateGrid(AREA, { ...P.page, els: P.page.els.filter((e) => e.id !== 'pe-lb001') }, { wrapOf: P.wrapOf }, newKey);
    const p = patchGridCss(f.css, before.rules, after.rules);
    expect(p.conflict).toBeUndefined();
    expect(p.text).not.toContain('pe-lb001');
    expect(p.text).toContain('.pe-ri001 {');
  });
});

describe('案D-3 改善版：スマホの行の順は HTML の並びと同じ（読み上げ・キーボードの順）', () => {
  const rowOf = (g: GOut, id: string) => Number(new Map(g.rules.find((r) => r.media && r.sel === `.${id}`)!.decls).get('grid-row')!.split('/')[0]);
  const cards = (): GPage => ({
    minH: 0,
    els: [0, 1, 2].flatMap((i) => {
      const x = 120 + i * 360;
      return [el(`pe-ci${i}00`, 'image', x, 116, 320, 200), el(`pe-ct${i}00`, 'heading', x, 332, 320, 36), el(`pe-cd${i}00`, 'text', x, 384, 320, i === 1 ? 120 : 54), el(`pe-cb${i}00`, 'button', x, 520, 140, 51)];
    }),
  });
  it('作った並び（HTML に書く順）のとおりに、スマホの行を置く', () => {
    const g = generateGrid(AREA, cards(), null, newKey);
    const ids = orderIds(g.order);
    const rows = ids.map((id) => rowOf(g, id));
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
  });
  it('並びを変えないときは、渡した HTML の並びのとおりに置く', () => {
    const page = cards();
    const html = page.els.map((e) => e.id).reverse();
    const g = generateGrid(AREA, page, { htmlOrder: html }, newKey);
    const rows = html.map((id) => rowOf(g, id));
    expect(rows).toEqual([...rows].sort((a, b) => a - b));
  });
  it('写真の上の文字は、写真の行の中に置く（並びが変わっても）', () => {
    const page = overText();
    const g = generateGrid(AREA, page, { htmlOrder: ['pe-ov002', 'pe-ov001', 'pe-bg001'] }, newKey);
    const bg = new Map(g.rules.find((r) => r.media && r.sel === '.pe-bg001')!.decls).get('grid-row')!.split('/').map((x) => Number(x.trim()));
    for (const id of ['pe-ov001', 'pe-ov002']) {
      const r = rowOf(g, id);
      expect(r).toBeGreaterThan(bg[0]);
      expect(r).toBeLessThan(bg[1]);
    }
  });
});

describe('案D-3 改善版：配置の CSS を部分だけ書き換える', () => {
  it('コメントと、手で足したルールは文字のまま残す', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = `${gridCssText(g.rules, LAYOUT_HEAD)}\n/* 手で足したメモ */\n.my-note { color: red; }\n`;
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 320 } : e)) };
    const g2 = generateGrid(AREA, p2, null, newKey);
    const r = patchGridCss(css, g.rules, g2.rules);
    expect(r.conflict).toBeUndefined();
    expect(r.text).toContain('/* 手で足したメモ */\n.my-note { color: red; }');
    expect(r.text).toContain(LAYOUT_HEAD.trim());
  });

  it('subgrid が使えないときの 1 列の並べ方（@supports）は、書き換えても文字のまま残り、配置のルールとして読まない', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD + LAYOUT_FALLBACK);
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 320 } : e)) };
    const r = patchGridCss(css, g.rules, generateGrid(AREA, p2, null, newKey).rules);
    expect(r.conflict).toBeUndefined();
    expect(r.text).toContain(LAYOUT_FALLBACK.trim());
    expect(gridRulesOf(css).some((x) => /pe-free\.pe-free/.test(x.sel))).toBe(false);
  });

  it('線の名前の [ ] の中の順だけが違うルールは、手で直したとはみなさない（エリアの複製で名前を付け替えたとき）', () => {
    const page = twoCols();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD);
    const swapped = css.replace(/\[([a-z0-9 -]+)\]/g, (_m, x: string) => `[${x.split(' ').reverse().join(' ')}]`);
    expect(swapped).not.toBe(css);
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-lb001' ? { ...e, x: 120 } : e)) };
    const r = patchGridCss(swapped, g.rules, generateGrid(AREA, p2, null, newKey).rules);
    expect(r.conflict).toBeUndefined();
    expect(editedRule(swapped, g.rules, ['pe-lb001', AREA])).toBeNull();
  });

  it('行の丸めで 0.5px 未満だけ違うルールは、手で直したとみなさない。0.5px 以上やほかの宣言は手で直したとみなす', () => {
    const page = twoCols();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD);
    const m = /minmax\((\d+(?:\.\d+)?)px, auto\)/.exec(css)!;
    const drift = css.replace(m[0], `minmax(${(parseFloat(m[1]) + 0.2).toFixed(1)}px, auto)`);
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-lb001' ? { ...e, x: 120 } : e)) };
    const g2 = generateGrid(AREA, p2, null, newKey);
    expect(patchGridCss(drift, g.rules, g2.rules).conflict).toBeUndefined();
    const far = css.replace(m[0], `minmax(${(parseFloat(m[1]) + 3).toFixed(1)}px, auto)`);
    expect(patchGridCss(far, g.rules, g2.rules).conflict).toBe(`|.${AREA}`);
    const added = css.replace(`.pe-lb001 {\n`, `.pe-lb001 {\n  color: red;\n`);
    expect(editedRule(added, g.rules, ['pe-lb001'])).not.toBeNull();
  });

  it('書き換えるルールが手で直されていたら、何も書かずに止める（ファイル名だけで書き換えてよいとはしない）', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD).replace('.pe-hdb01 {\n  grid-row: pe-hdb01-t / pe-hdb01-b;', '.pe-hdb01 {\n  grid-row: pe-hdb01-t / pe-hdb01-b;\n  translate: 4px 0;');
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 320 } : e)) };
    // 動かす要素のルールは、書き換えなくても確かめる
    expect(editedRule(css, g.rules, ['pe-hdb01'])).toContain('手で直されています');
    expect(editedRule(css, g.rules, ['pe-hda01'])).toBeNull();
    // エリアの行・列のルールが手で直されていたら、書き換えずに止める
    const css2 = css.replace('display: grid;', 'display: grid;\n  gap: 8px;');
    const r = patchGridCss(css2, g.rules, generateGrid(AREA, p2, null, newKey).rules);
    expect(r.conflict).toBe(`|.${AREA}`);
    expect((r as { why?: string }).why).toBe('edited');
  });

  it('関係のない要素のルールは書き換えない（見出しを 10px 動かしても、もう一方の見出しのルールは同じ）', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 310 } : e)) };
    const g2 = generateGrid(AREA, p2, null, newKey);
    const d = gridDiff(g.rules, g2.rules);
    expect(d.sels.some((s) => s.endsWith('.pe-hda01'))).toBe(false);
  });
});

describe('案D-3 改善版：境目で入れ物を作り直さない', () => {
  it('2px ずつ行ったり来たりしても、入れ物が変わるのは最初の 1 回まで', () => {
    let page = twoCols();
    let g = generateGrid(AREA, page, null, newKey);
    let changes = 0;
    let shape = structureOf(g.wrapOf);
    // ボタンを下へ（文章から離す）。境目の近くを 2px ずつ往復
    const ys = [262, 264, 262, 264, 266, 264, 262, 264];
    for (const y of ys) {
      page = { ...page, els: page.els.map((e) => (e.id === 'pe-lb001' ? { ...e, y } : e)) };
      g = generateGrid(AREA, page, { wrapOf: g.wrapOf, bands: g.bandOf }, newKey);
      const s = structureOf(g.wrapOf);
      if (s !== shape) changes++;
      shape = s;
    }
    expect(changes).toBeLessThanOrEqual(1);
  });
});

describe('生成したと見なせる HTML', () => {
  const node = (h: string) => parseHtml(`<body>${h}</body>`).body!.children[0];
  it('PageEdit の足す形だけを「生成した要素」とする（id・ほかのクラス・中の要素があれば利用者の要素）', () => {
    expect(looksGenerated(node('<p class="pe-ab123">文章<br><strong>強調</strong></p>'))).toBe(true);
    expect(looksGenerated(node('<img class="pe-ab123" src="a.jpg" alt="">'))).toBe(true);
    expect(looksGenerated(node('<p class="pe-ab123 lead">文章</p>'))).toBe(false);
    expect(looksGenerated(node('<p class="pe-ab123" id="x">文章</p>'))).toBe(false);
    expect(looksGenerated(node('<div class="pe-ab123"><ul><li>a</li></ul></div>'))).toBe(false);
  });
});

describe('gridRulesOf', () => {
  it('@media の中のルールも読む', () => {
    const r = gridRulesOf('.a { color: red; }\n@media (max-width: 767px) {\n  .a { color: blue; }\n}\n');
    expect(r).toHaveLength(2);
    expect(r[1].media).toBe('(max-width: 767px)');
  });
});

describe('UX-02.2-B.1：手で書いた文字とコメントを変えない', () => {
  it('並べ替えても、要素の中の改行・空白・タブ・コメントはそのまま（外側の字下げだけ整える）', () => {
    const inner = '<h2 class="pe-tit01"><code style="white-space:pre">line1\n    line2\n\t\t  line3</code><!-- メモ\n   2 行目 --></h2>';
    const raw = new Map([['pe-tit01', inner], ['pe-txt01', '<p class="pe-txt01">文章</p>']]);
    const out = areaInnerHtml(['pe-txt01', { wrap: 'pe-w0001', ids: ['pe-tit01'] }] as GOut['order'], raw, '    ', '  ', '  ');
    expect(out).toContain(inner);
    expect(out).toContain('\n    <p class="pe-txt01">文章</p>');
    expect(out).toContain('\n      <h2 class="pe-tit01">');
  });

  it('書き換えるルールの中のコメントを残す（宣言のあいだ・値の頭や終わり）', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD)
      .replace(/(\.pe-area1 \{\n[\s\S]*?grid-template-columns:)/, '$1 /* KEEP */')
      .replace('.pe-hdb01 {\n', '.pe-hdb01 {\n  /* 右の見出し */\n');
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 320 } : e)) };
    const g2 = generateGrid(AREA, p2, null, newKey);
    const r = patchGridCss(css, g.rules, g2.rules);
    expect(r.conflict).toBeUndefined();
    expect(r.text).toContain('grid-template-columns: /* KEEP */');
    expect(r.text).toContain('/* 右の見出し */');
    // 書いたあとの値は、コメントを除くと新しい値と同じ
    const flat = (d: [string, string][]) => d.map(([q, v]) => [q, v.replace(/\s+/g, ' ').trim()]);
    expect(flat(gridRulesOf(r.text!).find((x) => x.sel === `.${AREA}` && !x.media)!.decls)).toEqual(flat(g2.rules.find((x) => x.sel === `.${AREA}` && !x.media)!.decls));
    expect(flat(gridRulesOf(r.text!).find((x) => x.sel === '.pe-hdb01' && !x.media)!.decls)).toEqual(flat(g2.rules.find((x) => x.sel === '.pe-hdb01' && !x.media)!.decls));
  });

  it('要素を消してルールを外すときも、そのルールの中に手で書いたコメントは残す', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD).replace('.pe-hdb01 {\n', '.pe-hdb01 {\n  /* 右の見出しのメモ */\n');
    const p2 = { ...page, els: page.els.filter((e) => e.id !== 'pe-hdb01') };
    const r = patchGridCss(css, g.rules, generateGrid(AREA, p2, null, newKey).rules);
    expect(r.conflict).toBeUndefined();
    expect(r.text).toContain('/* 右の見出しのメモ */');
    expect(gridRulesOf(r.text!).some((x) => x.sel === '.pe-hdb01' && !x.media)).toBe(false);
  });

  it('値の途中のコメントは残せないので、そのルールを書き換えずに止める', () => {
    const page = crossHead();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD).replace('\n    [content-start]', '\n    /* MID */ [content-start]');
    expect(css).toContain('/* MID */');
    const p2 = { ...page, els: page.els.map((e) => (e.id === 'pe-hdb01' ? { ...e, x: 320 } : e)) };
    const r = patchGridCss(css, g.rules, generateGrid(AREA, p2, null, newKey).rules);
    expect(r.conflict).toBe(`|.${AREA}`);
    expect((r as { why?: string }).why).toBe('comment');
  });
});
