// @vitest-environment node
// 比較の違いの調べ（段階 6-6）：番号とコードのまとまりの対応、要素への結びつけ、結びつけられないときはコードだけ
import { describe, expect, it } from 'vitest';
import { parseHtml } from '../doc/html';
import { codeFor, compareSides, diffFile, lineDiff, propKind, selectorForMatch, splitLines, toHunks, type CompareResult, type Side3 } from './compare';

const page = (body: string, head = '<title>店</title>\n  <link rel="stylesheet" href="css/style.css">') => `<!doctype html>\n<html>\n<head>\n  ${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;
const BODY = ['  <header class="top">', '    <h1>海のそばで、休む。</h1>', '    <p>波の音で目覚める宿。</p>', '  </header>', '  <section class="rooms">', '    <h2>お部屋</h2>', '  </section>'].join('\n');
const CSS = [':root {', '  --bg: #f3f7f7;', '  --font: "Noto Sans JP", sans-serif;', '}', '.btn {', '  border-radius: 4px;', '  color: #fff;', '}', 'h1 {', '  font-size: 44px;', '}'].join('\n');
const side = (body: string, css = CSS, extra: Record<string, string> = {}, assets: Record<string, string> = {}): Side3 => ({ files: { 'index.html': page(body), 'css/style.css': css, ...extra }, assets });

// 変わった所の番号と、コードのまとまりの番号が、どちらから見ても同じ対応になっていること
function consistent(r: CompareResult) {
  for (const c of r.changes) {
    if (!c.file || !c.hunks.length) continue;
    const fd = r.files.find((d) => d.file === c.file)!;
    for (const h of c.hunks) expect(fd.hunks[h].changes).toContain(c.n);
    const loc = codeFor(r, c.n, null)!;
    expect(r.files.find((d) => d.file === loc.file)!.hunks[loc.hunk].changes).toContain(c.n);
  }
  for (const fd of r.files) for (const h of fd.hunks) for (const n of h.changes) expect(r.changes.find((c) => c.n === n)!.hunks).toContain(h.i);
}

describe('行の比較', () => {
  it('変わった行をまとまりにし、削除を先・追加を後に並べる', () => {
    const { ops } = lineDiff(['a', 'b', 'c', 'd'], ['a', 'B', 'c', 'd', 'e']);
    const hunks = toHunks(ops);
    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ a0: 1, a1: 2, b0: 1, b1: 2, add: 1, del: 1 });
    expect(hunks[1]).toMatchObject({ a0: 4, a1: 4, b0: 4, b1: 5, add: 1, del: 0 });
    expect(ops.filter((o) => o.h === 0).map((o) => o.o)).toEqual(['-', '+']);
  });
  it('同じファイルは same、片方だけのファイルは added・removed', () => {
    expect(diffFile('a.css', 'x', 'x').status).toBe('same');
    expect(diffFile('a.css', undefined, 'x\ny').status).toBe('added');
    expect(diffFile('a.css', 'x', undefined).hunks[0]).toMatchObject({ del: 1, add: 0 });
    expect(splitLines('a\r\nb')).toEqual(['a', 'b']);
  });
});

describe('ページの HTML の違い', () => {
  it('見出しの文字の違いは、その見出しに結びつく（両方の path が表示の data-pe と同じ）', () => {
    const A = side(BODY);
    const B = side(BODY.replace('海のそばで、休む。', '灯りと、静けさと。'));
    const r = compareSides(A, B, 'index.html');
    expect(r.changes).toHaveLength(1);
    const c = r.changes[0];
    expect(c).toMatchObject({ n: 1, kind: 'text', label: '見出し', mapped: true, file: 'index.html' });
    expect(c.desc).toBe('「海のそばで、休む。」→「灯りと、静けさと。」');
    const pathA = c.a!.kind === 'paths' ? c.a!.paths[0] : '';
    expect(parseHtml(A.files['index.html']).byPath.get(pathA)!.tag).toBe('h1');
    consistent(r);
  });
  it('足した部分は B に、A には点線の位置（次の兄弟の前）を出す', () => {
    const B = side(BODY.replace('  <section class="rooms">', '  <aside class="news">\n    <p>お知らせ</p>\n  </aside>\n  <section class="rooms">'));
    const r = compareSides(side(BODY), B, 'index.html');
    const c = r.changes[0];
    expect(c).toMatchObject({ kind: 'added', onlyIn: 'b', mapped: true });
    const pa = c.a!.kind === 'ghost' ? c.a!.path : null;
    expect(parseHtml(page(BODY)).byPath.get(pa!)!.attrs.class).toBe('rooms');
    expect(c.a).toMatchObject({ where: 'before' });
    consistent(r);
  });
  it('消した部分は A にあり、B は点線', () => {
    const r = compareSides(side(BODY), side(BODY.replace('    <p>波の音で目覚める宿。</p>\n', '')), 'index.html');
    expect(r.changes[0]).toMatchObject({ kind: 'removed', onlyIn: 'a', label: '段落' });
    expect(r.changes[0].b?.kind).toBe('ghost');
  });
  it('いくつもの部分にまたがる違いは、デザインに結びつけず、コードだけで示す', () => {
    const r = compareSides(side(BODY), side(BODY.replace('</h1>\n    <p>', '</h1>\n  </header>\n  <div>\n    <p>')), 'index.html');
    const c = r.changes.find((x) => x.file === 'index.html')!;
    expect(c.mapped).toBe(false);
    expect(c.a).toBeNull();
    consistent(r);
  });
  it('題名の違いは head（デザインには結びつけない）', () => {
    const A: Side3 = { files: { 'index.html': page(BODY) }, assets: {} };
    const B: Side3 = { files: { 'index.html': page(BODY, '<title>宿</title>\n  <link rel="stylesheet" href="css/style.css">') }, assets: {} };
    const r = compareSides(A, B, 'index.html');
    expect(r.changes[0]).toMatchObject({ kind: 'head', label: 'ページの題名', mapped: false, desc: '「店」→「宿」' });
  });
  it('片方にしかないページ', () => {
    const r = compareSides(side(BODY), side(BODY, CSS, { 'rooms.html': page('<p>部屋</p>') }), 'rooms.html');
    expect(r.pageIn).toEqual({ a: false, b: true });
    expect(r.changes[0]).toMatchObject({ kind: 'page', onlyIn: 'b', desc: 'このページは A の案にはありません' });
  });
});

describe('CSS の違い', () => {
  it(':root の色と書体は「配色・書体・大きさ」にまとめ、ほかのルールはセレクターごと', () => {
    const css = CSS.replace('#f3f7f7', '#f5f1ea').replace('"Noto Sans JP", sans-serif', '"Noto Serif JP", serif').replace('border-radius: 4px', 'border-radius: 0');
    const r = compareSides(side(BODY), side(BODY, css), 'index.html');
    const theme = r.changes.find((c) => c.kind === 'theme')!;
    expect(theme.n).toBe(1);
    expect(theme.props!.map((p) => [p.prop, p.kind, p.before, p.after])).toEqual([
      ['--bg', 'color', '#f3f7f7', '#f5f1ea'],
      ['--font', 'font', '"Noto Sans JP", sans-serif', '"Noto Serif JP", serif'],
    ]);
    const btn = r.changes.find((c) => c.kind === 'style')!;
    expect(btn.props).toEqual([{ prop: 'border-radius', label: '角丸', kind: 'size', before: '4px', after: '0' }]);
    expect(btn.b).toEqual({ kind: 'selector', selector: '.btn', media: null });
    consistent(r);
  });
  it('ページが読み込まない CSS の違いは「ほかのファイル」に入れる', () => {
    const r = compareSides(side(BODY, CSS, { 'css/other.css': 'a{color:red}' }), side(BODY, CSS, { 'css/other.css': 'a{color:blue}' }), 'index.html');
    expect(r.changes).toHaveLength(0);
    expect(r.others).toEqual([{ file: 'css/other.css', hunks: 1 }]);
  });
  it('色・書体・大きさの見分け', () => {
    expect(propKind('color', '#fff', 'rgb(0, 0, 0)')).toBe('color');
    expect(propKind('font-size', '44px', '38px')).toBe('size');
    expect(propKind('padding', '8px 12px', '10px')).toBe('size');
    expect(propKind('display', 'flex', 'grid')).toBe('other');
    expect(selectorForMatch('.btn:hover, a::after')).toBe('.btn, a');
    expect(selectorForMatch(':root')).toBeNull();
  });
});

describe('画像', () => {
  it('同じ名前で中身が違う画像は、使っている要素に結びつく（コードは同じ）', () => {
    const body = BODY.replace('<h2>お部屋</h2>', '<img src="images/hero.jpg" alt="">');
    const r = compareSides(side(body, CSS, {}, { 'images/hero.jpg': 'sha256-a', 'images/old.png': 'sha256-o' }), side(body, CSS, {}, { 'images/hero.jpg': 'sha256-b', 'images/new.png': 'sha256-n' }), 'index.html');
    expect(r.changes[0]).toMatchObject({ kind: 'image', file: null, mapped: true });
    expect(r.assets).toEqual([
      { name: 'images/hero.jpg', status: 'changed' },
      { name: 'images/new.png', status: 'added' },
      { name: 'images/old.png', status: 'removed' },
    ]);
  });
});

describe('番号とコードの対応', () => {
  it('いくつもの違いがあっても、番号とまとまりが食い違わない。デザイン → コードは、いまのファイル → ページ → 変更のあるファイルの順', () => {
    const css = CSS.replace('44px', '38px').replace('color: #fff', 'color: #222');
    const B = side(BODY.replace('海のそばで、休む。', '灯り').replace('<h2>お部屋</h2>', '<h2>客室</h2>').replace('  <section class="rooms">', '  <p class="new">新しい</p>\n  <section class="rooms">'), css);
    const r = compareSides(side(BODY), B, 'index.html');
    expect(r.changes.map((c) => c.kind)).toEqual(['text', 'added', 'text', 'style', 'style']);
    consistent(r);
    const style = r.changes.find((c) => c.kind === 'style')!;
    expect(codeFor(r, style.n, 'index.html')!.file).toBe('css/style.css');
    expect(codeFor(r, 1, 'css/style.css')!.file).toBe('index.html');
  });
});

describe('自動で付けた名前のルールの呼び名（UX-03）', () => {
  it('.pe-xxxx だけのルールは、クラス名ではなく、当たるものの呼び名で示す', () => {
    const body = '  <h1 class="pe-ab12c">喫茶ひだまり</h1>\n  <a class="pe-zz9" href="#">お問い合わせ</a>';
    const css = (h1: string, hover: string) => `.pe-ab12c {\n  color: ${h1};\n}\n.pe-zz9:hover {\n  background: ${hover};\n}\n.btn {\n  color: #fff;\n}`;
    const r = compareSides(side(body, css('#111', '#222')), side(body, css('#e39b2d', '#333')), 'index.html');
    const labels = r.changes.map((c) => c.label);
    expect(labels).toContain('見出し「喫茶ひだまり」の見た目');
    expect(labels.some((l) => l.includes('「お問い合わせ」（マウスを乗せたとき）の見た目'))).toBe(true);
    expect(labels.some((l) => l.includes('pe-'))).toBe(false);
  });
  it('ほかのルールは、これまでどおりセレクターで示す', () => {
    const r = compareSides(side(BODY), side(BODY, CSS.replace('border-radius: 4px', 'border-radius: 8px')), 'index.html');
    expect(r.changes.map((c) => c.label)).toContain('「.btn」の見た目');
  });
});
