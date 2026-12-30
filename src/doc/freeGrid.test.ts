import { describe, expect, it } from 'vitest';
import {
  areaInnerHtml, editedRule, generateGrid, gridCssText, gridDiff, gridRulesOf, inferBands, LAYOUT_FALLBACK, LAYOUT_HEAD, looksGenerated, orderIds, parseGridArea, patchGridCss, structureOf, widenButton,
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
// 背景に使った四角形の上の、見出しとボタン
const overRect = (): GPage => ({ minH: 0, els: [el('pe-rc001', 'rect', 380, 80, 520, 260, 1), el('pe-rh001', 'heading', 420, 120, 440, 50, 2), el('pe-rb001', 'button', 420, 220, 160, 51, 3)] });
// 写真の上に文字が 1 つ
const overOne = (): GPage => ({ minH: 0, els: [el('pe-ph001', 'image', 400, 60, 480, 300, 1), el('pe-pt001', 'heading', 440, 180, 400, 50, 2)] });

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
  const cases: [string, () => GPage][] = [['bigImage', bigImage], ['crossHead', crossHead], ['twoCols', twoCols], ['overText', overText], ['overRect', overRect], ['overOne', overOne]];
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

describe('仕上げ修正：スマホで、上に文字のある写真（背景の四角形）の高さ', () => {
  const sp = (g: GOut, id: string) => new Map(g.rules.find((r) => r.media && r.sel === `.${id}`)!.decls);
  const pc = (g: GOut) => g.rules.filter((r) => !r.media);

  it('スマホのルールで、大きさを中身で決めない指定を外し、PC と同じ縦横の比にする（写真・四角形）', () => {
    for (const [page, id, ratio] of [[overText(), 'pe-bg001', '1280 / 560'], [overRect(), 'pe-rc001', '520 / 260'], [overOne(), 'pe-ph001', '480 / 300']] as const) {
      const d = sp(generateGrid(AREA, page, null, newKey), id);
      expect(d.get('contain')).toBe('none');
      expect(d.get('height')).toBe('auto');
      expect(d.get('aspect-ratio')).toBe(ratio);
      expect(d.get('grid-column')).toBe('full');
    }
  });

  it('PC とタブレットのルール・HTML の並びは、前の書き方と同じ。変わるのはスマホの写真のルールだけ', () => {
    for (const [page, id] of [[overText(), 'pe-bg001'], [overRect(), 'pe-rc001'], [overOne(), 'pe-ph001'], [twoCols(), ''], [bigImage(), '']] as const) {
      // 入れ物の名前をそろえるため、名前の番号はそれぞれ 0 から
      const keys = () => {
        let n = 0;
        return () => `pe-k${String(n++).padStart(4, '0')}`;
      };
      const now = generateGrid(AREA, page, null, keys());
      const old = generateGrid(AREA, page, { oldPhoto: true }, keys());
      expect(gridDiff(pc(now), pc(old)).rules).toBe(0);
      expect(orderIds(now.order)).toEqual(orderIds(old.order));
      expect(gridDiff(now.rules, old.rules).sels).toEqual(id ? [`(max-width: 767px)|.${id}`] : []);
      // PC の背景のルールはそのまま（contain: size）
      if (id) expect(new Map(now.rules.find((r) => !r.media && r.sel === `.${id}`)!.decls).get('contain')).toBe('size');
    }
  });

  it('前の書き方のファイル：開いただけでは変わらない。触ったセクションでは、写真のルールが今の書き方になる', () => {
    const page = overText();
    const old = generateGrid(AREA, page, { oldPhoto: true }, newKey);
    const f = filesOf(page, old);
    const P = reopen(f.html, f.css);
    expect(P.problems).toEqual([]);
    const bands = inferBands(AREA, P.page, P.wrapOf, newKey);
    const now = generateGrid(AREA, P.page, { wrapOf: P.wrapOf, bands }, newKey);
    const ids = P.page.els.map((e) => e.id);
    // 今の書き方と比べると違う。前の書き方で読み直すと、手で直したとはみなさない
    expect(editedRule(f.css, now.rules, ids)).not.toBeNull();
    const before = generateGrid(AREA, P.page, { wrapOf: P.wrapOf, bands, oldPhoto: true }, newKey);
    expect(editedRule(f.css, before.rules, ids)).toBeNull();
    // 開いただけ：同じルールを当てても、ファイルの文字は変わらない
    expect(patchGridCss(f.css, before.rules, before.rules).text).toBe(f.css.endsWith('\n') ? f.css : `${f.css}\n`);
    // 文字を 10px 動かす：写真のスマホのルールが今の書き方になる。PC の写真のルールは変わらない
    const moved = { ...P.page, els: P.page.els.map((e) => (e.id === 'pe-ov002' ? { ...e, x: e.x + 10 } : e)) };
    const after = generateGrid(AREA, moved, { wrapOf: P.wrapOf, bands }, newKey);
    const r = patchGridCss(f.css, before.rules, after.rules);
    expect(r.conflict).toBeUndefined();
    const rules = gridRulesOf(r.text!);
    const spBg = new Map(rules.find((x) => x.media && x.sel === '.pe-bg001')!.decls);
    expect(spBg.get('aspect-ratio')).toBe('1280 / 560');
    expect(spBg.get('contain')).toBe('none');
    const pcBg = rules.find((x) => !x.media && x.sel === '.pe-bg001')!;
    expect(pcBg.decls).toEqual(old.rules.find((x) => !x.media && x.sel === '.pe-bg001')!.decls);
    // 書き換えたファイルを開き直しても、配置は同じ
    const P2 = reopen(f.html, r.text!);
    for (const e of moved.els) {
      const q = P2.page.els.find((x) => x.id === e.id)!;
      expect([q.x, q.y, q.w, q.h].map((v) => Math.round(v))).toEqual([e.x, e.y, e.w, e.h].map((v) => Math.round(v)));
    }
  });

  it('写真のスマホのルールを手で直したファイルは、どちらの書き方とも違うので、手で直したとみなす', () => {
    const page = overText();
    const g = generateGrid(AREA, page, null, newKey);
    const css = gridCssText(g.rules, LAYOUT_HEAD).replace(/(@media[^{]*\{[\s\S]*?\.pe-bg001 \{[^}]*?)aspect-ratio: 1280 \/ 560;/, '$1aspect-ratio: 4 / 3;');
    expect(css).toContain('aspect-ratio: 4 / 3;');
    const ids = page.els.map((e) => e.id);
    expect(editedRule(css, g.rules, ids)).toContain('手で直されています');
    expect(editedRule(css, generateGrid(AREA, page, { oldPhoto: true }, newKey).rules, ids)).toContain('手で直されています');
  });
});

describe('仕上げ修正：1 行から折り返したボタンを広げる位置と幅', () => {
  const btn = (x: number, w = 160) => el('pe-bt001', 'button', x, 300, w, 51, 2);
  it('まん中：右へ広げる（位置は変えない）', () => {
    expect(widenButton(btn(500), 240, [])).toEqual({ x: 500, w: 240 });
  });
  it('右端の近く：右へ広げられる分を使い、足りない分だけ左へ広げる（右端を超えない）', () => {
    expect(widenButton(btn(1100), 240, [])).toEqual({ x: 1040, w: 240 });
    expect(widenButton(btn(1120), 240, [])).toEqual({ x: 1040, w: 240 });
  });
  it('左端：右へ広げる。セクションの幅に入りきらないときは広げない', () => {
    expect(widenButton(btn(0), 300, [])).toEqual({ x: 0, w: 300 });
    expect(widenButton(btn(0), 1300, [])).toBeNull();
  });
  it('縮めない（今の幅以下なら変えない）', () => {
    expect(widenButton(btn(500, 240), 200, [])).toBeNull();
    expect(widenButton(btn(500, 240), 240.4, [])).toBeNull();
  });
  it('左へ広げると、となりのものに新しく重なるときは広げない', () => {
    const left = el('pe-tx001', 'text', 900, 300, 180, 60, 1);
    expect(widenButton(btn(1100), 240, [left])).toBeNull();
    // となりが上下にずれていて重ならないときは広げる
    const above = el('pe-tx002', 'text', 900, 200, 180, 60, 1);
    expect(widenButton(btn(1100), 240, [above])).toEqual({ x: 1040, w: 240 });
  });
  it('もともと重なっているもの（下の写真など）は、新しい重なりとみなさない', () => {
    const photo = el('pe-ph009', 'image', 800, 200, 480, 300, 1);
    expect(widenButton(btn(1100), 240, [photo])).toEqual({ x: 1040, w: 240 });
  });
  it('右へ広げると右のものに新しく重なるときは、左へも広げて、重ならない所まで右に寄せる', () => {
    const right = el('pe-tx003', 'text', 700, 300, 180, 60, 1);
    // 右端を、右の文章の左端（700）に合わせる
    expect(widenButton(btn(500), 240, [right])).toEqual({ x: 460, w: 240 });
  });
  it('右にも左にも新しく重なるときは、広げない（今までどおり折り返す）', () => {
    const right = el('pe-tx003', 'text', 700, 300, 180, 60, 1);
    const left = el('pe-tx004', 'text', 300, 300, 190, 60, 1);
    expect(widenButton(btn(500), 240, [right, left])).toBeNull();
    // すき間が足りれば、その間に入れる
    const left2 = el('pe-tx005', 'text', 300, 300, 150, 60, 1);
    expect(widenButton(btn(500), 240, [right, left2])).toEqual({ x: 460, w: 240 });
  });
  it('右に入りきらず、左へ広げると重なるときも、右端との間に寄せられなければ広げない', () => {
    // 右端の近く：左の文章との間が足りない
    const left = el('pe-tx006', 'text', 900, 300, 180, 60, 1);
    expect(widenButton(btn(1100), 240, [left])).toBeNull();
  });
  it('右へ広げても、上下にずれていて重ならないものは数えない', () => {
    const below = el('pe-tx007', 'text', 700, 380, 180, 60, 1);
    expect(widenButton(btn(500), 240, [below])).toEqual({ x: 500, w: 240 });
  });
  it('写真の上のボタン：もともと重なっている写真は数えず、写真の上の別の文字には重ねない', () => {
    const photo = el('pe-ph010', 'image', 400, 200, 600, 300, 1);
    expect(widenButton(btn(500), 240, [photo])).toEqual({ x: 500, w: 240 });
    const caption = el('pe-tx008', 'text', 720, 300, 200, 50, 3);
    expect(widenButton(btn(500), 240, [photo, caption])).toEqual({ x: 480, w: 240 });
  });
});
