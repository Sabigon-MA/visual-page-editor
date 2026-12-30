// @vitest-environment jsdom
// Map の作業情報（DocMeta.map）と、Editor と共通の元に戻す／やり直す・保存・控え・書き出しの安全性を確かめる
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import type { DocProject } from '../../doc/types';

const put = vi.fn(async (_p: DocProject) => {});
vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: (p: DocProject) => put(p),
  logActivity: vi.fn(),
}));
// 書き出しの前の確かめ（DH-11）：保存先には履歴のない正常な制作物がある（この環境には IndexedDB がない）
vi.mock('../../history/historyDB', async (orig) => ({
  ...(await orig<typeof import('../../history/historyDB')>()),
  loadHeadAndWork: vi.fn(async () => ({ exists: true, head: { kind: 'none' }, work: undefined })),
}));
vi.mock('../common/Toast', () => ({ toast: Object.assign(vi.fn(), { ok: vi.fn(), warn: vi.fn(), info: vi.fn() }), useToast: { getState: () => ({ hide: vi.fn(), checkAction: vi.fn() }) } }));
// 確認の画面：テストごとに答えを決める
const answers: { prompt: (string | null)[]; choice: string[] } = { prompt: [], choice: [] };
vi.mock('../Dialog/confirm', () => ({
  promptDialog: vi.fn(async () => answers.prompt.shift() ?? null),
  choiceDialog: vi.fn(async () => answers.choice.shift() ?? 'cancel'),
  confirmDialog: vi.fn(async () => true),
}));
const saved: Blob[] = [];
vi.mock('file-saver', () => ({ saveAs: (b: Blob) => void saved.push(b) }));

const { useStudio, projectSaves } = await import('../../store/studio');
const { readMap, emptyMap } = await import('../../doc/map');
const { addPage, deletePage, renamePage, exportBackup, exportZip, duplicatePage } = await import('./actions');

const st = () => useStudio.getState();
const html = (title: string, body = '') => `<!DOCTYPE html><html><head><title>${title}</title><link rel="stylesheet" href="css/style.css"></head><body>${body}</body></html>`;

function project(meta: Partial<DocProject['meta']> = {}): DocProject {
  return {
    version: 2,
    id: `t-${Math.random()}`,
    name: 'テスト',
    files: {
      'index.html': html('トップ', '<a href="rooms.html?plan=summer#price">客室</a><a href="about.html">宿</a>'),
      'about.html': html('宿について', '<a href="./rooms.html">客室</a>'),
      'rooms.html': html('客室', '<a href="index.html">戻る</a>'),
      'css/style.css': 'body{}',
    },
    assets: {},
    meta: { createdAt: 1, updatedAt: 1, ...meta },
  };
}
const mapOf = () => readMap(st().project!.meta.map).data;
// Map を一度編集した状態（配置・親子・グループ）にする
function seedMap() {
  st().applyMap({ ...emptyMap(), pos: { 'index.html': { x: 0, y: 0 }, 'about.html': { x: 300, y: 0 }, 'rooms.html': { x: 600, y: 0 } }, parent: { 'rooms.html': 'about.html' }, groups: [{ id: 'g1', name: '案内', members: ['about.html', 'rooms.html'] }] }, { label: 'テスト' });
}
async function zipOf(b: Blob) {
  return unzipSync(new Uint8Array(await b.arrayBuffer()));
}

beforeEach(() => {
  put.mockReset();
  put.mockImplementation(async () => {});
  saved.length = 0;
  answers.prompt = [];
  answers.choice = [];
  localStorage.clear();
  st().openProject(project());
});

describe('Map を開いただけでは制作物を変えない', () => {
  it('Map 情報のない制作物を開いて Map に切り替えても、meta.map は作られず保存もしない', async () => {
    st().setWorkspace('map');
    expect(st().project!.meta.map).toBeUndefined();
    expect(projectSaves.dirty(st().saveSession)).toBe(false);
  });
});

