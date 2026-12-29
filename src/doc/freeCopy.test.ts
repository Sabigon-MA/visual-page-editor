import { describe, expect, it } from 'vitest';
import { parseCss } from './css';
import { childSel, renameSpRules, spClusters, spRules, upsertRule, writeSpDiff, SP_MEDIA, type SpItem } from './free';
import { addRules, cleanupRemoved, cloneFragment, hasEvidence, makeCtx, missingAssets, placementClass, rebaseUrl, removeFreeRules, sharedPlacement, sigOf } from './freeCopy';
import { parseHtml } from './html';

const rule = (css: string, sel: string, media: string | null = null) => parseCss(css).rules.find((r) => r.selector.replace(/\s+/g, '') === sel.replace(/\s+/g, '') && r.media === media) ?? null;
const val = (css: string, sel: string, prop: string, media: string | null = null) => {
  const d = rule(css, sel, media)?.decls.filter((x) => x.prop === prop && !x.disabled).pop();
  return d ? d.value.trim() + (d.important ? ' !important' : '') : null;
};
// PageEdit が書いた形の CSS（エリア pe-area1 と、子 pe-aaaaa・pe-bbbbb）
// UX-02.1.2：片付けはルールごとに PageEdit の書く形か確かめるようになったので、タブレット・スマホのルールも実際に書く形（印のプロパティ入り）にした
const PLACED = `.pe-free { position: relative; }
.pe-area1 { max-width: 1080px; margin: 0 auto; min-height: 520px; }
.pe-aaaaa { position: absolute; left: 10%; top: 40px; margin: 0; width: 30%; z-index: 1; }
.pe-bbbbb { position: absolute; left: 50%; top: 40px; margin: 0; z-index: 2; }
@media (max-width: 1023px) {
  .pe-free > .pe-aaaaa { position: absolute; left: 5%; top: 40px; }
}
@media (max-width: 767px) {
  body .pe-free.pe-area1 { display: grid; grid-template-columns: minmax(0, 1fr); row-gap: 16px; }
  .pe-free.pe-area1 > .pe-aaaaa { position: relative; grid-row: 1; grid-column: 1; margin: 0; justify-self: stretch; align-self: stretch; }
  .pe-free.pe-area1 > .pe-bbbbb { position: relative; grid-row: 2; grid-column: 1; margin: 0; justify-self: stretch; align-self: stretch; }
}
`;
const PAGE = (inner = '') => `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/style.css"></head><body><main>
<section class="pe-free pe-area1"><h2 class="pe-aaaaa title">見出し</h2><img class="pe-bbbbb photo" src="images/photo.png" alt="写真">${inner}</section>
</main></body></html>`;
const nodeOf = (html: string, cls: string) => parseHtml(html).all.find((n) => (n.attrs.class ?? '').split(/\s+/).includes(cls))!;

describe('配置用のクラスの見分け方（UX-02.1）', () => {
  it('PageEdit が位置を書いたクラスは、配置用のクラスとして使う', () => {
    const files = { 'index.html': PAGE(), 'css/style.css': PLACED };
    expect(placementClass(makeCtx(files), nodeOf(PAGE(), 'pe-aaaaa'), 'child')).toBe('pe-aaaaa');
    expect(placementClass(makeCtx(files), nodeOf(PAGE(), 'pe-area1'), 'area')).toBe('pe-area1');
  });

  it('利用者が作った pe-title・pe-photo・pe-about は、配置用のクラスと決めない', () => {
    for (const c of ['pe-title', 'pe-photo', 'pe-about', 'pe-ab12x']) {
      const html = `<body><section class="pe-free pe-area1"><p class="${c}">x</p></section></body>`;
      const files = { 'index.html': html, 'css/style.css': `.${c} { color: red; font-size: 20px; }\n${PLACED}` };
      expect(placementClass(makeCtx(files), nodeOf(html, c), 'child')).toBeNull();
      expect(hasEvidence(makeCtx(files), c, 'child')).toBe(false);
    }
  });

  it('位置の書き方をしていても、JavaScript から使うクラス・2 つ以上の要素が使うクラスは、位置を書くクラスにしない', () => {
    const html = `<body><section class="pe-free pe-area1"><p class="pe-title">x</p></section></body>`;
    const css = '.pe-title { position: absolute; left: 1%; top: 2px; }\n';
    expect(placementClass(makeCtx({ 'a.html': html, 'css/s.css': css, 'js/app.js': "document.querySelector('.pe-title')" }), nodeOf(html, 'pe-title'), 'child')).toBeNull();
    const two = { 'a.html': html, 'b.html': html, 'css/s.css': css };
    expect(placementClass(makeCtx(two), nodeOf(html, 'pe-title'), 'child')).toBeNull();
    // 以前の複製で共有している配置用のクラス：編集した要素だけ独立させるための候補になる
    expect(sharedPlacement(makeCtx(two), nodeOf(html, 'pe-title'), 'child')).toBe('pe-title');
  });
});

