// @vitest-environment jsdom
// 画像の読み込みを待っている間に、別の制作物に移る・同じ制作物を開き直す・ページを切り替えたとき、
// 読み込みの結果が今の制作物（ページ）に入らないことを確かめる
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../../doc/types';

vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));
const toasts: string[] = [];
// 通知のボタン（選び直す など）。あとで押せるように取っておく
const actions: { label: string; run(): void }[] = [];
vi.mock('../common/Toast', () => {
  const say = (m: string, a?: { label: string; run(): void }) => {
    toasts.push(m);
    if (a) actions.push(a);
  };
  return { toast: Object.assign(say, { ok: say, warn: say, info: say }), useToast: { getState: () => ({ hide: () => {}, checkAction: () => {} }) } };
});

const { useStudio, docOf } = await import('../../store/studio');
const { importImages, insertImages, replaceImage, setBackground } = await import('./imageOps');
const { refillAsset } = await import('./assetOps');

// 画像の読み込み（デコード）を、テストが release を呼ぶまで終わらせない
let pending: (() => void)[] = [];
class SlowImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_: string) {
    pending.push(() => this.onload?.());
  }
}
async function release() {
  // FileReader が読み終わるまで待ってから、デコードを終わらせる
  for (let i = 0; i < 50 && !pending.length; i++) await new Promise((r) => setTimeout(r, 2));
  const p = pending;
  pending = [];
  p.forEach((f) => f());
  await new Promise((r) => setTimeout(r, 5));
}

const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
const file = (name = 'new.png') => new File([PNG], name, { type: 'image/png' });
// 中身が JPEG・GIF のファイル（名前は自由に付けられる）
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const GIF = new TextEncoder().encode('GIF89a\x01\x00\x01\x00');
const fake = (bytes: Uint8Array, name: string, type: string) => new File([bytes as BlobPart], name, { type });
const garbage = (name = 'oops.png') => new File(['hello'], name, { type: 'image/png' });

// パソコンのファイルを選ぶ画面（input type=file）。開いた回数を数え、choose で選んだことにする
function picker() {
  const opened: { files: File[]; change(): void }[] = [];
  const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => {
    if (tag !== 'input') return document.createElementNS('http://www.w3.org/1999/xhtml', tag);
    const listeners: Record<string, () => void> = {};
    const input = { files: [] as File[], click: vi.fn(), addEventListener: (e: string, f: () => void) => void (listeners[e] = f), change: () => listeners.change?.() };
    opened.push(input);
    return input;
  }) as unknown as typeof document.createElement);
  return {
    get count() {
      return opened.length;
    },
    choose(f: File) {
      const i = opened[opened.length - 1];
      i.files = [f];
      i.change();
    },
    restore: () => spy.mockRestore(),
  };
}
const last = (label: string) => [...actions].reverse().find((a) => a.label === label)!;
const ORIGINAL = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

function project(id: string): DocProject {
  return {
    version: 2,
    id,
    name: id,
    files: {
      'index.html': `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/style.css"></head><body><main><img src="images/a.png" alt="${id}"><section class="hero"><p>${id}</p></section></main></body></html>`,
      'about.html': `<!DOCTYPE html><html><head><link rel="stylesheet" href="css/style.css"></head><body><main><img src="images/a.png" alt="${id}-about"></main></body></html>`,
      'css/style.css': 'img {\n  max-width: 100%;\n  height: auto;\n}\n',
    },
    assets: { 'images/a.png': ORIGINAL },
    meta: { createdAt: 0, updatedAt: 0 },
  };
}

const st = () => useStudio.getState();
const imgPath = (page = st().page) => [...docOf(st().project!.files[page]).byPath.values()].find((n) => n.tag === 'img')!.path;
const tagPath = (tag: string) => [...docOf(st().project!.files[st().page]).byPath.values()].find((n) => n.tag === tag)!.path;
// 開く（前に開いていたページを覚えているので、いつもトップから始める）
const open = (p: DocProject) => {
  st().closeEditor();
  st().openProject(structuredClone(p));
  if (st().page !== 'index.html') st().setPage('index.html');
};

