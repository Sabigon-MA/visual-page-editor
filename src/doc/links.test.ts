import { describe, expect, it } from 'vitest';
import { parseHtml } from './html';
import { anchorsOf, classify, hrefTo, locate, nextHref, readFlow, targetOf, writeHref } from './links';

const page = (body: string) => `<!DOCTYPE html>\n<html>\n<head><title>t</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const files = {
  'index.html': page(`<nav><a href="rooms/index.html">客室</a> <a href="about.html">宿</a></nav>
<section><h2>おすすめ</h2>
  <!-- 予約への入口 -->
  <a class="btn primary" id="go" data-track="hero" style="color:red" target="_blank" rel="noopener">客室を見る</a>
  <a href="rooms/sea.html?plan=summer#price"><img src="images/sea.png" alt="海側の和室"></a>
  <a href="">今のページ</a>
  <a href="#top">上へ</a>
  <a href="#nothing">どこか</a>
  <a href="https://example.com">外</a>
  <a href="mailto:a@example.com">メール</a>
  <a href="javascript:void(0)">JS</a>
  <button type="button">ただのボタン</button>
  <button onclick="location.href='about.html'">JSで移動</button>
  <a href="gone.html">古い</a>
  <a href="about.html#none">場所なし</a>
  <a href="about.html">宿</a>