describe('削除のあとの片付け（不具合 3）', () => {
  it('並んだセレクターは、使われなくなった方だけを外す（PageEdit の配置のルール）', () => {
    // UX-02.1.2：left だけのルールは手書きとして残すので、PageEdit が書く形（position・left・top）にした
    const css = '.pe-aaaaa, .pe-bbbbb {\n  position: absolute;\n  left: 10%;\n  top: 40px;\n}\n';
    expect(removeFreeRules(css, ['pe-aaaaa'])).toBe('.pe-bbbbb {\n  position: absolute;\n  left: 10%;\n  top: 40px;\n}\n');
  });

  it('手書きと思われるルールは、セレクターも宣言もそのまま残す', () => {
    const keep = [
      '.pe-aaaaa, .card {\n  color: red;\n}\n',
      '.pe-aaaaa, .pe-bbbbb {\n  color: red;\n}\n', // 配置以外のプロパティ
      '.hero .pe-aaaaa {\n  left: 1%;\n}\n', // 複合セレクター
      '.pe-aaaaa:hover {\n  left: 1%;\n}\n', // 疑似クラス
      '.pe-aaaaa::before {\n  left: 1%;\n}\n', // 疑似要素
      '.pe-aaaaa {\n  left: 1% !important;\n}\n',
      '.pe-aaaaa {\n  /* 手で調整 */\n  left: 1%;\n}\n',
      '.pe-aaaaa {\n  left: 1%;\n  /* top: 3px; */\n}\n',
    ];
    for (const css of keep) expect(removeFreeRules(css, ['pe-aaaaa'])).toBe(css);
  });

  it('関係のない @media（空のものも）は変えない。消したルールで空になった @media だけを消す', () => {
    const css = '@media print {\n}\n\n.title { color: red; }\n\n@media (max-width: 767px) {\n  .pe-free.pe-area1 > .pe-aaaaa {\n    position: relative;\n    grid-row: 1;\n    grid-column: 1;\n    justify-self: stretch;\n    align-self: stretch;\n  }\n}\n'; // UX-02.1.2：スマホのルールも PageEdit が書く形にした
    const out = removeFreeRules(css, ['pe-aaaaa']);
    expect(out).toContain('@media print {\n}');
    expect(out).not.toContain('max-width: 767px');
    expect(out).toContain('.title { color: red; }');
  });

  it('自由配置以外の要素を消しても、CSS には触らない', () => {
    const html = '<body><main><p class="pe-title">x</p></main></body>';
    const files = { 'index.html': html, 'css/s.css': '.pe-title { position: absolute; left: 1%; }\n' };
    expect(cleanupRemoved(files, { ...files, 'index.html': '<body><main></main></body>' }, [nodeOf(html, 'pe-title')])).toEqual({});
  });

  it('JavaScript が使うクラスのルールは消さない', () => {
    const files = { 'index.html': PAGE(), 'css/style.css': PLACED, 'js/app.js': "el.classList.add('pe-aaaaa')" };
    const after = { ...files, 'index.html': PAGE().replace('<h2 class="pe-aaaaa title">見出し</h2>', '') };
    expect(cleanupRemoved(files, after, [nodeOf(PAGE(), 'pe-aaaaa')])).toEqual({});
  });

  it('消した要素の配置のルールは、PC・タブレット・スマホとも片付ける。ほかの要素のルールは残す', () => {
    const files = { 'index.html': PAGE(), 'css/style.css': PLACED };
    const after = { ...files, 'index.html': PAGE().replace('<h2 class="pe-aaaaa title">見出し</h2>', '') };
    const out = cleanupRemoved(files, after, [nodeOf(PAGE(), 'pe-aaaaa')])['css/style.css'];
    expect(out).not.toContain('pe-aaaaa');
    expect(out).toContain('.pe-bbbbb { position: absolute');
    expect(out).toContain('.pe-free.pe-area1 > .pe-bbbbb');
    expect(out).not.toContain('max-width: 1023px'); // 消したルールで空になった @media
  });
});

