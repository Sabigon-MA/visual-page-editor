// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { appendRule, insertDecl, lineOf, parseCss, removeDecl, selectorForState, setDeclValue, specificity, toggleDecl } from './css';
import { insertNode, moveNode, nodeAt, parseHtml, removeNode, renameTag, setAttr, setInner } from './html';
import { renderPage } from './render';
import { LAYOUT_FILE } from './freeGrid';
import { blankProject, coffeeProject } from './samples';
import { classUsage, ownClass, setStyle, setStyles, sharedTarget, type StyleContext } from './styleEdit';
import { traceElement, winner, type SheetSource } from './trace';
import { relativePath, resolvePath } from './types';

const CSS = `/* c */
:root {
  --ink: #203f3b;
}

.title {
  font-size: 56px;
  color: #203f3b; /* note */
}

.a, .b:hover { color: red !important }

@media (max-width: 767px) {
  .title {
    font-size: 36px;
  }
}
`;

describe('css', () => {
  it('ルール・宣言と位置を読む', () => {
    const s = parseCss(CSS);
    expect(s.error).toBeNull();
    expect(s.rules.map((r) => r.selector)).toEqual([':root', '.title', '.a, .b:hover', '.title']);
    const title = s.rules[1];
    expect(title.decls.map((d) => [d.prop, d.value])).toEqual([['font-size', '56px'], ['color', '#203f3b']]);
    expect(lineOf(CSS, title.selStart)).toBe(6);
    expect(s.rules[2].decls[0]).toMatchObject({ prop: 'color', value: 'red', important: true, terminated: false });
    expect(s.rules[3].media).toBe('(max-width: 767px)');
    expect(s.media).toHaveLength(1);
  });

  it('閉じていない { を知らせる', () => {
    expect(parseCss('.a { color: red;').error?.message).toContain('}');
    expect(parseCss('.a { color: red; } }').error).not.toBeNull();
  });

  it('値だけを書き換え、書式とコメントを残す', () => {
    const s = parseCss(CSS);
    const d = s.rules[1].decls[1];
    const out = setDeclValue(CSS, d, '#000');
    expect(out).toContain('color: #000; /* note */');
  });

  it('宣言を足す・消す・一時的に無効にする', () => {
    const s = parseCss(CSS);
    let out = insertDecl(CSS, s.rules[1], 'margin', '0');
    expect(out).toContain('  color: #203f3b; /* note */\n  margin: 0;\n}');
    expect(parseCss(out).rules[1].decls.map((d) => d.prop)).toEqual(['font-size', 'color', 'margin']);
    out = removeDecl(out, parseCss(out).rules[1].decls[0]);
    expect(parseCss(out).rules[1].decls.map((d) => d.prop)).toEqual(['color', 'margin']);
    out = toggleDecl(out, parseCss(out).rules[1].decls[0]);
    const off = parseCss(out).rules[1].decls[0];
    expect(off).toMatchObject({ prop: 'color', disabled: true });
    out = toggleDecl(out, off);
    expect(parseCss(out).rules[1].decls[0]).toMatchObject({ prop: 'color', disabled: false, value: '#203f3b' });
  });

  it('; で終わっていないルールにも足せる', () => {
    const src = '.a { color: red }';
    const out = insertDecl(src, parseCss(src).rules[0], 'margin', '0');
    expect(out).toBe('.a { color: red; margin: 0; }');
    const empty = '.b {}';
    expect(insertDecl(empty, parseCss(empty).rules[0], 'gap', '8px')).toBe('.b {\n  gap: 8px;\n}');
  });

  it('同じ条件の @media の中にルールを足す', () => {
    const out = appendRule(CSS, '.lead', [['font-size', '15px']], '(max-width: 767px)').css;
    const s = parseCss(out);
    expect(s.media).toHaveLength(1);
    expect(s.rules.find((r) => r.selector === '.lead')?.media).toBe('(max-width: 767px)');
    const out2 = appendRule(CSS, '.lead', [['font-size', '15px']], '(max-width: 1023px)').css;
    expect(parseCss(out2).media).toHaveLength(2);
  });

  it('詳細度と状態', () => {
    expect(specificity('#a .b h1')).toEqual([1, 1, 1]);
    expect(specificity('.a:hover::before')).toEqual([0, 2, 1]);
    expect(specificity(':is(#x, .y) p')).toEqual([1, 0, 1]);
    expect(specificity(':where(#x) p')).toEqual([0, 0, 1]);
    expect(selectorForState('.b:hover', 'default')).toBeNull();
    expect(selectorForState('.b:hover', 'hover')).toEqual({ base: '.b', stateful: true });
    expect(selectorForState('.b', 'hover')).toEqual({ base: '.b', stateful: false });
  });
});

