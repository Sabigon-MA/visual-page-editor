import { describe, expect, it } from 'vitest';
import { matchesComp, readComponents } from './components';

const page = (body: string, css = 'css/style.css', script = '') =>
  `<!DOCTYPE html>\n<html><head><title>t</title><link rel="stylesheet" href="${css}">${script}</head><body>\n${body}\n</body></html>`;
const header = '<header class="site"><nav><a href="index.html">トップ</a></nav></header>';
const card = (t: string) => `<article class="card room"><img src="a.png" alt="${t}"><h3 class="card-title">${t}</h3><a class="btn" href="b.html">見る</a></article>`;

function site(extra: Record<string, string> = {}) {
  const files: Record<string, string> = {
    'index.html': page(`${header}\n${card('海')}\n${card('庭')}\n<div class="news"></div>`),
    'about.html': page(`${header}\n<p class="lead">宿について</p>\n<a class="btn" href="x.html">予約</a>`),
    'rooms/sea.html': page(`${header.replace(/index\.html/, '../index.html')}\n${card('海')}`, '../css/style.css'),
    'css/style.css': '.site{color:red}\nheader nav{gap:4px}\n.card{border:1px solid}\n.card-title{font-weight:bold}\n.btn{padding:4px}\n.lead{font-size:20px}\n.unused{color:blue}\n',
    ...extra,
  };
  return { files, pages: Object.keys(files).filter((f) => f.endsWith('.html')) };
}

describe('部品候補', () => {
  it('同じタグ・クラスの要素が 2 か所以上あれば候補。使用ページ数と使用か所数を分けて数える', () => {
    const { files, pages } = site();
    const d = readComponents(files, pages);
    const c = d.byKey.get('p:article.card.room')!;
    expect(c.kind).toBe('part');
    expect(c.type).toBe('card');
    expect(c.pages).toEqual(['index.html', 'rooms/sea.html']);
    expect(c.uses).toHaveLength(3);
    expect(c.uses[0]).toMatchObject({ file: 'index.html', line: 4 });
    expect(c.reason).toMatch(/部品候補/);
    const h = d.byKey.get('p:header.site')!;
    expect(h.type).toBe('header');
    expect(h.pages).toHaveLength(3);
    // ヘッダーに関係する CSS（クラスと header のタグ）
    expect(h.css.map((r) => r.selector)).toEqual(['.site', 'header nav']);
  });
  it('部品候補の中に必ず同じ数だけある小さな部分は、別の候補として出さない（ヘッダーの中のナビは残す）', () => {
    const { files, pages } = site();
    const d = readComponents(files, pages);
    expect(d.byKey.has('p:nav')).toBe(true);
    // .card-title は card の中に 3 つ（card と同じ数）
    expect(d.byKey.has('p:h3.card-title')).toBe(false);
    // a.btn は card の中 3 つ＋ about に 1 つ：親と数が違うので残す
    expect(d.byKey.get('p:a.btn')?.uses).toHaveLength(4);
  });
  it('1 か所だけの要素や、クラスのない div は候補にしない', () => {
    const { files, pages } = site();
    const d = readComponents(files, pages);
    expect(d.byKey.has('p:div.news')).toBe(false);
    expect([...d.byKey.keys()].some((k) => k === 'p:div')).toBe(false);
  });
});

describe('共通スタイルと使用状況', () => {
  it('CSS のクラスごとに、使用ページと使用か所を数える', () => {
    const { files, pages } = site();
    const d = readComponents(files, pages);
    const b = d.byKey.get('s:.btn')!;
    expect(b.kind).toBe('style');
    expect(b.status).toBe('used');
    expect(b.pages).toEqual(['index.html', 'about.html', 'rooms/sea.html']);
    expect(b.uses).toHaveLength(4);
    expect(b.css[0]).toMatchObject({ file: 'css/style.css', line: 5, selector: '.btn' });
  });
  it('JavaScript がなければ、使われていないクラスは未使用', () => {
    const { files, pages } = site();
    expect(readComponents(files, pages).byKey.get('s:.unused')!.status).toBe('unused');
  });
  it('JavaScript に名前が出てくるクラスは、HTML で使われていなくても参照不明（未使用と言い切らない）', () => {
    const { files, pages } = site();
    files['index.html'] = files['index.html'].replace('</head>', '<script src="app.js"></script></head>');
    files['app.js'] = 'el.classList.add("unused")';
    const d = readComponents(files, pages);
    expect(d.scripts).toBe(true);
    expect(d.byKey.get('s:.unused')!.status).toBe('unknown');
    // 名前の一部だけ一致するもの（unused-x）では参照不明にしない
    files['app.js'] = 'el.classList.add("unused-x")';
    expect(readComponents(files, pages).byKey.get('s:.unused')!.status).toBe('unused');
  });
  it('中身が空で、名前が JavaScript に出てくる要素は参照不明。名前が出てこない空の要素（飾り）は数えない', () => {
    const { files, pages } = site();
    files['about.html'] = files['about.html'].replace('</body>', '<div class="news"></div></body>');
    files['index.html'] = files['index.html'].replace('</body>', '<script>document.querySelector(".news").textContent = "…"</script></body>');
    const n = readComponents(files, pages).byKey.get('p:div.news')!;
    expect(n.unknown).toBe(2);
    files['index.html'] = files['index.html'].replace('".news"', '"#top"');
    expect(readComponents(files, pages).byKey.get('p:div.news')!.unknown).toBe(0);
  });
  it('その CSS を読み込んでいないページの要素は数えない', () => {
    const { files, pages } = site({ 'faq.html': '<html><head></head><body><p class="lead">質問</p></body></html>' });
    const d = readComponents(files, [...pages, 'faq.html']);
    expect(d.byKey.get('s:.lead')!.uses.map((u) => u.file)).toEqual(['about.html']);
  });
});

describe('読むだけ', () => {
  it('読み取りで HTML・CSS を変えない', () => {
    const { files, pages } = site();
    const before = JSON.stringify(files);
    readComponents(files, pages);
    expect(JSON.stringify(files)).toBe(before);
  });
  it('名前・クラス名・種類で探せる', () => {
    const { files, pages } = site();
    const d = readComponents(files, pages);
    expect(matchesComp(d.byKey.get('p:article.card.room')!, 'room')).toBe(true);
    expect(matchesComp(d.byKey.get('s:.btn')!, '.btn')).toBe(true);
    expect(matchesComp(d.byKey.get('p:header.site')!, 'ヘッダー')).toBe(true);
    expect(matchesComp(d.byKey.get('s:.btn')!, 'card')).toBe(false);
  });
});