describe('Editor と共通の 1 本の履歴', () => {
  it('Map の編集を元に戻す・やり直す。どちらの画面の操作かを覚える', () => {
    st().setWorkspace('map');
    seedMap();
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
    st().setWorkspace('editor');
    st().undo();
    expect(st().project!.meta.map).toBeUndefined();
    expect(st().historyNote).toMatchObject({ dir: 'undo', label: 'テスト', ws: 'map' });
    st().redo();
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
  });
  it('Map の操作は Editor の編集履歴を壊さない（ファイルの変更を挟んでも順番どおりに戻る）', () => {
    st().applyFiles({ 'about.html': html('宿の歩み') }, { origin: 'code' });
    st().setWorkspace('map');
    seedMap();
    st().undo();
    expect(st().project!.files['about.html']).toContain('宿の歩み');
    expect(st().project!.meta.map).toBeUndefined();
    st().undo();
    expect(st().project!.files['about.html']).toContain('宿について');
  });
  it('自動整列を元に戻すと、整列の前の表示位置と倍率も知らせる', () => {
    seedMap();
    st().applyMap(emptyMap(), { label: '自動整列', view: { x: 5, y: 6, z: 0.5 } });
    st().undo();
    expect(st().historyNote!.view).toEqual({ x: 5, y: 6, z: 0.5 });
  });
  it('新しい版の Map 情報は書き換えない', () => {
    st().openProject(project({ map: { v: 99, secret: 1 } }));
    st().applyMap(emptyMap(), { label: 'x' });
    expect(st().project!.meta.map).toEqual({ v: 99, secret: 1 });
  });
});

describe('ページの改名', () => {
  it('ファイル名・リンク（?・# を残す）・Map 情報・並び順を 1 回の変更にし、1 回で元に戻せる', async () => {
    st().openProject(project({ pageOrder: ['index.html', 'rooms.html', 'about.html'] }));
    seedMap();
    const before = st().past.length;
    answers.prompt = ['suites.html'];
    await renamePage('rooms.html');
    const p = st().project!;
    expect(st().past.length).toBe(before + 1);
    expect(p.files['rooms.html']).toBeUndefined();
    expect(p.files['index.html']).toContain('href="suites.html?plan=summer#price"');
    expect(p.files['about.html']).toContain('href="./suites.html"');
    expect(mapOf().pos['suites.html']).toEqual({ x: 600, y: 0 });
    expect(mapOf().parent['suites.html']).toBe('about.html');
    expect(mapOf().groups[0].members).toContain('suites.html');
    expect(p.meta.pageOrder).toEqual(['index.html', 'suites.html', 'about.html']);
    st().undo();
    const q = st().project!;
    expect(q.files['rooms.html']).toBeDefined();
    expect(q.files['suites.html']).toBeUndefined();
    expect(q.files['index.html']).toContain('href="rooms.html?plan=summer#price"');
    expect(mapOf().pos['rooms.html']).toEqual({ x: 600, y: 0 });
    expect(q.meta.pageOrder).toEqual(['index.html', 'rooms.html', 'about.html']);
  });
  it('別のフォルダへの移動はしない（安全に書き換えられないため）', async () => {
    answers.prompt = ['sub/rooms.html'];
    await renamePage('rooms.html');
    expect(st().project!.files['rooms.html']).toBeDefined();
    expect(st().project!.files['sub/rooms.html']).toBeUndefined();
  });
});

describe('ページの削除・追加・複製', () => {
  it('削除すると Map 情報も外れ、元に戻すと配置・所属・親子が戻る', async () => {
    seedMap();
    answers.choice = ['ok'];
    await deletePage('rooms.html');
    expect(st().project!.files['rooms.html']).toBeUndefined();
    expect(mapOf().pos['rooms.html']).toBeUndefined();
    expect(mapOf().groups[0].members).toEqual(['about.html']);
    st().undo();
    expect(mapOf().pos['rooms.html']).toEqual({ x: 600, y: 0 });
    expect(mapOf().parent['rooms.html']).toBe('about.html');
    expect(mapOf().groups[0].members).toEqual(['about.html', 'rooms.html']);
  });
  it('削除したページと同じ名前で作り直しても、前の配置や所属は混ざらない', async () => {
    seedMap();
    answers.choice = ['ok'];
    await deletePage('rooms.html');
    answers.prompt = ['rooms'];
    const f = await addPage();
    expect(f).toBe('rooms.html');
    expect(mapOf().pos['rooms.html']).toBeUndefined();
    expect(mapOf().parent['rooms.html']).toBeUndefined();
    expect(mapOf().groups.flatMap((g) => g.members)).not.toContain('rooms.html');
  });
  it('古いデータに残っていた同じ名前の情報も、新しく作ったときに外す', async () => {
    st().openProject(project({ map: { v: 1, pos: { 'news.html': { x: 9, y: 9 } }, parent: { 'news.html': 'index.html' } } }));
    answers.prompt = ['news'];
    await addPage();
    expect(mapOf().pos['news.html']).toBeUndefined();
    expect(mapOf().parent['news.html']).toBeUndefined();
  });
  it('ページの追加は、ファイルと並び順を 1 回で元に戻せる', async () => {
    st().openProject(project({ pageOrder: ['index.html', 'about.html', 'rooms.html'] }));
    answers.prompt = ['news'];
    await addPage();
    expect(st().project!.meta.pageOrder).toEqual(['index.html', 'about.html', 'rooms.html', 'news.html']);
    st().undo();
    expect(st().project!.files['news.html']).toBeUndefined();
    expect(st().project!.meta.pageOrder).toEqual(['index.html', 'about.html', 'rooms.html']);
  });
  it('Map から追加したページは、指定した場所に置き、ファイルと一緒に 1 回で元に戻せる', async () => {
    seedMap();
    answers.prompt = ['news'];
    const f = await addPage({ at: (file) => (m) => ({ ...m, pos: { ...m.pos, [file]: { x: 40, y: 260 } } }), mapBase: mapOf() });
    expect(f).toBe('news.html');
    expect(mapOf().pos['news.html']).toEqual({ x: 40, y: 260 });
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
    st().undo();
    expect(st().project!.files['news.html']).toBeUndefined();
    expect(mapOf().pos['news.html']).toBeUndefined();
  });
  it('複製は元のページの隣・同じグループに置く', async () => {
    seedMap();
    const f = await duplicatePage('about.html');
    expect(mapOf().pos[f]).toEqual({ x: 332, y: 32 });
    expect(mapOf().groups[0].members).toContain(f);
  });
});