const HTML = `<!DOCTYPE html>
<html>
<head>
  <title>トップ</title>
  <link rel="stylesheet" href="css/style.css">
</head>
<body>
  <section class="hero">
    <h1 class="title">見出し</h1>
    <p class="lead">文章</p>
  </section>
  <img src="images/a.png" alt="">
</body>
</html>
`;

describe('html', () => {
  it('要素と位置・道筋を読む', () => {
    const d = parseHtml(HTML);
    expect(d.body?.children.map((c) => c.tag)).toEqual(['section', 'img']);
    const h1 = d.byPath.get('b.0.0')!;
    expect(h1.tag).toBe('h1');
    expect(HTML.slice(h1.start, h1.end)).toBe('<h1 class="title">見出し</h1>');
    expect(d.stylesheets[0].href).toBe('css/style.css');
    expect(d.title?.text).toBe('トップ');
    expect(nodeAt(d, HTML.indexOf('見出し'))?.path).toBe('b.0.0');
  });

  it('属性・中身・タグ名を書き換える', () => {
    const d = parseHtml(HTML);
    const h1 = d.byPath.get('b.0.0')!;
    expect(setAttr(HTML, h1, 'class', 'title big')).toContain('<h1 class="title big">');
    expect(setAttr(HTML, h1, 'id', 'top')).toContain('<h1 class="title" id="top">');
    expect(setAttr(HTML, h1, 'class', null)).toContain('<h1>見出し</h1>');
    expect(setInner(HTML, h1, 'こんにちは')).toContain('<h1 class="title">こんにちは</h1>');
    expect(renameTag(HTML, h1, 'h2')).toContain('<h2 class="title">見出し</h2>');
    const img = d.byPath.get('b.1')!;
    expect(setAttr(HTML, img, 'alt', '"写真"')).toContain('alt="&quot;写真&quot;"');
  });

  it('字下げを合わせて要素を足す', () => {
    const d = parseHtml(HTML);
    const r = insertNode(HTML, d.byPath.get('b.0')!, 1, '<p>新しい</p>')!;
    expect(r.html).toContain('    <h1 class="title">見出し</h1>\n    <p>新しい</p>\n    <p class="lead">文章</p>');
    expect(r.html.slice(r.offset, r.offset + 3)).toBe('<p>');
    const end = insertNode(HTML, d.body!, 2, '<div>\n  <p>x</p>\n</div>')!;
    expect(end.html).toContain('  <img src="images/a.png" alt="">\n  <div>\n    <p>x</p>\n  </div>\n</body>');
  });

  it('要素を消す（行ごと）・動かす', () => {
    const d = parseHtml(HTML);
    const out = removeNode(HTML, d.byPath.get('b.0.1')!);
    expect(out).toContain('<h1 class="title">見出し</h1>\n  </section>');
    // 見出しを文章の後ろへ
    const mv = moveNode(HTML, d.byPath.get('b.0.0')!, d.byPath.get('b.0')!, 2)!;
    expect(mv.html).toContain('    <p class="lead">文章</p>\n    <h1 class="title">見出し</h1>\n  </section>');
    expect(mv.html.slice(mv.offset, mv.offset + 3)).toBe('<h1');
    // 画像を section の先頭へ
    const mv2 = moveNode(HTML, d.byPath.get('b.1')!, d.byPath.get('b.0')!, 0)!;
    expect(mv2.html).toContain('<section class="hero">\n    <img src="images/a.png" alt="">\n    <h1');
    expect(mv2.html.slice(mv2.offset, mv2.offset + 4)).toBe('<img');
    expect(moveNode(HTML, d.byPath.get('b.0')!, d.byPath.get('b.0.0')!, 0)).toBeNull();
  });
});

describe('render', () => {
  it('data-pe を付け、CSS を中に入れ、画像を素材の URL にする', () => {
    const r = renderPage({ 'index.html': HTML, 'css/style.css': '.a{background:url(../images/a.png)}' }, 'index.html', { mode: 'edit', assetUrl: (p) => (p === 'images/a.png' ? 'blob:a' : null) });
    expect(r.sheets).toEqual(['css/style.css']);
    expect(r.html).toContain('<style data-pe-file="css/style.css">.a{background:url("blob:a")}</style>');
    expect(r.html).toContain('<h1 data-pe="b.0.0" class="title">');
    expect(r.html).toContain('<img data-pe="b.1" src="blob:a" alt="">');
  });
});

