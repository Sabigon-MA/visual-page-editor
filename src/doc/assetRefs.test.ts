import { describe, expect, it } from 'vitest';
import { assetStatus, cleanupRetired, exportAssets, inHistory, pagesUsingCss, placeCount, preferredAsset, renamePlan, retarget, scanRefs } from './assetRefs';
import { resolvePath, urlPath } from './types';

const page = (body: string, head = '<link rel="stylesheet" href="css/style.css">') => `<!DOCTYPE html>\n<html>\n<head>\n${head}\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

function project() {
  return {
    files: {
      'index.html': page('<img src="images/room.webp" alt="客室">\n<section class="hero" style="background-image: url(images/bg.png)"></section>'),
      'rooms/suite.html': page('<img class="photo" src="../images/room.webp" alt="スイート" srcset="../images/room.webp 1x, ../images/room@2x.webp 2x">', '<link rel="stylesheet" href="../css/style.css">'),
      'css/style.css': '/* url(../images/old.png) は使わない */\n.hero {\n  background-image: url("../images/bg.png");\n}\n.card {\n  background: url(../images/missing.png) center / cover;\n}\n',
      'script.js': "const hero = 'images/night.jpg';\n",
    } as Record<string, string>,
    assets: ['images/room.webp', 'images/room@2x.webp', 'images/bg.png', 'images/night.jpg', 'images/free.png'],
  };
}

describe('素材の参照を調べる', () => {
  it('同じ素材を2ページに置いた場所を、ページと要素で示す（素材と置いた場所を分ける）', () => {
    const p = project();
    const scan = scanRefs(p.files, p.assets);
    const room = scan.refs.filter((r) => r.asset === 'images/room.webp');
    expect(room.map((r) => [r.file, r.label, r.kind])).toEqual([
      ['index.html', 'img', 'src'],
      ['rooms/suite.html', 'img.photo', 'src'],
      ['rooms/suite.html', 'img.photo', 'srcset'],
    ]);
    // 置いた場所ごとに要素が違う（説明や見え方は要素ごとに持つ）
    expect(new Set(room.map((r) => `${r.file}:${r.path}`)).size).toBe(2);
    expect(p.files['rooms/suite.html'].slice(room[1].start, room[1].end)).toBe('../images/room.webp');
  });

  it('CSS の url() と style 属性の背景も数える（コメントの中は数えない）', () => {
    const p = project();
    const scan = scanRefs(p.files, p.assets);
    const bg = scan.refs.filter((r) => r.asset === 'images/bg.png');
    expect(bg.map((r) => [r.file, r.kind, r.label])).toEqual([
      ['index.html', 'style', 'section.hero'],
      ['css/style.css', 'css', '.hero'],
    ]);
    expect(scan.refs.some((r) => r.text.includes('old.png'))).toBe(false);
    expect(pagesUsingCss(p.files, 'css/style.css').sort()).toEqual(['index.html', 'rooms/suite.html']);
  });

  it('見つからない画像への参照は「参照切れ」として場所を示す（推測で別の素材を当てない）', () => {
    const p = project();
    const scan = scanRefs(p.files, p.assets);
    expect(scan.broken.map((r) => [r.asset, r.file, r.label])).toEqual([['images/missing.png', 'css/style.css', '.card']]);
  });

  it('スクリプトの中の名前は「参照不明」。未使用と言い切らない', () => {
    const p = project();
    const scan = scanRefs(p.files, p.assets);
    expect(scan.unknown.map((u) => [u.asset, u.file, u.line])).toEqual([['images/night.jpg', 'script.js', 1]]);
    expect(assetStatus('images/night.jpg', scan, [])).toBe('unknown');
    expect(assetStatus('images/room.webp', scan, [])).toBe('used');
    expect(assetStatus('images/free.png', scan, [])).toBe('unused');
    // 元に戻す履歴の中で使っている素材は「履歴で使用」
    expect(assetStatus('images/free.png', scan, [scanRefs({ 'index.html': '<img src="images/free.png">' }, p.assets)])).toBe('history');
  });

  it('参照の書き換えは、ファイルごとの相対パスで、指定した場所だけ', () => {
    const p = project();
    const scan = scanRefs(p.files, p.assets);
    const room = scan.refs.filter((r) => r.asset === 'images/room.webp');
    // この箇所だけ（トップページ）
    const one = retarget(p.files, room.slice(0, 1), 'images/woods.webp');
    expect(Object.keys(one)).toEqual(['index.html']);
    expect(one['index.html']).toContain('<img src="images/woods.webp" alt="客室">');
    // すべて（名前を変えるとき）
    const all = retarget(p.files, room, 'photos/room.webp');
    expect(all['index.html']).toContain('src="photos/room.webp"');
    expect(all['rooms/suite.html']).toContain('src="../photos/room.webp" alt="スイート" srcset="../photos/room.webp 1x, ../images/room@2x.webp 2x"');
  });
});

describe('名前を変えたあとの素材（履歴用に残した古い名前）', () => {
  // images/room.png を images/客室.png に変えた直後：古い名前は元に戻すために残っている
  function renamed() {
    const assets = { 'images/room.png': 'data:same', 'images/客室.png': 'data:same', 'images/memo.png': 'data:memo', 'images/spare.png': 'data:spare' };
    const files = { 'index.html': page('<img src="images/客室.png" alt="客室">'), 'script.js': "load('images/memo.png');\n" };
    const before = { 'index.html': page('<img src="images/room.png" alt="客室">'), 'script.js': files['script.js'] };
    const keys = Object.keys(assets);
    return { assets, files, scan: scanRefs(files, keys), history: [scanRefs(before, keys)] };
  }

  it('同じ画像を取り込み直したら、履歴用の古い名前より今の素材を使う', () => {
    const r = renamed();
    expect(preferredAsset(['images/room.png', 'images/客室.png'], r.scan, r.history)).toBe('images/客室.png');
    // 今どちらも使っていなくても、履歴にだけある古い名前は最後
    const none = scanRefs({ 'index.html': page('') }, Object.keys(r.assets));
    expect(preferredAsset(['images/room.png', 'images/spare.png'], none, r.history)).toBe('images/spare.png');
  });

  it('書き出しには履歴にだけある素材を入れない。参照不明・未使用は外さない', () => {
    const r = renamed();
    expect(assetStatus('images/room.png', r.scan, r.history)).toBe('history');
    expect(assetStatus('images/memo.png', r.scan, r.history)).toBe('unknown');
    expect(exportAssets(Object.keys(r.assets), r.scan, r.history).sort()).toEqual(['images/memo.png', 'images/spare.png', 'images/客室.png']);
  });

  it('元に戻す・やり直すの履歴で使っている素材は「履歴で使用」（削除させない）', () => {
    const r = renamed();
    expect(inHistory('images/room.png', r.history)).toBe(true);
    expect(inHistory('images/spare.png', r.history)).toBe(false);
    // 履歴の参照不明（スクリプトの中の名前）も守る
    expect(inHistory('images/memo.png', r.history)).toBe(true);
  });
});

describe('空白を含む名前', () => {
  it('src・srcset・CSS の url() を空白入りの名前に変えても、参照が壊れない', () => {
    const files = {
      'index.html': page('<img src="images/a.png" srcset="images/a.png 1x, images/b.png 2x" alt="">\n<div style="background: url(images/a.png)"></div>'),
      'css/style.css': '.hero {\n  background-image: url(../images/a.png);\n}\n',
    };
    const assets = ['images/a.png', 'images/b.png', 'images/my room.png'];
    const refs = scanRefs(files, assets).refs.filter((r) => r.asset === 'images/a.png');
    const next = { ...files, ...retarget(files, refs, 'images/my room.png') };
    expect(next['index.html']).toContain('<img src="images/my%20room.png" srcset="images/my%20room.png 1x, images/b.png 2x" alt="">');
    expect(next['index.html']).toContain('url(images/my%20room.png)');
    expect(next['css/style.css']).toContain('url(../images/my%20room.png)');
    // 読み直すと、空白入りの素材への参照として見つかる（参照切れにならない）
    const scan = scanRefs(next, assets);
    expect(scan.broken).toEqual([]);
    expect(scan.refs.filter((r) => r.asset === 'images/my room.png').map((r) => r.kind)).toEqual(['src', 'srcset', 'style', 'css']);
    expect(scan.refs.filter((r) => r.asset === 'images/b.png')).toHaveLength(1);
    expect(scan.unknown).toEqual([]);
  });

  it('パスの書き方：空白・カンマ・かっこは %xx に、日本語はそのまま。読むときは元に戻す', () => {
    expect(urlPath('images/my room (1),2.png')).toBe('images/my%20room%20%281%29%2C2.png');
    expect(urlPath('images/客室.png')).toBe('images/客室.png');
    expect(resolvePath('css/style.css', '../images/my%20room.png')).toBe('images/my room.png');
  });
});

describe('使っている場所の数は、置いた場所の単位', () => {
  it('同じ要素の src と srcset は1か所、同じルールの中の url() は1か所、別の要素・ルールは別に数える', () => {
    const files = {
      'index.html': page('<img src="images/a.png" srcset="images/a.png 1x, images/a.png 2x">\n<img src="images/a.png">'),
      'css/style.css': '.hero {\n  background: url(../images/a.png), url(../images/a.png);\n}\n.card {\n  background: url(../images/a.png);\n}\n',
    };
    const refs = scanRefs(files, ['images/a.png']).refs;
    expect(refs).toHaveLength(7);
    expect(placeCount(refs)).toBe(4);
  });
});

// FL-21 の見直し：別のファイルを指すと確かに言えるときだけ参照不明から外し、迷うときは参照不明のまま残す
describe('同じ名前の素材で、確かに言えないものは参照不明のまま（FL-21 の回帰）', () => {
  const html = (body: string) => `<!DOCTYPE html><html><head></head><body>\n${body}\n</body></html>`;
  const cases: { name: string; files: Record<string, string>; assets: string[]; target: string; to: string; text: string }[] = [
    {
      name: 'script の中で文字をつないだパス',
      files: { 'index.html': html("<script>\nconst root = 'assets/';\nnew Image().src = root + 'images/room.png';\n</script>") },
      assets: ['assets/images/room.png', 'images/room.png'],
      target: 'assets/images/room.png',
      to: 'assets/images/room2.png',
      text: "root + 'images/room.png'",
    },
    {
      name: '日本語のフォルダを含む属性の値',
      files: { 'index.html': html('<img data-src="images/客室/room.png" alt="">') },
      assets: ['images/客室/room.png', 'room.png'],
      target: 'images/客室/room.png',
      to: 'images/客室/room2.png',
      text: 'data-src="images/客室/room.png"',
    },
    {
      name: 'script の中で、ページの場所とは別の所を基準にしたパス',
      files: { 'pages/index.html': html("<script>\nnew Image().src =\n  new URL('images/room.png', location.origin);\n</script>") },
      assets: ['images/room.png', 'pages/images/room.png'],
      target: 'images/room.png',
      to: 'images/room2.png',
      text: "new URL('images/room.png', location.origin)",
    },
  ];
  for (const c of cases) {
    describe(c.name, () => {
      const data = Object.fromEntries(c.assets.map((a) => [a, `data:image/png;base64,${a}`]));
      const scan = scanRefs(c.files, c.assets);
      it('使用状況は参照不明（未使用にしない）', () => {
        expect(scan.unknown.some((u) => u.asset === c.target)).toBe(true);
        expect(assetStatus(c.target, scan, [])).toBe('unknown');
      });
      // 名前を変えたあと
      const plan = renamePlan(c.files, data, {}, c.target, c.to, scan.refs);
      const after = { ...c.files, ...plan.files };
      const scan2 = scanRefs(after, Object.keys(plan.assets));
      it('名前を変えるときは書き換えられない参照として知らせ、書いてある所はそのまま残す', () => {
        expect(scan.unknown.filter((u) => u.asset === c.target).length).toBeGreaterThan(0); // 改名前の確認を出す条件
        expect(Object.values(after).some((src) => src.includes(c.text))).toBe(true);
      });
      it('古い名前も書き出し（ZIP）に入れる', () => {
        expect(assetStatus(c.target, scan2, [], plan.retired)).toBe('unknown');
        expect(exportAssets(Object.keys(plan.assets), scan2, [], plan.retired)).toContain(c.target);
      });
      it('開き直しても古い名前を消さない', () => {
        const clean = cleanupRetired(after, plan.assets, plan.retired, []);
        expect(clean.removed).not.toContain(c.target);
        expect(clean.assets[c.target]).toBeDefined();
      });
    });
  }

  it('はっきり書いてある同じ名前の別のファイルは、今までどおり数えない', () => {
    const files = { 'index.html': html('<img src="images/room.png" alt="">\n<!-- 写真は images/room.png に差し替え済み -->\n<a data-photo="images/客室/room.png">客室</a>\n<p>旧：assets/old.png</p>') };
    const scan = scanRefs(files, ['images/room.png', 'assets/room.png', 'images/客室/room.png', 'assets/old.png']);
    expect(assetStatus('assets/room.png', scan, [])).toBe('unused');
    expect(assetStatus('images/客室/room.png', scan, [])).toBe('unknown');
    expect(assetStatus('assets/old.png', scan, [])).toBe('unknown');
  });

  it('onclick・<base>・空白を含むかもしれないパスは参照不明のまま', () => {
    const assets = ['images/room.png', 'assets/room.png'];
    const st = (body: string, head = '') => assetStatus('assets/room.png', scanRefs({ 'index.html': `<!DOCTYPE html><html><head>${head}</head><body>\n${body}\n</body></html>`, 'images/x.txt': '' }, assets), []);
    expect(st('<img src="images/room.png" alt="">')).toBe('unused');
    expect(st(`<button onclick="show('images/room.png')">見る</button>`)).toBe('unknown');
    expect(st('<img data-src="images/room.png" alt="">', '<base href="/assets/">')).toBe('unknown');
    expect(st('<p>my images/room.png</p>')).toBe('unknown');
    expect(st('<p>写真images/room.png</p>')).toBe('unknown');
    expect(st('<p>見出し</p>', "<script>const a = 'assets/' + 'images/room.png';</script>")).toBe('unknown');
    expect(st('<p>見出し</p>', '<meta property="og:image" content="images/room.png">')).toBe('unknown');
  });
});