beforeEach(() => {
  vi.stubGlobal('Image', SlowImage);
  pending = [];
  toasts.length = 0;
  actions.length = 0;
  open(project('A'));
});
afterEach(() => vi.unstubAllGlobals());

describe('読み込み中に別の制作物へ移ったとき', () => {
  it('取り込み：A で始めた画像は、B の素材に入らない', async () => {
    const job = importImages([file()]);
    open(project('B'));
    await release();
    expect(await job).toBeNull();
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']);
    expect(st().project!.name).toBe('B');
    expect(toasts.some((m) => m.includes('制作物や案の切り替えがあった'))).toBe(true);
  });

  it('挿入：B のページに画像が足されない', async () => {
    st().select([tagPath('p')]);
    const before = project('B').files['index.html'];
    const job = insertImages(undefined, [file()]);
    open(project('B'));
    await release();
    await job;
    expect(st().project!.files['index.html']).toBe(before);
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']);
  });

  it('差し替え：B の同じ位置の画像が、A の画像に替わらない（自動保存もされない）', async () => {
    const path = imgPath();
    const job = replaceImage(path, [file()]);
    open(project('B'));
    const saveState = st().saveState;
    await release();
    await job;
    expect(imgPath()).toBe(path); // B にも同じ位置に画像がある
    expect(st().project!.files['index.html']).toBe(project('B').files['index.html']);
    expect(st().project!.assets).toEqual({ 'images/a.png': ORIGINAL });
    expect(st().saveState).toBe(saveState); // 変更がないので保存も起きない
  });

  it('背景：B の素材やスタイルに入らない', async () => {
    const job = setBackground(tagPath('section'), [file()]);
    open(project('B'));
    await release();
    await job;
    expect(st().project!.files).toEqual(project('B').files);
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']);
  });

  it('壊れた素材の選び直し：B の同じ名前の素材を書き換えない', async () => {
    st().setAsset('images/a.png', 'data:image/png;base64,'); // A の素材が壊れている（B の同じ名前の素材は正常）
    const input = { click: vi.fn(), files: [file('a.png')], addEventListener: vi.fn() };
    const create = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'input' ? input : document.createElementNS('http://www.w3.org/1999/xhtml', tag))) as typeof document.createElement);
    const job = refillAsset('images/a.png');
    // ファイルを選んだことにする
    const change = input.addEventListener.mock.calls.find((c) => c[0] === 'change')![1] as () => void;
    change();
    create.mockRestore();
    open(project('B'));
    await release();
    await job;
    expect(st().project!.assets).toEqual({ 'images/a.png': ORIGINAL });
  });
});

describe('同じ制作物を開き直したとき', () => {
  it('開き直す前に始めた取り込み・差し替えの結果は入れない', async () => {
    const path = imgPath();
    const job1 = importImages([file('x.png')]);
    const job2 = replaceImage(path, [file('y.png')]);
    open(project('A'));
    await release();
    await release();
    expect(await job1).toBeNull();
    await job2;
    expect(st().project!.files).toEqual(project('A').files);
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']);
  });
});

describe('同じ制作物の中でページを切り替えたとき', () => {
  it('差し替え：切り替えた先のページの同じ位置の画像を替えない。取り込んだ画像は素材トレイに残す', async () => {
    const path = imgPath();
    const job = replaceImage(path, [file()]);
    st().setPage('about.html');
    expect(imgPath()).toBe(path); // about.html にも同じ位置に画像がある
    await release();
    await job;
    expect(st().project!.files).toEqual(project('A').files);
    expect(Object.keys(st().project!.assets).sort()).toEqual(['images/a.png', 'images/new.png']);
    expect(toasts.some((m) => m.includes('画像置き場に入れました'))).toBe(true);
  });

  it('挿入：切り替えた先のページに足さない', async () => {
    st().select([imgPath()]); // 切り替え先（about.html）にも同じ位置に画像がある
    const job = insertImages(undefined, [file()]);
    st().setPage('about.html');
    await release();
    await job;
    expect(st().project!.files).toEqual(project('A').files);
  });

  it('同じページでも、読み込み中にページの中身が変わったら置かない（別の要素を指してしまうため）', async () => {
    const path = imgPath();
    const job = replaceImage(path, [file()]);
    const html = st().project!.files['index.html'].replace('<main>', '<main><img src="images/a.png" alt="先頭に足した">');
    st().applyFiles({ 'index.html': html }, { origin: 'code' });
    await release();
    await job;
    expect(st().project!.files['index.html']).toBe(html);
  });
});

