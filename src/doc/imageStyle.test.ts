// @vitest-environment jsdom
// 画像の個別編集と「元の比率」の回帰テスト（複数の画像で、ほかの画像に影響しないこと）
import { describe, expect, it } from 'vitest';
import { parseCss } from './css';
import { parseHtml } from './html';
import { renderPage } from './render';
import { autoScope, originalRatio, ownByClass, setStyles, sharedTarget, type StyleContext } from './styleEdit';
import { traceElement, type SheetSource } from './trace';

const SP = '(max-width: 767px)';

function project(body: string, css: string): Record<string, string> {
  return {
    'index.html': `<!DOCTYPE html>\n<html lang="ja">\n<head>\n<meta charset="utf-8">\n<link rel="stylesheet" href="css/style.css">\n</head>\n<body>\n${body}\n</body>\n</html>\n`,
    'css/style.css': css,
  };
}

function mount(files: Record<string, string>) {
  const r = renderPage(files, 'index.html', { mode: 'edit', assetUrl: () => null });
  document.open();
  document.write(r.html);
  document.close();
  const sheets: SheetSource[] = r.sheets.map((f) => ({ file: f, sheet: parseCss(files[f]) }));
  return { sheets, sheetFiles: r.sheets };
}

// n 番目の画像の編集用の情報（アプリと同じく、共通の定義と当てはまる数から「自動」の範囲を決める）
function imageCtx(files: Record<string, string>, n: number, media: string | null = null) {
  const { sheets, sheetFiles } = mount(files);
  const el = document.querySelectorAll('img')[n];
  const node = parseHtml(files['index.html']).byPath.get(el.getAttribute('data-pe')!)!;
  const ctx: StyleContext = { files, page: 'index.html', node, trace: traceElement(el, sheets, 'default', null), sheets: sheetFiles, state: 'default', media };
  const t = sharedTarget(ctx, null);
  const base = t.rule?.base ?? t.selector;
  const info = { selector: t.selector, base, count: base ? document.querySelectorAll(base).length : 0 };
  return { ctx, info, scope: autoScope(info, node.tag) };
}

// n 番目の画像で、今効いている値（スマホ幅は jsdom では効かないので、media を指定したときは定義の中から探す）
function valueOf(files: Record<string, string>, n: number, prop: string, media: string | null = null): string | null {
  const { sheets } = mount(files);
  const el = document.querySelectorAll('img')[n];
  const list = traceElement(el, sheets, 'default', null).props.get(prop) ?? [];
  if (media) {
    const m = list.find((d) => d.media && d.media.replace(/\s+/g, ' ') === media);
    if (m) return m.value;
  }
  return list.find((d) => d.status === 'applied')?.value ?? null;
}

const BASE_CSS = 'img {\n  max-width: 100%;\n  height: auto;\n}\n';

