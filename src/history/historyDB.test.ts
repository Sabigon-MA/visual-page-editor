// 保存地点の書き込みを、メモリーの IndexedDB で実際の処理のまま確かめる（段階 6-4.1 の安全性の修正）
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { installMemoryIdb, type MemoryDatabase } from '../store/memoryIdb';
import type { DocProject } from '../doc/types';

let mem: MemoryDatabase;
beforeAll(() => {
  mem = installMemoryIdb();
});
const storage = () => import('../store/docStorage');
const hdb = () => import('./historyDB');
const snap = () => import('./snapshot');

const IMG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
function project(over: Partial<DocProject> = {}): DocProject {
  return { version: 2, id: 'p1', name: 'テスト', files: { 'index.html': '<h1>a</h1><img src="images/a.png">' }, assets: { 'images/a.png': IMG }, meta: { createdAt: 1, updatedAt: 100 }, ...over } as DocProject;
}

async function seed(p = project()) {
  const { putProject } = await storage();
  await putProject(p);
  return p;
}
async function firstPoint(p: DocProject, name = '最初') {
  const { writePoint } = await hdb();
  const { prepareSnapshot } = await snap();
  return writePoint({ projectId: p.id, stamp: p.meta.updatedAt, expectRev: null, prepared: await prepareSnapshot(p), draft: { name, memo: '', page: 'index.html', planName: 'メインの案' }, pointId: 'pt_1', now: 1000 });
}

beforeEach(() => {
  if (mem) for (const s of mem.stores.values()) s.rows.clear();
});

describe('保存地点の名前・メモの競合（①）', () => {
  it('ほかのタブで変えたメモを、古いメモで上書きしない', async () => {
    const p = await seed();
    await firstPoint(p);
    const { writePointText, loadHead } = await hdb();
    const start = { name: '最初', memo: '' }; // タブ A・B が編集を始めたときの値
    await writePointText(p.id, 'pt_1', { name: '最初', memo: 'A のメモ' }, start); // タブ A
    await expect(writePointText(p.id, 'pt_1', { name: 'B の名前', memo: '' }, start)).rejects.toMatchObject({ why: 'textChanged' }); // タブ B
    const r = await loadHead(p.id);
    expect(r.kind === 'ok' && r.head.points[0]).toMatchObject({ name: '最初', memo: 'A のメモ' });
  });

  it('競合のときは最新の名前とメモを返す。最新と照らして押し直せば変えられる', async () => {
    const p = await seed();
    await firstPoint(p);
    const { writePointText } = await hdb();
    await writePointText(p.id, 'pt_1', { name: '最初', memo: 'A のメモ' }, { name: '最初', memo: '' });
    const err = await writePointText(p.id, 'pt_1', { name: 'B', memo: '' }, { name: '最初', memo: '' }).catch((e) => e);
    expect(err.latest).toEqual({ name: '最初', memo: 'A のメモ' });
    const head = await writePointText(p.id, 'pt_1', { name: 'B', memo: 'A のメモ' }, err.latest);
    expect(head.points[0]).toMatchObject({ name: 'B', memo: 'A のメモ' });
  });

  it('ほかの地点が足されただけなら、名前とメモを変えられる。本体・指紋・素材は変わらない', async () => {
    const p = await seed();
    const h1 = await firstPoint(p);
    const { writePoint, writePointText } = await hdb();
    const { prepareSnapshot } = await snap();
    await writePoint({ projectId: p.id, stamp: 100, expectRev: h1.rev, prepared: await prepareSnapshot(p), draft: { name: '2', memo: '', page: 'index.html' }, pointId: 'pt_2', now: 2000 });
    const before = structuredClone([...mem.raw('points').values(), ...mem.raw('blobs').values()]);
    const head = await writePointText(p.id, 'pt_1', { name: '初稿', memo: 'メモ' }, { name: '最初', memo: '' });
    expect(head.points[0]).toMatchObject({ name: '初稿', memo: 'メモ', fp: h1.points[0].fp });
    expect([...mem.raw('points').values(), ...mem.raw('blobs').values()]).toEqual(before);
  });
});