</section>
<footer id="top"><a href="about.html">宿</a></footer>`),
  'about.html': page('<h1 id="intro">宿</h1><a href="index.html">戻る</a>'),
  'rooms/index.html': page('<a href="sea.html">海</a><a href="../index.html">トップ</a><a href="./">一覧</a>'),
  'rooms/sea.html': page('<div id="price">料金</div>'),
  'docs/guide.pdf': '%PDF',
};
const items = readFlow(files);
const of = (file: string, text: string, nth = 0) => items.find((l) => l.file === file && l.text === text && l.nth === nth)!;

describe('リンクを 1 つずつ読み取る', () => {
  it('状態を見分ける', () => {
    expect(of('index.html', '客室').status).toBe('ok');
    expect(of('index.html', '客室').to).toBe('rooms/index.html');
    expect(of('index.html', '客室を見る')).toMatchObject({ status: 'none', href: null, editable: true });
    expect(of('index.html', '今のページ')).toMatchObject({ kind: 'empty', status: 'check', href: '' });
    expect(of('index.html', '上へ')).toMatchObject({ kind: 'anchor', status: 'ok' });
    expect(of('index.html', 'どこか')).toMatchObject({ kind: 'anchor', status: 'broken' });
    expect(of('index.html', '外')).toMatchObject({ kind: 'external', status: 'ok' });
    expect(of('index.html', 'メール').kind).toBe('mail');
    expect(of('index.html', 'JS')).toMatchObject({ kind: 'script', status: 'check', editable: false });
    expect(of('index.html', '古い')).toMatchObject({ status: 'broken', to: 'gone.html' });
    expect(of('index.html', '場所なし')).toMatchObject({ status: 'broken', hash: 'none' });
  });
  it('画像だけのリンクは代替テキストで呼び、? と # を読み取る', () => {
    const l = of('index.html', '画像：海側の和室');
    expect(l).toMatchObject({ image: true, status: 'ok', to: 'rooms/sea.html', hash: 'price' });
  });
  it('ただのボタンは数えない。JavaScript で移動するボタンは要確認（書き換えない）', () => {
    expect(items.some((l) => l.text === 'ただのボタン')).toBe(false);
    expect(of('index.html', 'JSで移動')).toMatchObject({ status: 'check', editable: false });
  });
  it('フォルダの中の相対パスと、フォルダ（./）を解決する', () => {
    expect(of('rooms/index.html', 'トップ').to).toBe('index.html');
    expect(of('rooms/index.html', '一覧')).toMatchObject({ to: 'rooms/index.html', status: 'ok' });
  });
  it('同じ文字のリンクは何番目かで区別し、場所を添える', () => {
    const a = of('index.html', '宿', 0);
    const b = of('index.html', '宿', 1);
    const c = of('index.html', '宿', 2);
    expect([a.section, b.section, c.section]).toEqual(['ナビ', 'おすすめ', 'フッター']);
    expect(new Set([a.id, b.id, c.id]).size).toBe(3);
    expect(a.line).toBeLessThan(b.line);
  });
});

describe('href の書き換え', () => {
  const src = files['index.html'];
  const doc = parseHtml(src);
  it('つなぐと href だけを足す（class・id・style・data・target・rel・コメントはそのまま）', () => {
    const l = of('index.html', '客室を見る');
    const n = locate(src, targetOf(l))!;
    const out = writeHref(src, n, 'rooms/index.html');
    expect(out).toContain('<a href="rooms/index.html" class="btn primary" id="go" data-track="hero" style="color:red" target="_blank" rel="noopener">客室を見る</a>');
    expect(out).toContain('<!-- 予約への入口 -->');
    expect(out.replace('<a href="rooms/index.html" class', '<a class')).toBe(src);
  });
  it('画像リンクを変えても中の画像と alt は残る', () => {
    const l = of('index.html', '画像：海側の和室');
    const out = writeHref(src, locate(src, targetOf(l))!, 'about.html');
    expect(out).toContain('<a href="about.html"><img src="images/sea.png" alt="海側の和室"></a>');
  });
  it('外すときは href 属性だけを外す（中身は残す）', () => {
    const l = of('index.html', '古い');
    const out = writeHref(src, locate(src, targetOf(l))!, null);
    expect(out).toContain('<a>古い</a>');
  });
  it('href="" と href なしを区別し、引用符の種類を残す', () => {
    const s2 = page(`<a href=''>x</a>`);
    const n = parseHtml(s2).all.find((x) => x.tag === 'a')!;
    expect(writeHref(s2, n, 'a.html')).toContain(`<a href='a.html'>x</a>`);
  });
  it('同じ文字・同じ行き先のリンクは、選んだものだけを変える', () => {
    const b = of('index.html', '宿', 1);
    const out = writeHref(src, locate(src, targetOf(b))!, 'rooms/sea.html');
    expect(out.match(/<a href="about.html">宿<\/a>/g)).toHaveLength(2);
    expect(readFlow({ ...files, 'index.html': out }).find((l) => l.file === 'index.html' && l.text === '宿' && l.nth === 1)!.to).toBe('rooms/sea.html');
  });
  it('選んだあとで HTML が変わり、同じ要素だと言い切れないときは見つからない扱いにする', () => {
    const a = of('index.html', '宿', 1);
    // 前に行を足して位置がずれた：開始タグと文字が同じ <a> が 3 つあるので決められない
    const shifted = src.replace('<nav>', '<p>追加</p>\n<nav>');
    expect(locate(shifted, targetOf(a))).toBeNull();
    // 1 つしかなければ、ずれても見つけられる
    const c = of('index.html', '客室を見る');
    expect(locate(shifted, targetOf(c))?.attrs.id).toBe('go');
    // 書き換えられていたら見つからない
    expect(locate(src.replace('data-track="hero"', 'data-track="x"'), targetOf(c))).toBeNull();
    expect(doc.errors).toHaveLength(0);
  });
});

describe('相対パス', () => {
  it('リンク元のファイルの場所から書く', () => {
    expect(hrefTo('index.html', 'rooms/sea.html')).toBe('rooms/sea.html');
    expect(hrefTo('rooms/sea.html', 'index.html')).toBe('../index.html');
    expect(hrefTo('rooms/sea.html', 'rooms/index.html', 'top')).toBe('index.html#top');
    expect(hrefTo('about.html', 'about.html', 'intro')).toBe('#intro');
  });
  it('同じページを選び直したときは ? と # を残し、別のページなら付け替える', () => {
    const l = of('index.html', '画像：海側の和室');
    expect(nextHref(l, 'rooms/sea.html')).toBe('rooms/sea.html?plan=summer#price');
    expect(nextHref(l, 'about.html')).toBe('about.html');
    expect(nextHref(l, 'about.html', 'intro')).toBe('about.html#intro');
    expect(nextHref(l, 'rooms/sea.html', 'access')).toBe('rooms/sea.html?plan=summer#access');
  });
  it('# の候補は id を持つ要素', () => {
    expect(anchorsOf(files['about.html']).map((a) => a.id)).toEqual(['intro']);
  });
  it('#top は、id がなくてもリンク切れにしない（ページのいちばん上へ移る）', () => {
    const f = { 'index.html': page('<a href="#top">上へ</a>'), 'a.html': page('') };
    expect(classify('index.html', '#top', f).status).toBe('ok');
    expect(classify('index.html', 'a.html#top', f).status).toBe('ok');
    expect(classify('index.html', '#none', f).status).toBe('broken');
  });
});