describe('画像は1枚でも「この要素だけ」が初期値', () => {
  it('画像が1枚だけでも、角丸・透明度・回転・切り抜きは img 全体のルールに書かない', () => {
    let files = project('<img src="images/a.png">', BASE_CSS);
    const { ctx, scope } = imageCtx(files, 0);
    expect(scope).toBe('single');
    const r = setStyles(ctx, [['border-radius', '12px'], ['opacity', '0.5'], ['rotate', '90deg'], ['aspect-ratio', '1 / 1'], ['object-fit', 'cover'], ['object-position', '20% 50%']], scope);
    files = { ...files, ...r.files };
    // img 全体のルールはそのまま
    expect(files['css/style.css'].startsWith(BASE_CSS)).toBe(true);
    expect(files['index.html']).toContain('<img src="images/a.png" class="img-2">');

    // 後から2枚目を追加しても、2枚目には効かない
    files = { ...files, 'index.html': files['index.html'].replace('class="img-2">', 'class="img-2">\n<img src="images/b.png">') };
    expect(valueOf(files, 0, 'border-radius')).toBe('12px');
    expect(valueOf(files, 0, 'aspect-ratio')).toBe('1 / 1');
    for (const p of ['border-radius', 'opacity', 'rotate', 'aspect-ratio', 'object-fit', 'object-position']) expect(valueOf(files, 1, p)).toBeNull();
  });

  it('クラスが1枚にしか使われていない画像でも「この要素だけ」（後から同じクラスの画像を足しても影響しない）', () => {
    let files = project('<img class="photo" src="images/a.png">', `${BASE_CSS}\n.photo {\n  width: 100%;\n}\n`);
    const { ctx, info, scope } = imageCtx(files, 0);
    expect(info.count).toBe(1);
    expect(scope).toBe('single');
    files = { ...files, ...setStyles(ctx, [['opacity', '0.4']], scope).files };
    expect(files['css/style.css']).toMatch(/\.photo \{\n {2}width: 100%;\n\}/);
    expect(files['index.html']).toContain('class="photo photo-2"');
    files = { ...files, 'index.html': files['index.html'].replace('</body>', '<img class="photo" src="images/b.png">\n</body>') };
    expect(valueOf(files, 0, 'opacity')).toBe('0.4');
    expect(valueOf(files, 1, 'opacity')).toBeNull();
  });

  it('2枚の画像で、1枚目だけを変えても2枚目は変わらない', () => {
    let files = project('<img class="photo" src="images/a.png">\n<img class="photo" src="images/b.png">', `${BASE_CSS}\n.photo {\n  border-radius: 4px;\n}\n`);
    const first = imageCtx(files, 0);
    expect(first.scope).toBe('single');
    files = { ...files, ...setStyles(first.ctx, [['border-radius', '24px'], ['opacity', '0.3']], first.scope).files };
    expect(valueOf(files, 0, 'border-radius')).toBe('24px');
    expect(valueOf(files, 1, 'border-radius')).toBe('4px');
    expect(valueOf(files, 1, 'opacity')).toBeNull();
    // 2枚目も個別に変えられる（1枚目は変わらない）
    const second = imageCtx(files, 1);
    files = { ...files, ...setStyles(second.ctx, [['border-radius', '0']], second.scope).files };
    expect(valueOf(files, 0, 'border-radius')).toBe('24px');
    expect(valueOf(files, 1, 'border-radius')).toBe('0');
  });

  it('画像以外：タグだけのルールは「この要素だけ」、1つだけに使われるクラスは「共通」', () => {
    const files = project('<p>本文</p>\n<h2 class="lead">見出し</h2>', 'p {\n  color: red;\n}\n.lead {\n  color: blue;\n}\n');
    mount(files);
    expect(autoScope({ selector: 'p', base: 'p', count: 1 }, 'p')).toBe('single');
    expect(autoScope({ selector: '.lead', base: '.lead', count: 1 }, 'h2')).toBe('shared');
    expect(autoScope({ selector: '.lead', base: '.lead', count: 2 }, 'h2')).toBe('single');
    expect(autoScope({ selector: '', base: '', count: 0 }, 'h2')).toBe('single');
  });
});

