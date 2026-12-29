// UX-02.1.1：Codex が UX-02.1 のあとの関数を実行して見つけた 5 件の再現テスト
import { describe, expect, it } from 'vitest';
import { parseCss } from './css';
import { childSel, SpMemory, spClusters, spRules, upsertRule, writeSpDiff, SP_MEDIA, type SpItem } from './free';
import { addRules, assetsUsed, cleanupRemoved, cloneFragment, cloneItems, ctxForPage, makeCtx, placementClass } from './freeCopy';
import { parseHtml } from './html';

const rule = (css: string, sel: string, media: string | null = null) => parseCss(css).rules.find((r) => r.selector.replace(/\s+/g, '') === sel.replace(/\s+/g, '') && r.media === media) ?? null;
const val = (css: string, sel: string, prop: string, media: string | null = null) => {
  const d = rule(css, sel, media)?.decls.filter((x) => x.prop === prop && !x.disabled).pop();
  return d ? d.value.trim() + (d.important ? ' !important' : '') : null;
};
const nodeOf = (html: string, cls: string) => parseHtml(html).all.find((n) => (n.attrs.class ?? '').split(/\s+/).includes(cls))!;
const pageOf = (body: string) => `<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body>${body}</body></html>`;

describe('① 手書きの配置の CSS を、PageEdit のものと思い込まない', () => {
  const html = pageOf('<section class="pe-free pe-area1"><p class="pe-title">x</p></section>');
  const after = pageOf('<section class="pe-free pe-area1"></section>');

  it('.pe-title { top: 12px } は配置用のクラスにしない・削除で消さない', () => {
    const files = { 'index.html': html, 'style.css': '.pe-title {\n  top: 12px;\n}\n' };
    expect(placementClass(makeCtx(files), nodeOf(html, 'pe-title'), 'child')).toBeNull();
    expect(cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(html, 'pe-title')])).toEqual({});
  });

  it('手書きの left・top・grid-row だけのルール（position などがない）も消さない', () => {
    const css = '.pe-title { left: 20px; top: 12px; }\n@media (max-width: 767px) {\n  .pe-free.pe-area1 > .pe-title { grid-row: 2; }\n}\n';
    const files = { 'index.html': html, 'style.css': css };
    expect(placementClass(makeCtx(files), nodeOf(html, 'pe-title'), 'child')).toBeNull();
    expect(cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(html, 'pe-title')])).toEqual({});
  });

  it('ほかのページの onclick などのイベント属性で使っているクラスは消さない・配置用にしない', () => {
    const page = pageOf('<section class="pe-free pe-area1"><p class="pe-ab12c">x</p></section>');
    const css = '.pe-ab12c { position: absolute; left: 10%; top: 40px; margin: 0; }\n';
    const other = pageOf(`<button onclick="document.querySelector('.pe-ab12c').hidden = true">閉じる</button>`);
    const files = { 'index.html': page, 'other.html': other, 'style.css': css };
    expect(placementClass(makeCtx(files), nodeOf(page, 'pe-ab12c'), 'child')).toBeNull();
    expect(cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(page, 'pe-ab12c')])).toEqual({});
  });

  it('PageEdit が書いた形（position: absolute と left・top）なら、今までどおり片付ける', () => {
    const page = pageOf('<section class="pe-free pe-area1"><p class="pe-ab12c">x</p></section>');
    const css = '.pe-ab12c {\n  position: absolute;\n  left: 10%;\n  top: 40px;\n  margin: 0;\n}\n';
    const files = { 'index.html': page, 'style.css': css };
    expect(placementClass(makeCtx(files), nodeOf(page, 'pe-ab12c'), 'child')).toBe('pe-ab12c');
    expect(cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(page, 'pe-ab12c')])).toEqual({ 'style.css': '' });
  });
});

