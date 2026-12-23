import { describe, expect, it } from 'vitest';
import { isBroken, isUnknown, readFiles, shownName } from './files';

const site = (): { files: Record<string, string>; assets: string[] } => ({
  files: {
    'index.html': '<!doctype html><html><head><link rel="stylesheet" href="css/style.css"><script src="js/main.js"></script></head>\n<body>\n<img src="images/hero.png" alt="">\n<a href="about.html">宿について</a>\n<a href="contact.html">お問い合わせ</a>\n</body></html>',
    'about.html': '<!doctype html><html><head><link rel="stylesheet" href="css/style.css"></head><body><a href="index.html">ホーム</a><img src="images/missing.png" alt=""></body></html>',
    'old.html': '<!doctype html><html><body><p>古いページ</p></body></html>',
    'css/style.css': '@import "base.css";\n.hero { background: url(../images/bg.png); }\n',
    'css/base.css': 'body { margin: 0; }\n',
    'js/cal.js': "const img = new Image();\nimg.src = 'images/season-' + name + '.png';\n",
  },
  assets: ['images/hero.png', 'images/bg.png', 'images/season-autumn.png', 'images/unused.png'],
});

describe('readFiles', () => {
  it('reads the certain references in both directions', () => {
    const { files, assets } = site();
    const d = readFiles(files, assets);
    const idx = d.byPath.get('index.html')!;
    expect(idx.refsOut.map((r) => `${r.kind}:${r.to}`).sort()).toEqual(['image:images/hero.png', 'page:about.html', 'page:contact.html', 'script:js/main.js', 'style:css/style.css']);
    const css = d.byPath.get('css/style.css')!;
    expect(css.refsIn.map((r) => r.from).sort()).toEqual(['about.html', 'index.html']);
    expect(css.pages.sort()).toEqual(['about.html', 'index.html']);
    expect(d.byPath.get('css/base.css')!.refsIn[0].kind).toBe('import');
    expect(d.byPath.get('images/hero.png')!.refsIn[0].line).toBe(3);
  });

  it('counts pages that use an image through CSS as indirect', () => {
    const { files, assets } = site();
    const bg = readFiles(files, assets).byPath.get('images/bg.png')!;
    expect(bg.status).toBe('used');
    expect(bg.pages).toEqual([]);
    expect(bg.indirect.map((x) => x.page).sort()).toEqual(['about.html', 'index.html']);
    expect(bg.indirect[0].via).toBe('css/style.css');
    expect(bg.places).toBe(1);
  });

  it('keeps missing files apart and shows where they are read from', () => {
    const { files, assets } = site();
    const d = readFiles(files, assets);
    for (const p of ['js/main.js', 'contact.html', 'images/missing.png']) {
      const n = d.byPath.get(p)!;
      expect(n.status).toBe('missing');
      expect(n.exists).toBe(false);
      expect(isBroken(n)).toBe(true);
    }
    expect(d.byPath.get('images/missing.png')!.refsIn[0].from).toBe('about.html');
    expect(d.byPath.get('index.html')!.brokenOut).toBe(2);
  });

  it('treats names built in JavaScript as unknown, never unused', () => {
    const { files, assets } = site();
    const d = readFiles(files, assets);
    const s = d.byPath.get('images/season-autumn.png')!;
    expect(s.status).toBe('unknown');
    expect(s.mentions[0].built).toBe(true);
    expect(s.mentions[0].file).toBe('js/cal.js');
    expect(isUnknown(d.byPath.get('js/cal.js')!)).toBe(true); // img.src = … は確定できない読み込み
    expect(d.byPath.get('images/unused.png')!.status).toBe('unused');
  });

  it('marks a name written outside a certain reference as unknown', () => {
    const files = { 'index.html': '<!doctype html><html><body><div data-src="images/a.png"></div></body></html>', 'notes.txt': 'see page2.html', 'page2.html': '<p>2</p>' };
    const d = readFiles(files, ['images/a.png']);
    expect(d.byPath.get('images/a.png')!.status).toBe('unknown');
    expect(d.byPath.get('page2.html')!.status).toBe('unknown');
  });

  it('treats the top page as used and an unlinked page as unused', () => {
    const { files, assets } = site();
    const d = readFiles(files, assets);
    expect(d.byPath.get('index.html')!.status).toBe('used');
    expect(d.byPath.get('old.html')!.status).toBe('unused');
    expect(d.byPath.get('about.html')!.status).toBe('used');
  });

  it('counts the real files by type and status', () => {
    const { files, assets } = site();
    const c = readFiles(files, assets).counts;
    expect(c.all).toBe(10);
    expect([c.html, c.css, c.js, c.image]).toEqual([3, 2, 1, 4]);
    expect(c.unused).toBe(3); // old.html・images/unused.png・js/cal.js（どのページも読んでいない）
  });

  it('does not change the files it reads', () => {
    const { files, assets } = site();
    const before = JSON.stringify(files);
    readFiles(files, assets);
    expect(JSON.stringify(files)).toBe(before);
  });

  it('同じ名前のファイルがあるときだけ、フォルダを付けた名前にする', () => {
    const { files, assets } = site();
    const d = readFiles({ ...files, 'rooms/index.html': '<!doctype html><html><body></body></html>' }, assets);
    expect(shownName(d, 'rooms/index.html')).toBe('rooms/index.html');
    expect(shownName(d, 'index.html')).toBe('index.html');
    expect(shownName(d, 'css/style.css')).toBe('style.css');
  });

  it('画像の使用箇所に、ページの中の場所と代替テキストを添える', () => {
    const { files, assets } = site();
    const d = readFiles({ ...files, 'index.html': files['index.html'].replace('<img src="images/hero.png" alt="">', '<header><img class="logo" src="images/hero.png" alt="宿の看板"></header>') }, assets);
    expect(d.byPath.get('images/hero.png')!.refsIn[0].label).toBe('img.logo（ヘッダー・「宿の看板」）');
  });

  describe('同じ名前で別のフォルダのファイル（FL-21）', () => {
    const files = {
      'index.html': '<!DOCTYPE html><html><body>\n<!-- 写真は images/room.png に差し替え済み -->\n<img src="images/room.png" alt="客室">\n<p>海の写真：sea.png</p>\n<p>旧：assets/old.png</p>\n</body></html>',
      'js/app.js': "const a = 'images/sea.png';",
      'docs/a.html': '<!DOCTYPE html><html><body><p>このページの説明は ../notes/about.html にあります</p></body></html>',
      'notes/about.html': '<!DOCTYPE html><html><body></body></html>',
      'about.html': '<!DOCTYPE html><html><body></body></html>',
    };
    const assets = ['images/room.png', 'assets/room.png', 'images/sea.png', 'assets/sea.png', 'assets/old.png'];
    const d = readFiles(files, assets);
    it('フォルダまで書いてあり、別のファイルを指すと分かる名前は数えない', () => {
      expect(d.byPath.get('assets/room.png')!.status).toBe('unused');
      expect(d.byPath.get('images/room.png')!.status).toBe('used');
    });
    it('フォルダが書いていない名前は、どちらの参照不明にも数える（推測で未使用にしない）', () => {
      expect(d.byPath.get('images/sea.png')!.status).toBe('unknown');
      expect(d.byPath.get('assets/sea.png')!.status).toBe('unknown');
    });
    it('JavaScript の中のパスは、読み込むページで変わるため参照不明のまま', () => {
      expect(d.byPath.get('assets/sea.png')!.mentions.some((u) => u.file === 'js/app.js')).toBe(true);
    });
    it('フォルダまで書いてあり、そのファイル自身を指す名前は参照不明に数える', () => {
      expect(d.byPath.get('assets/old.png')!.status).toBe('unknown');
    });
    it('HTML のページも、相対パスでたどって別のページなら数えない', () => {
      expect(d.byPath.get('notes/about.html')!.mentions.length).toBe(1);
      expect(d.byPath.get('about.html')!.mentions.some((u) => u.file === 'docs/a.html')).toBe(false);
    });
  });
});
