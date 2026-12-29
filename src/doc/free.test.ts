import { describe, expect, it } from 'vitest';
import { parseCss } from './css';
import { alignBoxes, blankFreeSection, childSel, distributeBoxes, newPeClass, readingIndex, reorderZ, spClusters, spRules, upsertRule, type SpItem } from './free';
import { cleanupRemoved, removeFreeRules } from './freeCopy';
import { parseHtml } from './html';
import { blankProject } from './samples';

describe('自由配置の CSS（UX-02）', () => {
  it('同じ操作を繰り返しても、ルールも宣言も増えない', () => {
    let css = '.title { color: red; }\n';
    for (let i = 0; i < 3; i++) css = upsertRule(css, '.pe-aaaaa', null, [['position', 'absolute'], ['left', '10%'], ['top', '40px']]);
    expect(css.match(/\.pe-aaaaa/g)?.length).toBe(1);
    expect(css.match(/left:/g)?.length).toBe(1);
    css = upsertRule(css, '.pe-aaaaa', null, [['left', '12.5%']]);
    expect(css).toContain('left: 12.5%;');
    expect(css).toContain('.title { color: red; }');
  });

  it('@media の中には、同じ条件のかたまりに足す', () => {
    let css = '@media (max-width: 767px) {\n  .a { color: red; }\n}\n';
    css = upsertRule(css, childSel('pe-bbbbb', 'sp', 'pe-ccccc'), '(max-width: 767px)', [['grid-row', '1']]);
    expect(parseCss(css).media.length).toBe(1);
    expect(parseCss(css).rules.find((r) => r.selector.includes('pe-bbbbb'))?.media).toBe('(max-width: 767px)');
  });

  it('消した要素のルールだけを消し、もとの CSS は残す。空の @media も消す', () => {
    // UX-02.1.2：ルールごとに PageEdit が書く形か確かめるので、PC・スマホとも実際に書く形にした
    let css = '.title { color: red; }\n\n.pe-aaaaa {\n  position: absolute;\n  left: 1%;\n  top: 0px;\n}\n\n@media (max-width: 767px) {\n  .pe-free.pe-zzzzz > .pe-aaaaa {\n    position: relative;\n    grid-row: 1;\n    grid-column: 1;\n    justify-self: stretch;\n    align-self: stretch;\n  }\n}\n';
    css = removeFreeRules(css, ['pe-aaaaa']);
    expect(css).not.toContain('pe-aaaaa');
    expect(css).not.toContain('@media');
    expect(css).toContain('.title { color: red; }');
    // 利用者が書いた、pe- 以外を含むセレクターは消さない
    expect(removeFreeRules('.hero .pe-aaaaa { color: red; }', ['pe-aaaaa'])).toContain('.hero .pe-aaaaa');
  });

  it('消した要素がほかのページで使われていれば、ルールは消さない', () => {
    // UX-02.1：片付けるのは自由配置のエリアの中の要素だけ（エリアの外の pe- のクラスは利用者のものとして扱う）ので、エリアの中に置いて確かめる
    const page = '<body><section class="pe-free pe-zzzzz"><p class="pe-aaaaa">x</p></section></body>';
    // UX-02.1.1：left だけのルールは手書きとして扱うので、PageEdit が書く形（position・left・top）にする
    const files = { 'a.html': page, 'b.html': page, 'css/style.css': '.pe-aaaaa { position: absolute; left: 1%; top: 0px; }\n' };
    const n = parseHtml(page).body!.children[0].children[0];
    const after = { ...files, 'b.html': '<body><section class="pe-free pe-zzzzz"></section></body>' };
    expect(cleanupRemoved(files, after, [n])).toEqual({});
    expect(cleanupRemoved(files, { ...after, 'a.html': after['b.html'] }, [n])['css/style.css']).not.toContain('pe-aaaaa');
  });

  it('新しい名前は、使われている名前とぶつからない', () => {
    const taken = new Set(['pe-00000']);
    let i = 0;
    const seq = [0, 0, 1 / 36 ** 5];
    const id = newPeClass(taken, () => seq[i++] ?? Math.random());
    expect(id).not.toBe('pe-00000');
    expect(taken.has(id)).toBe(true);
  });
});

describe('揃える・等間隔・重なりの順・読む順', () => {
  const bs = [{ x: 10, y: 10, w: 100, h: 20 }, { x: 200, y: 50, w: 50, h: 40 }, { x: 400, y: 30, w: 60, h: 10 }];
  it('1 つならエリアに、複数なら範囲に揃える', () => {
    expect(alignBoxes([bs[0]], 'hcenter', { w: 1000, h: 500 })[0].x).toBe(450);
    expect(alignBoxes(bs, 'right', { w: 1000, h: 500 }).map((b) => b.x + b.w)).toEqual([460, 460, 460]);
    expect(alignBoxes(bs, 'top', { w: 1000, h: 500 }).map((b) => b.y)).toEqual([10, 10, 10]);
  });
  it('等間隔：両端はそのまま、隙間をそろえる', () => {
    const d = distributeBoxes(bs, 'x');
    expect(d[0].x).toBe(10);
    expect(d[2].x).toBe(400);
    expect(d[1].x - (d[0].x + d[0].w)).toBeCloseTo(d[2].x - (d[1].x + d[1].w));
  });
  it('前面・背面', () => {
    expect(reorderZ(['a', 'b', 'c'], new Set(['a']), 'front')).toEqual(['b', 'c', 'a']);
    expect(reorderZ(['a', 'b', 'c'], new Set(['c']), 'back')).toEqual(['c', 'a', 'b']);
    expect(reorderZ(['a', 'b', 'c'], new Set(['a']), 'forward')).toEqual(['b', 'a', 'c']);
    expect(reorderZ(['a', 'b', 'c'], new Set(['c']), 'backward')).toEqual(['a', 'c', 'b']);
  });
  it('新しい要素は、上から・同じ高さなら左からの順に入れる', () => {
    const kids = [{ x: 0, y: 0, w: 100, h: 40 }, { x: 0, y: 100, w: 100, h: 40 }];
    expect(readingIndex(kids, { x: 0, y: 50, w: 10, h: 20 })).toBe(1);
    expect(readingIndex(kids, { x: 200, y: 5, w: 10, h: 20 })).toBe(1);
    expect(readingIndex(kids, { x: 0, y: 300, w: 10, h: 20 })).toBe(2);
  });
});