describe('ホームからの削除の競合（②）', () => {
  it('確認のあいだに最初の地点が保存されたら、削除しない', async () => {
    const p = await seed();
    const { readDeleteState, deleteProject, getProject } = await storage();
    const seen = await readDeleteState(p.id); // タブ A：確認画面を開いた（履歴なし）
    expect(seen.history).toBe(false);
    await firstPoint(p); // タブ B：最初の地点
    await expect(deleteProject(p.id, seen)).rejects.toMatchObject({ name: 'DeleteChangedError' });
    expect(await getProject(p.id)).toBeTruthy();
    expect(mem.raw('histories').size).toBe(1);
    expect(mem.raw('points').size).toBe(1);
  });

  it('確認のあいだに制作物が保存されたら、削除しない', async () => {
    const p = await seed();
    const { readDeleteState, deleteProject, putProject } = await storage();
    const seen = await readDeleteState(p.id);
    await putProject({ ...p, meta: { ...p.meta, updatedAt: 200 } });
    const err = await deleteProject(p.id, seen).catch((e) => e);
    expect(err.name).toBe('DeleteChangedError');
    expect(err.latest.stamp).toBe(200);
  });

  it('変わっていなければ、制作物と履歴をまとめて消す（ほかの制作物は残す）', async () => {
    const p = await seed();
    await seed(project({ id: 'p2' }));
    await firstPoint(p);
    const { readDeleteState, deleteProject, listProjects } = await storage();
    const seen = await readDeleteState(p.id);
    expect(seen.history).toBe(true);
    await deleteProject(p.id, seen);
    expect((await listProjects()).map((x) => x.id)).toEqual(['p2']);
    for (const s of ['histories', 'points', 'works', 'blobs']) expect(mem.raw(s).size).toBe(0);
  });

  it('履歴の head がなくても、地点や素材が残っていれば「履歴あり」とみなす', async () => {
    const p = await seed();
    await firstPoint(p);
    mem.raw('histories').clear();
    const { readDeleteState } = await storage();
    expect((await readDeleteState(p.id)).history).toBe(true);
  });
});

describe('壊れた共有素材の再利用（③）', () => {
  it('blobs の中身が壊れていたら、新しい地点を保存しない（成功にしない）', async () => {
    const p = await seed();
    const h1 = await firstPoint(p);
    for (const r of mem.raw('blobs').values()) (r.value as { data: string }).data = 'data:image/png;base64,@@壊れた';
    const beforePoints = structuredClone([...mem.raw('points').values()]);
    const beforeBlobs = structuredClone([...mem.raw('blobs').values()]);
    const { writePoint, loadHead } = await hdb();
    const { prepareSnapshot } = await snap();
    const err = await writePoint({ projectId: p.id, stamp: 100, expectRev: h1.rev, prepared: await prepareSnapshot(p), draft: { name: '2', memo: '', page: 'index.html' }, pointId: 'pt_2', now: 2000 }).catch((e) => e);
    expect(err.why).toBe('damagedBlob');
    expect(err.message).toContain('images/a.png');
    expect([...mem.raw('points').values()]).toEqual(beforePoints); // 地点は足さない
    expect([...mem.raw('blobs').values()]).toEqual(beforeBlobs); // 壊れた素材を勝手に書き換えない
    const r = await loadHead(p.id);
    expect(r.kind === 'ok' && r.head.points.length).toBe(1);
  });

  it('正常な素材は、重複して保存しない', async () => {
    const p = await seed(project({ assets: { 'images/a.png': IMG, 'images/b.png': IMG } }));
    const h1 = await firstPoint(p);
    const { writePoint } = await hdb();
    const { prepareSnapshot } = await snap();
    await writePoint({ projectId: p.id, stamp: 100, expectRev: h1.rev, prepared: await prepareSnapshot(p), draft: { name: '2', memo: '', page: 'index.html' }, pointId: 'pt_2', now: 2000 });
    expect(mem.raw('blobs').size).toBe(1);
    expect(mem.raw('points').size).toBe(2);
  });
});

describe('地点の中身は 1 つの時点のもの', () => {
  it('準備の途中で制作物が書き換わっても、ファイル・素材・Map は準備を始めた時点のまま', async () => {
    const { prepareSnapshot, fingerprint } = await snap();
    const p = project({ meta: { createdAt: 1, updatedAt: 100, map: { v: 1, memo: 'はじめ' } } as DocProject['meta'] });
    const before = await prepareSnapshot(structuredClone(p));
    const job = prepareSnapshot(p);
    // 準備の途中（hash を計算している間）に、同じ物を直接書き換える（念のため。ストアは書き換えずに新しい物を作る）
    await Promise.resolve();
    p.files['index.html'] = '<h1>あと</h1>';
    p.assets['images/a.png'] = 'data:image/png;base64,AAAA';
    (p.meta as { map: { memo: string } }).map.memo = 'あと';
    const got = await job;
    expect(got.fp).toBe(before.fp);
    expect(got.state).toEqual(before.state);
    expect(await fingerprint(got.state)).toBe(got.fp);
  });
});