describe('② 同じページの複製で付ける id が、ほかのページの id・CSS とぶつからない', () => {
  it('ほかのページに #hero-2 があれば hero-3 にし、#hero-2 の CSS を書き換えない', () => {
    const index = pageOf('<main><h2 id="hero">X</h2></main>');
    const other = pageOf('<main><h2 id="hero-2">Y</h2></main>');
    const css = '#hero {\n  color: red;\n}\n\n#hero-2 {\n  color: blue;\n}\n';
    const files = { 'index.html': index, 'other.html': other, 'style.css': css };
    const out = cloneFragment({ html: '<h2 id="hero">X</h2>', rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'index.html', files } });
    expect(out.html).toContain('id="hero-3"');
    const next = addRules(files, out.rules, (f) => f)['style.css'] ?? css;
    expect(val(next, '#hero-2', 'color')).toBe('blue');
    expect(val(next, '#hero-3', 'color')).toBe('red');
    expect(val(next, '#hero', 'color')).toBe('red');
  });

  it('CSS だけにある id（HTML にない #hero-2）も避ける', () => {
    const index = pageOf('<main><h2 id="hero">X</h2></main>');
    const css = '#hero { color: red; }\n#hero-2 { color: blue; }\n';
    const files = { 'index.html': index, 'style.css': css };
    const out = cloneFragment({ html: '<h2 id="hero">X</h2>', rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'index.html', files } });
    expect(out.html).toContain('id="hero-3"');
  });

  it('写したルールを足すとき、すでにある同じセレクターのルールは書き換えない', () => {
    const files = { 'style.css': '#x {\n  color: blue;\n}\n' };
    const next = addRules(files, [{ file: 'style.css', media: null, selector: '#x', decls: [['color', 'red']] }], (f) => f)['style.css'] ?? files['style.css'];
    expect(val(next, '#x', 'color')).toBe('blue');
  });
});

describe('③ スマホの並びの記録を、制作案・開き直し・コードの編集をまたいで使わない', () => {
  const W = 1000;
  const A = { project: 'p1', plan: 'planA', epoch: 1, session: 1 };
  const sel = (c: string) => childSel(c, 'sp', 'pe-area1');
  const items = (y: number): SpItem[] => [
    { cls: 'pe-aaaaa', kind: 'text', box: { x: 0, y: 0, w: 400, h: 60 }, z: 1 },
    { cls: 'pe-bbbbb', kind: 'text', box: { x: 0, y, w: 400, h: 60 }, z: 2 },
  ];
  const gen = (it: SpItem[]) => spRules('pe-area1', W, spClusters(it));

  it('別の案（Codex の再現）：A 案で書いた grid-row: 3 の記録で、B 案の手書きの grid-row: 3 を書き換えない', () => {
    const mem = new SpMemory();
    // A 案：PageEdit が pe-bbbbb に grid-row: 3 を書いた
    const m1 = mem.take(A, 'style.css', '');
    m1.set(`${sel('pe-bbbbb').replace(/\s+/g, '')}|grid-row`, '3');
    mem.keep('style.css', 'A の CSS', m1);
    // B 案：利用者が grid-row: 3 を手書き。計算上は 前 1 → あと 2
    let cssB = '';
    for (const r of gen(items(300))) cssB = upsertRule(cssB, r.selector, SP_MEDIA, r.entries);
    cssB = upsertRule(cssB, sel('pe-bbbbb'), SP_MEDIA, [['grid-row', '3']]);
    const old = gen(items(300)).map((r) => (r.selector === sel('pe-bbbbb') ? { ...r, entries: r.entries.map(([p, v]) => [p, p === 'grid-row' ? '1' : v] as [string, string]) } : r));
    const next = gen(items(300));
    const B = { ...A, plan: 'planB', epoch: 2, session: 2 };
    const out = writeSpDiff(cssB, old, next, mem.take(B, 'style.css', cssB));
    expect(val(out, sel('pe-bbbbb'), 'grid-row', SP_MEDIA)).toBe('3');
  });

  it('同じ案でも、CSS が PageEdit の書いたあとから変わっていれば（コード・元に戻す・復元・バックアップ）、記録を使わない', () => {
    const mem = new SpMemory();
    const m1 = mem.take(A, 'style.css', 'css0');
    m1.set('k|grid-row', '3');
    mem.keep('style.css', 'css1', m1);
    expect(mem.take(A, 'style.css', 'css1').get('k|grid-row')).toBe('3'); // 文字を打っただけ（CSS は同じ）なら使う
    mem.keep('style.css', 'css1', mem.take(A, 'style.css', 'css1'));
    expect(mem.take(A, 'style.css', 'css-hand-edited').size).toBe(0);
  });

  it('開き直し（保存の回が変わる）・別の制作物・同じ案の別の回では、記録を使わない', () => {
    for (const other of [{ ...A, session: 2 }, { ...A, project: 'p2' }, { ...A, epoch: 2 }]) {
      const mem = new SpMemory();
      const m1 = mem.take(A, 'style.css', 'css0');
      m1.set('k|grid-row', '3');
      mem.keep('style.css', 'css1', m1);
      expect(mem.take(other, 'style.css', 'css1').size).toBe(0);
    }
  });
});