describe('paths', () => {
  it('相対パス', () => {
    expect(resolvePath('css/style.css', '../images/a.png')).toBe('images/a.png');
    expect(resolvePath('index.html', 'https://x')).toBeNull();
    expect(relativePath('css/style.css', 'images/a.png')).toBe('../images/a.png');
    expect(relativePath('index.html', 'css/style.css')).toBe('css/style.css');
  });
});

// 実際の DOM（jsdom）でスタイルを追う
function mount(files: Record<string, string>, page: string) {
  const r = renderPage(files, page, { mode: 'edit', assetUrl: () => null });
  document.open();
  document.write(r.html);
  document.close();
  const sheets: SheetSource[] = r.sheets.map((f) => ({ file: f, sheet: parseCss(files[f]) }));
  return { sheets, r };
}

describe('Style Trace', () => {
  it('効いている値と定義元・上書きを示す', () => {
    const p = coffeeProject();
    const { sheets } = mount(p.files, 'index.html');
    const h1 = document.querySelector('h1')!;
    const t = traceElement(h1, sheets, 'default', null);
    const fs = t.props.get('font-size')!;
    expect(fs[0]).toMatchObject({ status: 'applied', file: 'css/style.css', selector: '.title', value: '56px' });
    expect(fs.find((d) => d.selector === 'h1')).toMatchObject({ status: 'overridden', file: 'css/base.css', value: '48px' });
    expect(fs.find((d) => d.media)).toMatchObject({ status: 'inactive', value: '36px' }); // スマホ幅の条件（jsdom では合わない）
    expect(winner(t, 'font-family')).toMatchObject({ status: 'inherited', selector: 'body' });
  });

  it('「この要素だけ」は個別のクラスを付け、共通の定義を残す', () => {
    const p = coffeeProject();
    const { sheets } = mount(p.files, 'index.html');
    const doc = parseHtml(p.files['index.html']);
    const btns = [...document.querySelectorAll('.btn')];
    const node = doc.byPath.get(btns[1].getAttribute('data-pe')!)!;
    const ctx: StyleContext = { files: p.files, page: 'index.html', node, trace: traceElement(btns[1], sheets, 'default', null), sheets: ['css/base.css', 'css/style.css'], state: 'default', media: null };
    const single = setStyle(ctx, 'padding', '8px 16px', 'single');
    expect(single.files['index.html']).toContain('<a class="btn btn-2" href="#shop">');
    // 共通のルール（.btn）と同じファイルの後ろに書く
    expect(single.files['css/base.css']).toContain('.btn.btn-2 {\n  padding: 8px 16px;\n}');
    expect(single.files['css/base.css']).toContain('.btn {\n  display: inline-block;\n  padding: 12px 22px;');
    expect(classUsage({ ...p.files, ...single.files }).get('btn-2')).toBe(1);

    // 個別のクラスを付けたあとも、「共通」は .btn を指す
    const after = { ...p.files, ...single.files };
    mount(after, 'index.html');
    const doc2 = parseHtml(after['index.html']);
    const el2 = [...document.querySelectorAll('.btn')][1];
    const node2 = doc2.byPath.get(el2.getAttribute('data-pe')!)!;
    const sheets2 = ['css/base.css', 'css/style.css'].map((f) => ({ file: f, sheet: parseCss(after[f]) }));
    const ctx2: StyleContext = { ...ctx, files: after, node: node2, trace: traceElement(el2, sheets2, 'default', null) };
    expect(sharedTarget(ctx2, 'padding').selector).toBe('.btn');

    const shared = setStyle(ctx, 'padding', '8px 16px', 'shared');
    expect(shared.files['css/base.css']).toContain('.btn {\n  display: inline-block;\n  padding: 8px 16px;');
  });

  it('いくつかの値をまとめて書く（後ろのルールの位置がずれても正しい場所に書く）', () => {
    const p = coffeeProject();
    const { sheets } = mount(p.files, 'index.html');
    const doc = parseHtml(p.files['index.html']);
    const btns = [...document.querySelectorAll('.btn')];
    const node = doc.byPath.get(btns[1].getAttribute('data-pe')!)!;
    const ctx: StyleContext = { files: p.files, page: 'index.html', node, trace: traceElement(btns[1], sheets, 'default', null), sheets: ['css/base.css', 'css/style.css'], state: 'default', media: null };
    // 共通：.btn に3つ
    const shared = setStyles(ctx, [['padding', '4px'], ['border-radius', '0'], ['opacity', '0.5']], 'shared');
    const rule = parseCss(shared.files['css/base.css']).rules.find((r) => r.selector === '.btn')!;
    expect(rule.decls.map((d) => `${d.prop}: ${d.value}`)).toEqual(expect.arrayContaining(['padding: 4px', 'border-radius: 0', 'opacity: 0.5']));
    expect(parseCss(shared.files['css/base.css']).error).toBeNull();
    // この要素だけ：クラスは1つだけ付け、ルールも1つにまとめる
    const single = setStyles(ctx, [['padding', '4px'], ['opacity', '0.5']], 'single');
    expect(single.files['index.html']).toContain('class="btn btn-2"');
    expect(single.files['css/base.css'].match(/\.btn\.btn-2 \{/g)).toHaveLength(1);
    expect(single.files['css/base.css']).toContain('.btn.btn-2 {\n  padding: 4px;\n  opacity: 0.5;\n}');
  });

  it('自由配置の要素の見た目は、配置専用の CSS（pageedit-layout.css）ではなく style.css に書く', () => {
    const p = blankProject();
    const { sheets, r } = mount(p.files, 'index.html');
    const doc = parseHtml(p.files['index.html']);
    const h1 = document.querySelector('.pe-free h1')!;
    const node = doc.byPath.get(h1.getAttribute('data-pe')!)!;
    const ctx: StyleContext = { files: p.files, page: 'index.html', node, trace: traceElement(h1, sheets, 'default', null), sheets: r.sheets, state: 'default', media: null };
    for (const scope of ['single', 'shared'] as const) {
      const out = setStyle(ctx, 'font-weight', '700', scope);
      expect(Object.keys(out.files)).not.toContain(LAYOUT_FILE);
      expect(out.files['css/style.css']).toMatch(/\.pe-[a-z0-9]+ \{\n {2}font-weight: 700;\n\}/);
    }
    // 画像の切り抜き（いくつかの値をまとめて書く）も同じ
    const many = setStyles(ctx, [['aspect-ratio', '1 / 1'], ['object-fit', 'cover']], 'single');
    expect(Object.keys(many.files)).not.toContain(LAYOUT_FILE);
    // 自由配置の画像は、PageEdit が付けた名前（pe-xxxxx）に書き、クラスを足さない（足すと動かせなくなる）
    const img = parseHtml('<img class="pe-ab12c" src="a.png">').all.find((n) => n.tag === 'img')!;
    expect(ownClass(img, new Map([['pe-ab12c', 1]]))).toBe('pe-ab12c');
    const photo = parseHtml('<img class="photo" src="a.png">').all.find((n) => n.tag === 'img')!;
    expect(ownClass(photo, new Map([['photo', 1]]))).toBeNull();
  });

  it('状態（マウスを乗せたとき）とスマホ幅のルールを書く', () => {
    const p = coffeeProject();
    const { sheets } = mount(p.files, 'index.html');
    const doc = parseHtml(p.files['index.html']);
    const h1 = document.querySelector('h1')!;
    const node = doc.byPath.get(h1.getAttribute('data-pe')!)!;
    const base = { files: p.files, page: 'index.html', node, sheets: ['css/base.css', 'css/style.css'] };
    const hover = setStyle({ ...base, trace: traceElement(h1, sheets, 'hover', null), state: 'hover', media: null }, 'color', '#000', 'shared');
    expect(hover.files['css/style.css']).toContain('.title:hover {\n  color: #000;\n}');
    const sp = setStyle({ ...base, trace: traceElement(h1, sheets, 'default', null), state: 'default', media: '(max-width: 767px)' }, 'font-size', '30px', 'shared');
    // jsdom では @media が合わないので、同じ条件のブロックに新しく書く
    expect(parseCss(sp.files['css/base.css'] ?? sp.files['css/style.css']).rules.some((r) => r.media === '(max-width: 767px)' && r.decls.some((d) => d.value === '30px'))).toBe(true);
  });
});

describe('render inert', () => {
  const src = '<!doctype html><html><body onload="go()"><a href="b.html" onclick="track()" class="x">b</a></body></html>';
  it('drops on* attributes only in the display copy when inert', () => {
    const files = { 'index.html': src };
    const r = renderPage(files, 'index.html', { mode: 'thumb', inert: true, assetUrl: () => null });
    expect(r.html).not.toMatch(/onclick|onload/);
    expect(r.html).toContain('href="b.html"');
    expect(r.html).toContain('class="x"');
    expect(files['index.html']).toBe(src);
  });
  it('keeps on* attributes without inert and in preview', () => {
    expect(renderPage({ 'index.html': src }, 'index.html', { mode: 'edit', assetUrl: () => null }).html).toContain('onclick="track()"');
    expect(renderPage({ 'index.html': src }, 'index.html', { mode: 'preview', inert: true, assetUrl: () => null }).html).toContain('onclick="track()"');
  });
});