describe('保存の失敗・控え・書き出し', () => {
  it('保存に失敗しても Map の作業内容は消えず、控えに最新の内容が入る', async () => {
    put.mockImplementation(async () => {
      throw new Error('disk full');
    });
    seedMap();
    st().applyFiles({ 'about.html': html('最新の見出し') }, { origin: 'code' });
    expect(await projectSaves.flush(st().saveSession)).toBe(false);
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
    exportBackup();
    const z = await zipOf(saved[0]);
    expect(strFromU8(z['about.html'])).toContain('最新の見出し');
    const rec = JSON.parse(strFromU8(z['_pageedit-recovery/recovery.json']));
    expect(rec).toMatchObject({ format: 'pageedit-recovery', version: 1, pageOrder: ['index.html', 'about.html', 'rooms.html'] });
    expect(rec.map.pos['about.html']).toEqual({ x: 300, y: 0 });
    expect(rec.map.groups[0].name).toBe('案内');
  });
  it('復旧用の情報は、サイトのファイルと名前がぶつからない場所に置く', async () => {
    st().openProject({ ...project(), files: { ...project().files, '_pageedit-recovery/recovery.json': '{"site":true}' } });
    exportBackup();
    const z = await zipOf(saved[0]);
    expect(strFromU8(z['_pageedit-recovery/recovery.json'])).toBe('{"site":true}');
    expect(JSON.parse(strFromU8(z['_pageedit-recovery-2/recovery.json'])).format).toBe('pageedit-recovery');
  });
  it('編集用バックアップを書き出して読み込むと、ファイル・素材・ページの並び・Map・改名前の名前・作成日時が戻る', async () => {
    const { readBackup } = await import('../../doc/backup');
    const img = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    st().openProject(project({ createdAt: 4242 }));
    st().applyFiles({ 'about.html': html('宿について', '<img src="images/a.png">') }, { origin: 'code' });
    // 改名前の名前は、開いたときに不要なら整理されるので、開いたあとで入れる
    useStudio.setState({ project: { ...st().project!, assets: { 'images/a.png': img }, meta: { ...st().project!.meta, retiredAssets: { 'images/old.png': 'images/a.png' } } } });
    seedMap();
    exportBackup('backup');
    const bytes = new Uint8Array(await saved[0].arrayBuffer());
    const r = readBackup(bytes);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = st().project!;
    expect(r.content.files).toEqual(p.files);
    expect(r.content.assets).toEqual(p.assets);
    expect(r.content.meta.pageOrder).toEqual(['index.html', 'about.html', 'rooms.html']);
    expect(r.content.meta.retiredAssets).toEqual({ 'images/old.png': 'images/a.png' });
    expect(r.content.meta.createdAt).toBe(4242);
    expect(readMap(r.content.meta.map).data.pos['about.html']).toEqual({ x: 300, y: 0 });
    expect(r.content.missing).toEqual([]);
  });
  it('通常のサイトの書き出しには Map 情報を入れない', async () => {
    seedMap();
    await exportZip();
    const z = await zipOf(saved[0]);
    expect(Object.keys(z).sort()).toEqual(['about.html', 'css/style.css', 'index.html', 'rooms.html']);
    for (const f of Object.values(z)) expect(strFromU8(f)).not.toContain('案内');
  });
});