describe('移らなければ、これまでどおり反映する', () => {
  it('差し替え', async () => {
    const path = imgPath();
    const job = replaceImage(path, [file()]);
    await release();
    await job;
    expect(st().project!.files['index.html']).toContain('<img src="images/new.png" alt="A">');
    expect(Object.keys(st().project!.assets).sort()).toEqual(['images/a.png', 'images/new.png']);
  });

  it('挿入', async () => {
    st().select([tagPath('p')]);
    const job = insertImages(undefined, [file()]);
    await release();
    await job;
    expect(st().project!.files['index.html']).toMatch(/<p>A<\/p>\s*<img src="images\/new\.png"/);
  });

  it('壊れた素材の選び直し（同じ形式だけ受け付ける）', async () => {
    st().setAsset('images/a.png', 'data:image/png;base64,');
    const pick = (f: File) => {
      const input = { click: vi.fn(), files: [f], addEventListener: vi.fn() };
      const create = vi.spyOn(document, 'createElement').mockImplementation(((tag: string) => (tag === 'input' ? input : document.createElementNS('http://www.w3.org/1999/xhtml', tag))) as typeof document.createElement);
      return {
        choose() {
          (input.addEventListener.mock.calls.find((c) => c[0] === 'change')![1] as () => void)();
          create.mockRestore();
        },
      };
    };
    let p = pick(fake(JPEG, 'photo.jpg', 'image/jpeg'));
    let job = refillAsset('images/a.png');
    p.choose();
    await release();
    await job;
    expect(st().project!.assets['images/a.png']).toBe('data:image/png;base64,'); // 形式が違うので入れ替えない
    expect(toasts.some((m) => m.includes('元と同じ形式（PNG）'))).toBe(true);
    p = pick(file('fixed.png'));
    job = refillAsset('images/a.png');
    p.choose();
    await release();
    await job;
    expect(st().project!.assets['images/a.png']).toMatch(/^data:image\/png;base64,iVBOR/);
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']); // 名前はそのまま
    expect(st().project!.files).toEqual(project('A').files); // 参照もそのまま
    expect(st().past.length).toBe(0); // 素材は元に戻す履歴に入れない
  });
});