describe('④ まとめて複製すると、写した要素どうしの参照も新しい id に合わせる', () => {
  const page = pageOf('<section class="pe-free pe-area1"><a class="pe-aaaaa" href="#reserve">予約する</a><h2 class="pe-bbbbb" id="reserve">予約フォーム</h2><label class="pe-ccccc" for="mail">メール</label><input class="pe-ddddd" id="mail" aria-describedby="hint"><p id="hint">半角で</p></section>');
  const css = '.pe-aaaaa, .pe-bbbbb, .pe-ccccc, .pe-ddddd { position: absolute; left: 10%; top: 40px; margin: 0; }\n';
  const files = { 'index.html': page, 'style.css': css };
  const inp = { rootInFree: true, src: { page: 'index.html', files }, dst: { page: 'index.html', files }, area: 'pe-area1', noSp: true };

  it('リンクと行き先・label と input をまとめて複製', () => {
    const out = must(cloneItems(['<a class="pe-aaaaa" href="#reserve">予約する</a>', '<h2 class="pe-bbbbb" id="reserve">予約フォーム</h2>', '<label class="pe-ccccc" for="mail">メール</label>', '<input class="pe-ddddd" id="mail" aria-describedby="hint">'], inp));
    expect(out.parts[0].html).toContain('href="#reserve-2"');
    expect(out.parts[1].html).toContain('id="reserve-2"');
    expect(out.parts[2].html).toContain('for="mail-2"');
    expect(out.parts[3].html).toContain('id="mail-2"');
    expect(out.parts[3].html).toContain('aria-describedby="hint"'); // 写していない要素への参照はそのまま
  });

  it('行き先だけを複製しても、元のリンクは変えない（写した側の id だけ変わる）', () => {
    const out = must(cloneItems(['<h2 class="pe-bbbbb" id="reserve">予約フォーム</h2>'], inp));
    expect(out.parts[0].html).toContain('id="reserve-2"');
    expect(out.parts.length).toBe(1);
  });

  it('リンクだけを複製したら、行き先は元の id のまま', () => {
    const out = must(cloneItems(['<a class="pe-aaaaa" href="#reserve">予約する</a>'], inp));
    expect(out.parts[0].html).toContain('href="#reserve"');
  });
});