describe('複製・コピー・貼り付け（不具合 1・2）', () => {
  const files = { 'index.html': PAGE(), 'css/style.css': PLACED };
  const h2 = '<h2 class="pe-aaaaa title">見出し</h2>';

  it('要素を写すと、新しい配置用のクラスで、PC・タブレット・スマホのルールが写る。元のルールは変わらない', () => {
    const out = cloneFragment({ html: h2, rootInFree: true, src: { page: 'index.html', files }, dst: { page: 'index.html', files }, area: 'pe-area1' });
    const nn = out.classMap.get('pe-aaaaa')!;
    expect(nn).toMatch(/^pe-[a-z0-9]{5}$/);
    expect(out.html).toBe(`<h2 class="${nn} title">見出し</h2>`); // 通常のクラス title は残す
    const css = addRules(files, out.rules, (f) => f)['css/style.css'];
    expect(val(css, `.${nn}`, 'left')).toBe('10%');
    expect(val(css, `.pe-free > .${nn}`, 'left', '(max-width: 1023px)')).toBe('5%');
    expect(val(css, `.pe-free.pe-area1 > .${nn}`, 'grid-row', SP_MEDIA)).toBe('1');
    // 元のルールは 1 行も変わらない（写したルールは、同じ条件の @media の中か、後ろに足す）
    for (const line of PLACED.split('\n').filter((l) => l.includes('{') && l.includes('}'))) expect(css).toContain(line);
    // 写した方を動かしても、元のルールは変わらない
    const moved = upsertRule(css, `.${nn}`, null, [['left', '40%']]);
    expect(val(moved, '.pe-aaaaa', 'left')).toBe('10%');
  });

  it('共通のセレクターは写さない。!important は残す', () => {
    const css = `${PLACED}.pe-aaaaa, .card {\n  color: red !important;\n}\n.hero .card { color: blue; }\n`;
    const f = { ...files, 'css/style.css': css };
    const out = cloneFragment({ html: h2, rootInFree: true, src: { page: 'index.html', files: f }, dst: { page: 'index.html', files: f }, area: 'pe-area1' });
    const nn = out.classMap.get('pe-aaaaa')!;
    const next = addRules(f, out.rules, (x) => x)['css/style.css'];
    expect(val(next, `.${nn}`, 'color')).toBe('red !important');
    expect(next.match(/\.card/g)!.length).toBe(2); // .card のセレクターは増えない
  });

  it('手書きのセレクターにも出てくるクラスは、残したまま新しい名前を足す', () => {
    const css = `${PLACED}.hero .pe-aaaaa { color: blue; }\n`;
    const f = { ...files, 'css/style.css': css };
    const out = cloneFragment({ html: h2, rootInFree: true, src: { page: 'index.html', files: f }, dst: { page: 'index.html', files: f }, area: 'pe-area1' });
    const nn = out.classMap.get('pe-aaaaa')!;
    expect(out.html).toContain(`class="pe-aaaaa title ${nn}"`);
    expect(out.rules.some((r) => r.selector.includes('.hero'))).toBe(false);
  });

  it('エリアを写すと、エリアと中の要素に新しい名前が付き、スマホのルールの対応も保つ。画像とリンクは残る', () => {
    const area = '<section class="pe-free pe-area1"><h2 class="pe-aaaaa title">見出し</h2><img class="pe-bbbbb photo" src="images/photo.png" alt="写真"><a href="menu.html">メニュー</a></section>';
    const out = cloneFragment({ html: area, rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'index.html', files } });
    const [na, nx, ny] = ['pe-area1', 'pe-aaaaa', 'pe-bbbbb'].map((c) => out.classMap.get(c)!);
    expect(out.html).toContain(`class="pe-free ${na}"`);
    expect(out.html).toContain('src="images/photo.png"');
    expect(out.html).toContain('href="menu.html"');
    const css = addRules(files, out.rules, (f) => f)['css/style.css'];
    expect(val(css, `.pe-free.${na} > .${nx}`, 'grid-row', SP_MEDIA)).toBe('1');
    expect(val(css, `.pe-free.${na} > .${ny}`, 'grid-row', SP_MEDIA)).toBe('2');
    expect(val(css, `body .pe-free.${na}`, 'display', SP_MEDIA)).toBe('grid');
  });

  it('ページを写すと、別の文書なので id は変えず、配置用のクラスだけ新しくする', () => {
    const page = PAGE('<p id="lead" class="pe-ccccc">x</p>');
    const f = { 'index.html': page, 'css/style.css': `${PLACED}.pe-ccccc { position: absolute; left: 1%; top: 2px; }\n` };
    const out = cloneFragment({ html: page, rootInFree: false, src: { page: 'index.html', files: f }, dst: { page: 'index-copy.html', files: f }, pageCopy: true });
    expect(out.html).toContain('id="lead"');
    expect(out.html).not.toContain('pe-aaaaa');
    expect(out.html).toContain('<!DOCTYPE html>');
    expect(out.classMap.size).toBe(4);
  });

  it('コピーしたあとで元を消しても、コピーした時点のルールで貼り付けられる', () => {
    const after = { ...files, 'index.html': PAGE().replace(h2, ''), 'css/style.css': cleanupRemoved(files, { ...files, 'index.html': PAGE().replace(h2, '') }, [nodeOf(PAGE(), 'pe-aaaaa')])['css/style.css'] };
    expect(after['css/style.css']).not.toContain('pe-aaaaa');
    const out = cloneFragment({ html: h2, rootInFree: true, src: { page: 'index.html', files }, dst: { page: 'index.html', files: after }, area: 'pe-area1', noSp: true });
    const css = addRules(after, out.rules, (f) => f)['css/style.css'];
    expect(val(css, `.${out.classMap.get('pe-aaaaa')}`, 'width')).toBe('30%');
  });

  it('別のフォルダーのページ・別の CSS へ貼り付けると、相対パスを合わせる', () => {
    const src = { 'index.html': PAGE(), 'css/style.css': `${PLACED}.pe-bbbbb { background: url(../images/bg.png); }\n` };
    const dst = { ...src, 'rooms/detail.html': '<body><section class="pe-free pe-area9"></section></body>', 'rooms/room.css': '' };
    const img = '<img class="pe-bbbbb" src="images/photo.png?v=2" srcset="images/photo.png 1x, images/photo@2x.png 2x" style="background:url(images/x.png)"><a href="#top">上へ</a><a href="https://example.com/a.png">外</a><a href="mailto:a@example.com">メール</a><a href="tel:0123">電話</a><img src="data:image/png;base64,AAA">';
    const out = cloneFragment({ html: img, rootInFree: true, src: { page: 'index.html', files: src }, dst: { page: 'rooms/detail.html', files: dst }, area: 'pe-area9', noSp: true });
    expect(out.html).toContain('src="../images/photo.png?v=2"');
    expect(out.html).toContain('srcset="../images/photo.png 1x, ../images/photo@2x.png 2x"');
    expect(out.html).toContain('url(../images/x.png)');
    for (const keep of ['href="#top"', 'href="https://example.com/a.png"', 'href="mailto:a@example.com"', 'href="tel:0123"', 'src="data:image/png;base64,AAA"']) expect(out.html).toContain(keep);
    const css = addRules(dst, out.rules, () => 'rooms/room.css')['rooms/room.css'];
    expect(val(css, `.${out.classMap.get('pe-bbbbb')}`, 'background')).toBe('url(../images/bg.png)');
    expect(rebaseUrl('../../outside.png', 'a/index.html', 'b/c/d.html')).toBe('../../outside.png'); // ルートより上はそのまま
  });

  it('同じページに写すと、新しい id を付け、写した範囲の中の参照だけを合わせる', () => {
    // UX-02.1.2：写すのは複製元のページが読み込む CSS だけになったので、ページから css/s.css を読み込む
    const page = '<head><link rel="stylesheet" href="css/s.css"></head><body><main><h2 id="hero-title-2">先</h2><section id="hero"><h2 id="hero-title">見出し</h2><label for="mail">メール</label><input id="mail" aria-describedby="hero-title note"><a href="#hero-title">見出しへ</a><a href="other.html#hero-title">別のページ</a></section><p id="note">注意</p></main></body>';
    const frag = page.slice(page.indexOf('<section'), page.indexOf('</section>') + 10);
    const f = { 'index.html': page, 'css/s.css': '#hero-title { color: #ffffff; }\n.x #mail:focus { outline: 1px solid #000; }\n#note { color: red; }\n' };
    const out = cloneFragment({ html: frag, rootInFree: false, src: { page: 'index.html', files: f }, dst: { page: 'index.html', files: f } });
    expect(out.html).toContain('id="hero-2"');
    expect(out.html).toContain('id="hero-title-3"'); // hero-title-2 は使われている
    expect(out.html).toContain('for="mail-2"');
    expect(out.html).toContain('aria-describedby="hero-title-3 note"'); // 範囲の外の note はそのまま
    expect(out.html).toContain('href="#hero-title-3"');
    expect(out.html).toContain('href="other.html#hero-title"'); // ほかのページへのリンクは変えない
    const css = addRules(f, out.rules, (x) => x)['css/s.css'];
    expect(val(css, '#hero-title-3', 'color')).toBe('#ffffff');
    expect(val(css, '.x #mail-2:focus', 'outline')).toBe('1px solid #000');
    expect(rule(css, '#note-2')).toBeNull();
    expect(css.startsWith(f['css/s.css'].trimEnd())).toBe(true);
  });

  it('素材：貼り付ける先にない、または同じ名前で中身が違えば、止める理由になる', () => {
    const need = { 'images/photo.png': sigOf('data:image/png;base64,AAAA') };
    expect(missingAssets(need, { 'images/photo.png': 'data:image/png;base64,AAAA' })).toEqual([]);
    expect(missingAssets(need, { 'images/photo.png': 'data:image/png;base64,BBBB' })).toEqual(['images/photo.png']);
    expect(missingAssets(need, {})).toEqual(['images/photo.png']);
  });
});