describe('通知のボタンからやり直すとき', () => {
  it('修復：A で失敗した「選び直す」を B で押しても、B の同じ名前の正常な画像を書き換えない', async () => {
    st().setAsset('images/a.png', 'data:image/png;base64,');
    const pk = picker();
    const job = refillAsset('images/a.png');
    pk.choose(fake(JPEG, 'photo.jpg', 'image/jpeg')); // 形式が違うので失敗し、「選び直す」が出る
    await release();
    await job;
    expect(last('選び直す')).toBeTruthy();
    open(project('B'));
    const opened = pk.count;
    last('選び直す').run();
    await release();
    expect(pk.count).toBe(opened); // ファイルを選ぶ画面も開かない
    expect(st().project!.assets).toEqual({ 'images/a.png': ORIGINAL });
    expect(toasts.at(-1)).toContain('前の操作の続きは行えません');
    pk.restore();
  });

  it('修復：同じ制作物でも、もう直っている素材は上書きしない', async () => {
    st().setAsset('images/a.png', 'data:image/png;base64,');
    const pk = picker();
    let job = refillAsset('images/a.png');
    pk.choose(garbage());
    await release();
    await job;
    const retry = last('選び直す');
    st().setAsset('images/a.png', ORIGINAL); // ほかの方法で直した
    const before = pk.count;
    retry.run();
    if (pk.count > before) pk.choose(file('other.png')); // 選ぶ画面が開いてしまったら、別の画像を選ぶ
    await release();
    expect(pk.count).toBe(before);
    expect(st().project!.assets['images/a.png']).toBe(ORIGINAL);
    // 壊れたままなら、同じ制作物ではやり直せる
    st().setAsset('images/a.png', 'data:image/png;base64,');
    job = refillAsset('images/a.png');
    pk.choose(garbage());
    await release();
    await job;
    const opened = pk.count;
    last('選び直す').run();
    expect(pk.count).toBe(opened + 1);
    pk.restore();
  });

  it('挿入：読み込みに失敗した「選び直す」を、ページを切り替えた後に押しても何もしない', async () => {
    st().select([imgPath()]);
    const pk = picker();
    const job = insertImages();
    pk.choose(garbage());
    await release();
    await job;
    st().setPage('about.html');
    const opened = pk.count;
    last('選び直す').run();
    expect(pk.count).toBe(opened);
    expect(st().project!.files).toEqual(project('A').files);
    pk.restore();
  });

  it('差し替え：ページの中身が変わった後に押しても何もしない。変わっていなければやり直せる', async () => {
    const path = imgPath();
    const pk = picker();
    let job = replaceImage(path);
    pk.choose(garbage());
    await release();
    await job;
    const opened = pk.count;
    last('選び直す').run(); // 変わっていない → 選ぶ画面が開く
    expect(pk.count).toBe(opened + 1);
    pk.choose(garbage());
    await release();
    job = replaceImage(path);
    pk.choose(garbage());
    await release();
    await job;
    const html = st().project!.files['index.html'].replace('<main>', '<main><img src="images/a.png" alt="先頭">');
    st().applyFiles({ 'index.html': html }, { origin: 'code' });
    const n = pk.count;
    last('選び直す').run();
    expect(pk.count).toBe(n);
    expect(st().project!.files['index.html']).toBe(html);
    pk.restore();
  });

  it('背景：別の制作物に移った後に押しても何もしない', async () => {
    const pk = picker();
    const job = setBackground(tagPath('section'));
    pk.choose(garbage());
    await release();
    await job;
    open(project('B'));
    const opened = pk.count;
    last('選び直す').run();
    expect(pk.count).toBe(opened);
    expect(st().project!.files).toEqual(project('B').files);
    pk.restore();
  });

  it('同じ制作物を開き直した後も何もしない', async () => {
    const pk = picker();
    const job = replaceImage(imgPath());
    pk.choose(garbage());
    await release();
    await job;
    open(project('A'));
    const opened = pk.count;
    last('選び直す').run();
    expect(pk.count).toBe(opened);
    pk.restore();
  });
});

describe('画像の形式は中身で判断する', () => {
  it('修復：名前が .png でも中身が GIF・JPEG なら使わない', async () => {
    st().setAsset('images/a.png', 'data:image/png;base64,');
    const pk = picker();
    for (const f of [fake(GIF, 'fixed.png', 'image/png'), fake(JPEG, 'fixed.png', 'image/png')]) {
      const job = refillAsset('images/a.png');
      pk.choose(f);
      await release();
      await job;
      expect(st().project!.assets['images/a.png']).toBe('data:image/png;base64,');
    }
    expect(toasts.filter((m) => m.includes('元と同じ形式（PNG）')).length).toBe(2);
    pk.restore();
  });

  it('修復：.jpg の素材は、中身が JPEG なら .jpeg の名前のファイルでも直せる', async () => {
    st().setAsset('images/b.jpg', 'data:image/jpeg;base64,');
    const pk = picker();
    const job = refillAsset('images/b.jpg');
    pk.choose(fake(JPEG, 'photo.jpeg', 'image/jpeg'));
    await release();
    await job;
    expect(st().project!.assets['images/b.jpg']).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    pk.restore();
  });

  it('取り込み：名前と中身が違うときは、中身の形式で登録する（拡張子と中身をそろえる）', async () => {
    const job = importImages([fake(JPEG, 'photo.png', 'image/png')]);
    await release();
    expect(await job).toEqual(['images/photo.jpg']);
    expect(st().project!.assets['images/photo.jpg']).toMatch(/^data:image\/jpeg;base64,/);
  });

  it('取り込み：中身が画像でないものは入れない', async () => {
    const job = importImages([garbage('fake.png')]);
    await release();
    expect(await job).toEqual([]);
    expect(Object.keys(st().project!.assets)).toEqual(['images/a.png']);
    expect(toasts.at(-1)).toContain('使える画像の形式ではありません');
  });
});