describe('⑤ 要素の複製で、スマホのルールの手書きのデザインを写す（行の番号などは計算し直す）', () => {
  const page = pageOf('<section class="pe-free pe-area1"><h2 class="pe-head1">見出し</h2></section>');
  const css = `.pe-head1 {
  position: absolute;
  left: 10%;
  top: 40px;
  margin: 0;
}

@media (max-width: 767px) {
  .pe-free.pe-area1 > .pe-head1 {
    grid-row: 1;
    color: red !important;
    padding: 7px;
  }
}
`;
  const files = { 'index.html': page, 'style.css': css };

  it('色（!important）・余白は写し、grid-row は写さない。元のスマホのルールは変えない', () => {
    const out = must(cloneItems(['<h2 class="pe-head1">見出し</h2>'], { rootInFree: true, src: { page: 'index.html', files }, dst: { page: 'index.html', files }, area: 'pe-area1', noSp: true }));
    const nc = out.parts[0].root;
    expect(nc).not.toBe('pe-head1');
    const next = addRules(files, out.rules, (f) => f)['style.css'];
    expect(val(next, sel2(nc), 'color', SP_MEDIA)).toBe('red !important');
    expect(val(next, sel2(nc), 'padding', SP_MEDIA)).toBe('7px');
    expect(val(next, sel2(nc), 'grid-row', SP_MEDIA)).toBeNull();
    expect(val(next, sel2('pe-head1'), 'grid-row', SP_MEDIA)).toBe('1');
    expect(val(next, sel2('pe-head1'), 'color', SP_MEDIA)).toBe('red !important');
  });

  it('別のエリアに貼り付けるときは、貼り付ける先のエリアのセレクターにする', () => {
    const dst = { ...files, 'index.html': pageOf('<section class="pe-free pe-area1"><h2 class="pe-head1">見出し</h2></section><section class="pe-free pe-area2"></section>') };
    const out = must(cloneItems(['<h2 class="pe-head1">見出し</h2>'], { rootInFree: true, src: { page: 'index.html', files }, dst: { page: 'index.html', files: dst }, area: 'pe-area2', noSp: true }));
    const next = addRules(dst, out.rules, (f) => f)['style.css'];
    expect(val(next, childSel(out.parts[0].root, 'sp', 'pe-area2'), 'padding', SP_MEDIA)).toBe('7px');
  });
});
const must = <T,>(v: T | null): T => {
  if (v === null) throw new Error("null");
  return v;
};
const sel2 = (c: string) => childSel(c, 'sp', 'pe-area1');

// UX-02.1.2：Codex が UX-02.1.1 のあとの関数を実行して見つけた 3 件
describe('UX-02.1.2 ① 削除の片付けは、ルールごとに PageEdit が書いたものか確かめる', () => {
  const page = pageOf('<section class="pe-free pe-area1"><p class="pe-ab12c">x</p></section>');
  const after = pageOf('<section class="pe-free pe-area1"></section>');
  const placed = '.pe-ab12c {\n  position: absolute;\n  left: 10%;\n  top: 40px;\n  margin: 0;\n}\n';

  it('印刷用の @media の手書きのルールは消さない（配置のルールだけ片付ける）', () => {
    const css = `${placed}\n@media print {\n  .pe-ab12c {\n    width: 73%;\n  }\n}\n`;
    const files = { 'index.html': page, 'style.css': css };
    const out = cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(page, 'pe-ab12c')], 'index.html')['style.css'];
    expect(out).toContain('@media print');
    expect(out).toContain('width: 73%');
    expect(out).not.toContain('top: 40px');
  });

  it('そのページが読み込んでいない CSS ファイルは変えない', () => {
    const files = { 'index.html': page, 'style.css': placed, 'other.css': '.pe-ab12c {\n  padding: 7px;\n}\n' };
    const out = cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(page, 'pe-ab12c')], 'index.html');
    expect(out['other.css']).toBeUndefined();
  });

  it('読み込んでいる CSS でも、PageEdit が書かない形（padding だけ・PageEdit が書かないプロパティ入り）のルールは消さない', () => {
    const css = `${placed}\n.pe-ab12c {\n  padding: 7px;\n}\n\n@media (max-width: 1023px) {\n  .pe-free > .pe-ab12c {\n    left: 5%;\n  }\n}\n`;
    const files = { 'index.html': page, 'style.css': css };
    const out = cleanupRemoved(files, { ...files, 'index.html': after }, [nodeOf(page, 'pe-ab12c')], 'index.html')['style.css'];
    expect(out).toContain('padding: 7px');
    expect(out).toContain('left: 5%');
    expect(out).not.toContain('top: 40px');
  });
});