describe('「元の比率」は共通の定義があっても、選んだ画像だけを戻す', () => {
  const SHARED = `${BASE_CSS}\n.photo {\n  width: 100%;\n  aspect-ratio: 4 / 3;\n  object-fit: cover;\n}\n`;

  it('共通の比率（.photo）がある2枚のうち、1枚目だけ元の比率に戻す', () => {
    let files = project('<img class="photo" src="images/a.png">\n<img class="photo" src="images/b.png">', SHARED);
    const { ctx } = imageCtx(files, 0);
    const r = originalRatio(ctx, ownByClass(ctx));
    files = { ...files, ...r.files };
    // 共通の定義はそのまま
    expect(files['css/style.css']).toContain('.photo {\n  width: 100%;\n  aspect-ratio: 4 / 3;\n  object-fit: cover;\n}');
    expect(files['index.html']).toContain('<img class="photo photo-2" src="images/a.png">');
    expect(valueOf(files, 0, 'aspect-ratio')).toBe('auto');
    expect(valueOf(files, 1, 'aspect-ratio')).toBe('4 / 3');
    expect(valueOf(files, 1, 'object-fit')).toBe('cover');
  });

  it('個別の切り抜きがあるときは、それを消してから共通の比率を打ち消す（位置などの値は残さない）', () => {
    const css = `${SHARED}\n.photo.photo-2 {\n  aspect-ratio: 1 / 1;\n  object-position: 20% 50%;\n  opacity: 0.8;\n}\n`;
    let files = project('<img class="photo photo-2" src="images/a.png">\n<img class="photo" src="images/b.png">', css);
    const { ctx } = imageCtx(files, 0);
    files = { ...files, ...originalRatio(ctx, ownByClass(ctx)).files };
    expect(files['css/style.css']).toContain('.photo.photo-2 {\n  opacity: 0.8;\n  aspect-ratio: auto;\n}');
    expect(parseCss(files['css/style.css']).error).toBeNull();
    expect(valueOf(files, 0, 'aspect-ratio')).toBe('auto');
    expect(valueOf(files, 0, 'object-position')).toBeNull();
    expect(valueOf(files, 1, 'aspect-ratio')).toBe('4 / 3');
  });

  it('共通の定義がなければ、個別の切り抜きを消すだけ（auto は書かない）', () => {
    const css = `${BASE_CSS}\n.img-2 {\n  aspect-ratio: 16 / 9;\n  object-fit: cover;\n  object-position: 50% 30%;\n}\n`;
    let files = project('<img src="images/a.png" class="img-2">\n<img src="images/b.png">', css);
    const { ctx } = imageCtx(files, 0);
    files = { ...files, ...originalRatio(ctx, ownByClass(ctx)).files };
    expect(files['css/style.css']).toContain('.img-2 {\n}');
    expect(files['css/style.css']).not.toContain('auto;\n}\n.img');
    expect(valueOf(files, 0, 'aspect-ratio')).toBeNull();
    expect(files['css/style.css'].startsWith(BASE_CSS)).toBe(true);
  });

  it('共通の定義で高さが決まっているときは、高さも auto にする（縦横比がゆがまない）', () => {
    const css = `${BASE_CSS}\n.thumb {\n  width: 100%;\n  height: 200px;\n  object-fit: cover;\n}\n`;
    let files = project('<img class="thumb" src="images/a.png">\n<img class="thumb" src="images/b.png">', css);
    const { ctx } = imageCtx(files, 1);
    files = { ...files, ...originalRatio(ctx, ownByClass(ctx)).files };
    expect(valueOf(files, 1, 'height')).toBe('auto');
    expect(valueOf(files, 0, 'height')).toBe('200px');
  });

  it('スマホ幅で戻しても、PC の切り抜きと2枚目はそのまま', () => {
    const css = `${BASE_CSS}\n.img-2 {\n  aspect-ratio: 1 / 1;\n  object-fit: cover;\n}\n`;
    let files = project('<img src="images/a.png" class="img-2">\n<img src="images/b.png">', css);
    const { ctx } = imageCtx(files, 0, SP);
    files = { ...files, ...originalRatio(ctx, ownByClass(ctx)).files };
    expect(files['css/style.css']).toContain('.img-2 {\n  aspect-ratio: 1 / 1;\n  object-fit: cover;\n}');
    expect(files['css/style.css']).toMatch(/@media \(max-width: 767px\) \{\n {2}\.img-2 \{\n {4}aspect-ratio: auto;\n {2}\}\n\}/);
    expect(valueOf(files, 0, 'aspect-ratio', SP)).toBe('auto');
    expect(valueOf(files, 1, 'aspect-ratio')).toBeNull();
  });
});