describe('スマホの並び（UX-02 の判断 1）', () => {
  const item = (cls: string, kind: SpItem['kind'], box: SpItem['box'], z: number, split = false): SpItem => ({ cls, kind, box, z, split });
  it('画像の上の見出しは、同じ行に重ねたまま。少し重なっているだけの文字は、別々の行', () => {
    const img = item('pe-img00', 'image', { x: 0, y: 0, w: 1000, h: 400 }, 1);
    const title = item('pe-tit00', 'text', { x: 100, y: 150, w: 400, h: 80 }, 2);
    const a = item('pe-aaaaa', 'text', { x: 0, y: 500, w: 300, h: 60 }, 3);
    const b = item('pe-bbbbb', 'text', { x: 280, y: 540, w: 300, h: 60 }, 4);
    const cs = spClusters([img, title, a, b]);
    expect(cs.length).toBe(3);
    expect(cs[0].base?.cls).toBe('pe-img00');
    expect(cs[0].members.map((m) => m.cls)).toEqual(['pe-tit00']);
    const rules = spRules('pe-area0', 1000, cs);
    const rowOf = (c: string) => rules.find((r) => r.selector.endsWith(c))!.entries.find(([p]) => p === 'grid-row')![1];
    expect(rowOf('pe-img00')).toBe(rowOf('pe-tit00'));
    expect(rowOf('pe-aaaaa')).not.toBe(rowOf('pe-bbbbb'));
    // 文字の大きさは書かない（利用者が決めた大きさを変えない）
    expect(rules.flatMap((r) => r.entries).some(([p]) => p === 'font-size')).toBe(false);
    // はみ出しを切らない
    expect(rules.flatMap((r) => r.entries).some(([p, v]) => p === 'overflow' && v === 'hidden')).toBe(false);
  });
  it('「ばらして縦に並べる」にした重なりは、PC を動かしても、ばらしたまま', () => {
    const img = item('pe-img00', 'image', { x: 0, y: 0, w: 1000, h: 400 }, 1);
    const title = item('pe-tit00', 'text', { x: 100, y: 150, w: 400, h: 80 }, 2, true);
    expect(spClusters([img, title]).length).toBe(2);
    // 自動で別々の行になっていただけ（印がない）なら、重なれば同じ行にまとめる
    expect(spClusters([img, { ...title, split: false }]).length).toBe(1);
  });
  it('スマホのセレクターは、タブレット・PC より強い', () => {
    expect(childSel('pe-x0000', 'pc', 'pe-a0000')).toBe('.pe-x0000');
    expect(childSel('pe-x0000', 'tablet', 'pe-a0000')).toBe('.pe-free > .pe-x0000');
    expect(childSel('pe-x0000', 'sp', 'pe-a0000')).toBe('.pe-free.pe-a0000 > .pe-x0000');
  });
});

describe('白紙の制作物（UX-02 の判断 5）', () => {
  // UX-02.2-B で仕様を変更：白紙から作る制作物は案D-3 改善版。配置の CSS は style.css ではなく、
  // 配置専用の css/pageedit-layout.css に書き、style.css より先に読み込む（以前は style.css に案C の配置を書いていた）
  it('自由配置のエリアが 1 つあり、見出しと文章が置いてある（配置専用の CSS を先に読み込む）', () => {
    const p = blankProject('テスト');
    const doc = parseHtml(p.files['index.html']);
    const area = doc.all.find((n) => (n.attrs.class ?? '').includes('pe-free'))!;
    expect(area).toBeTruthy();
    expect(area.children.map((c) => c.tag)).toEqual(['h1', 'p']);
    expect(doc.stylesheets.map((l) => l.href)).toEqual(['css/pageedit-layout.css', 'css/style.css']);
    const css = parseCss(p.files['css/pageedit-layout.css']);
    expect(css.error).toBeNull();
    expect(css.rules.some((r) => r.selector === '.pe-free')).toBe(true);
    expect(css.rules.some((r) => r.media === '(max-width: 767px)')).toBe(true);
    expect(parseCss(p.files['css/style.css']).error).toBeNull();
    expect(p.files['css/style.css']).not.toContain('pe-');
    // 画面の操作用の情報（data-pe など）は入らない
    expect(p.files['index.html']).not.toMatch(/data-pe|contenteditable/);
  });
  it('blankFreeSection はクラスを指定どおりに使う', () => {
    const s = blankFreeSection({ area: 'pe-a0000', title: 'pe-t0000', lead: 'pe-l0000' });
    expect(s.html).toContain('class="pe-free pe-a0000"');
    expect(s.css).toContain('.pe-t0000');
  });
});