describe('UX-02.1.2 ② 複製では、複製元のページが読み込む CSS だけを写す', () => {
  it('ほかのページだけが読み込む other.css の #hero（青）は写さない（hero-2 は赤）', () => {
    const index = '<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><h2 id="hero">X</h2></body></html>';
    const other = '<!DOCTYPE html><html><head><link rel="stylesheet" href="other.css"></head><body><h2 id="hero">Y</h2></body></html>';
    const files = { 'index.html': index, 'other.html': other, 'style.css': '#hero {\n  color: red;\n}\n', 'other.css': '#hero {\n  color: blue;\n}\n' };
    const out = cloneFragment({ html: '<h2 id="hero">X</h2>', rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'index.html', files } });
    const nid = /id="([^"]+)"/.exec(out.html)![1];
    expect(nid).not.toBe('hero');
    const added = addRules(files, out.rules, (f) => (f === 'style.css' ? f : 'style.css'));
    expect(val(added['style.css'], `#${nid}`, 'color')).toBe('red');
    expect(added['other.css']).toBeUndefined();
    expect(out.rules.every((r) => r.file === 'style.css')).toBe(true);
  });

  it('いくつかの CSS を読み込むときは、読み込む順に写す（あとの CSS が勝つ順を保つ）', () => {
    const index = '<!DOCTYPE html><html><head><link rel="stylesheet" href="b.css"><link rel="stylesheet" href="a.css"></head><body><h2 id="hero">X</h2></body></html>';
    const files = { 'index.html': index, 'a.css': '#hero { color: red; }\n', 'b.css': '#hero { color: blue; }\n' };
    const out = cloneFragment({ html: '<h2 id="hero">X</h2>', rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'index.html', files } });
    expect(out.rules.map((r) => r.file)).toEqual(['b.css', 'a.css']);
  });

  it('共有していたクラスを分けるときも、そのページが読み込む CSS だけを見る（ctxForPage）', () => {
    const index = '<!DOCTYPE html><html><head><link rel="stylesheet" href="b.css"><link rel="stylesheet" href="a.css"></head><body></body></html>';
    const files = { 'index.html': index, 'a.css': '.x { color: red; }\n', 'b.css': '.x { color: blue; }\n', 'other.css': '.x { color: green; }\n' };
    expect(ctxForPage(makeCtx(files), 'index.html', files).sheets.map((x) => x.file)).toEqual(['b.css', 'a.css']);
  });
});

describe('UX-02.1.2 ③ srcset の data URL を壊さない', () => {
  const gif = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==';
  const files = { 'index.html': pageOf(''), 'rooms/detail.html': pageOf(''), 'images/photo.png': 'data:image/png;base64,AAAA' };

  it('別のフォルダーのページへ写すと、相対パスだけ直し、data URL と 1x・2x はそのまま', () => {
    const out = cloneFragment({ html: `<img srcset="${gif} 1x, images/photo.png 2x" alt="">`, rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'rooms/detail.html', files } });
    expect(out.html).toContain(`srcset="${gif} 1x, ../images/photo.png 2x"`);
  });

  it('幅の指定（480w）と、カンマのない区切りも保つ', () => {
    const out = cloneFragment({ html: '<img srcset="images/a.png 480w,images/b.png 800w" alt="">', rootInFree: false, src: { page: 'index.html', files }, dst: { page: 'rooms/detail.html', files } });
    expect(out.html).toContain('srcset="../images/a.png 480w,../images/b.png 800w"');
  });

  it('使っている素材を調べるときも、data URL の中を素材の名前と思わない', () => {
    // data URL の「,」のあと（QUJD）と同じ名前のファイルがあっても、素材として数えない
    const used = assetsUsed('<img srcset="data:image/png;base64,QUJD 1x, images/photo.png 2x" alt="">', 'index.html', [], { ...files, QUJD: 'x' });
    expect(used).toEqual(['images/photo.png']);
  });
});