describe('手で直したスマホの CSS を残す（不具合 4）', () => {
  const W = 1000;
  const items = (bY = 300): SpItem[] => [
    { cls: 'pe-aaaaa', kind: 'text', box: { x: 50, y: 40, w: 400, h: 60 }, z: 1 },
    { cls: 'pe-bbbbb', kind: 'text', box: { x: 50, y: bY, w: 400, h: 60 }, z: 2 },
    { cls: 'pe-ccccc', kind: 'image', box: { x: 500, y: 600, w: 300, h: 200 }, z: 3 },
  ];
  const gen = (it: SpItem[]) => spRules('pe-area1', W, spClusters(it));
  const base = () => {
    let css = '';
    for (const r of gen(items())) css = upsertRule(css, r.selector, SP_MEDIA, r.entries);
    return css;
  };
  const sel = (c: string) => childSel(c, 'sp', 'pe-area1');

  it('別の要素を動かしても、手で直した margin・width・padding・grid-row・!important は残り、ほかの行は計算し直す', () => {
    let css = base();
    css = upsertRule(css, sel('pe-aaaaa'), SP_MEDIA, [['margin', '27px'], ['width', '80%'], ['padding', '4px']]);
    css = css.replace(/(\.pe-free\.pe-area1 > \.pe-ccccc \{[^}]*grid-row: )3;/, '$1 9;');
    css = upsertRule(css, sel('pe-bbbbb'), SP_MEDIA, [['justify-self', 'center !important']]);
    // pe-bbbbb を画像の下へ動かす（行の順番が変わる）
    const next = writeSpDiff(css, gen(items()), gen(items(900)));
    expect(val(next, sel('pe-aaaaa'), 'margin', SP_MEDIA)).toBe('27px');
    expect(val(next, sel('pe-aaaaa'), 'width', SP_MEDIA)).toBe('80%');
    expect(val(next, sel('pe-aaaaa'), 'padding', SP_MEDIA)).toBe('4px');
    expect(val(next, sel('pe-ccccc'), 'grid-row', SP_MEDIA)).toBe('9'); // 手で直した行
    expect(val(next, sel('pe-bbbbb'), 'justify-self', SP_MEDIA)).toBe('center !important');
    expect(val(next, sel('pe-bbbbb'), 'grid-row', SP_MEDIA)).toBe('3'); // PageEdit が書いた行は計算し直す
  });

  it('何も変わらなければ、CSS を 1 文字も変えない（同じ時点の寸法で計算するので、境界の近くでもぶれない）', () => {
    const css = base();
    // 重なりの判定（50%）の境目の近く
    const edge: SpItem[] = [
      { cls: 'pe-iiiii', kind: 'image', box: { x: 0, y: 0, w: 600, h: 400 }, z: 1 },
      { cls: 'pe-ttttt', kind: 'text', box: { x: 100, y: 349.99, w: 300, h: 100.02 }, z: 2 },
    ];
    let c2 = '';
    for (const r of spRules('pe-area1', W, spClusters(edge))) c2 = upsertRule(c2, r.selector, SP_MEDIA, r.entries);
    expect(writeSpDiff(c2, spRules('pe-area1', W, spClusters(edge)), spRules('pe-area1', W, spClusters(edge)))).toBe(c2);
    expect(writeSpDiff(css, gen(items()), gen(items()))).toBe(css);
  });

  it('前に書いた時と寸法が少し違って値が合わないときは、手書きとして残す（壊さない）', () => {
    const css = base();
    const shifted = items().map((i) => (i.kind === 'image' ? { ...i, box: { ...i.box, w: i.box.w + 0.4 } } : i));
    const next = writeSpDiff(css, gen(shifted), gen(shifted.map((i) => (i.cls === 'pe-bbbbb' ? { ...i, box: { ...i.box, y: 900 } } : i))));
    expect(val(next, sel('pe-ccccc'), 'width', SP_MEDIA)).toBe(val(css, sel('pe-ccccc'), 'width', SP_MEDIA));
  });

  it('新しい要素には、スマホの並びを書く（自動の並びは動き続ける）', () => {
    const css = base();
    const more = [...items(), { cls: 'pe-ddddd', kind: 'text' as const, box: { x: 50, y: 1000, w: 300, h: 40 }, z: 4 }];
    const next = writeSpDiff(css, gen(items()), gen(more));
    expect(val(next, sel('pe-ddddd'), 'grid-row', SP_MEDIA)).toBe('4');
  });

  it('置いたあとに文字を打って大きさが変わっても、PageEdit が書いたままの行は次の操作で直す（手で直した行は残す）', () => {
    const wrote = new Map<string, string>();
    // 画像の上に文字を置いた直後（幅 0 で、重なりにならない）
    const placed: SpItem[] = [
      { cls: 'pe-iiiii', kind: 'image', box: { x: 0, y: 0, w: 600, h: 400 }, z: 1 },
      { cls: 'pe-ttttt', kind: 'text', box: { x: 40, y: 40, w: 0, h: 40 }, z: 2 },
      { cls: 'pe-hhhhh', kind: 'text', box: { x: 0, y: 600, w: 300, h: 40 }, z: 3 },
    ];
    let css = writeSpDiff('', [], spRules('pe-area1', W, spClusters(placed)), wrote);
    expect(val(css, sel('pe-ttttt'), 'grid-row', SP_MEDIA)).toBe('2');
    // 文字を打ったあと（幅が付いて、画像に重なる）。CSS は書いていない。続けて見出しを動かす
    const typed = placed.map((i) => (i.cls === 'pe-ttttt' ? { ...i, box: { ...i.box, w: 200 } } : i));
    const moved = typed.map((i) => (i.cls === 'pe-hhhhh' ? { ...i, box: { ...i.box, y: 700 } } : i));
    const hand = css.replace(/(\.pe-free\.pe-area1 > \.pe-hhhhh \{[^}]*grid-row: )\d+;/, '$1 7;');
    // 記録がなければ、前の計算と合わないので残ってしまう（重ならない）
    expect(val(writeSpDiff(css, spRules('pe-area1', W, spClusters(typed)), spRules('pe-area1', W, spClusters(moved))), sel('pe-ttttt'), 'grid-row', SP_MEDIA)).toBe('2');
    // 記録があれば、PageEdit が書いたままの値なので直す（画像と同じ行に重ねる）
    const w2 = new Map(wrote);
    css = writeSpDiff(css, spRules('pe-area1', W, spClusters(typed)), spRules('pe-area1', W, spClusters(moved)), wrote);
    expect(val(css, sel('pe-ttttt'), 'grid-row', SP_MEDIA)).toBe(val(css, sel('pe-iiiii'), 'grid-row', SP_MEDIA));
    // 手で直した行は、記録があっても残す
    const h2 = writeSpDiff(hand, spRules('pe-area1', W, spClusters(typed)), spRules('pe-area1', W, spClusters(moved)), w2);
    expect(val(h2, sel('pe-hhhhh'), 'grid-row', SP_MEDIA)).toBe('7');
  });

  it('独立させた要素（新しい名前）でも、前の値と比べられる', () => {
    const r = renameSpRules(gen(items()), new Map([['pe-aaaaa', 'pe-zzzzz']]));
    expect(r.some((x) => x.selector.includes('pe-zzzzz'))).toBe(true);
    expect(r.some((x) => x.selector.includes('pe-aaaaa'))).toBe(false);
  });
});
