// Design History の保存データ（変換・指紋・hash・head）のテスト（テスト計画 4-01〜4-07）
import { describe, expect, it } from 'vitest';
import type { DocProject } from '../doc/types';
import { assetHash } from './hash';
import { addPoint, createHead, editPointText, pointsOf, readHead } from './head';
import { checkBody, fingerprint, packFiles, prepareSnapshot, snapMeta, stableStringify, unpackFiles, viewProject } from './snapshot';
import { HISTORY_VERSION, type PointBody, type PointInfo } from './types';

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const JPG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA=';

const project = (over: Partial<DocProject> = {}): DocProject => ({
  version: 2,
  id: 'p1',
  name: '凪の庭',
  files: { 'index.html': '<!doctype html><title>ホーム</title><img src="images/a.png">', 'about.html': '<title>案内</title>', 'css/style.css': 'body{color:red}' },
  assets: { 'images/a.png': PNG, 'images/b.jpg': JPG },
  meta: { createdAt: 1, updatedAt: 2, lastPage: 'about.html', pageOrder: ['index.html', 'about.html'], retiredAssets: { 'images/old.png': 'images/a.png' }, map: { v: 1, pos: { 'index.html': { x: 1, y: 2 } } }, future: { x: 1 } } as DocProject['meta'],
  ...over,
});

const bodyOf = async (p: DocProject): Promise<{ body: PointBody; fp: string }> => {
  const x = await prepareSnapshot(p);
  return { fp: x.fp, body: { v: HISTORY_VERSION, projectId: p.id, id: 'pt_1', fp: x.fp, enc: 'deflate-json', files: x.packed, assets: x.state.assets, meta: x.state.meta } };
};

describe('地点の中身の変換（4-01）', () => {
  it('ファイル・素材・並び順・Map・改名前の名前・知らない項目が戻る。日時と最後に見たページは入らない', async () => {
    const p = project();
    const { body, fp } = await bodyOf(p);
    expect(body.meta).toEqual({ pageOrder: ['index.html', 'about.html'], retiredAssets: { 'images/old.png': 'images/a.png' }, map: { v: 1, pos: { 'index.html': { x: 1, y: 2 } } }, future: { x: 1 } });
    expect('createdAt' in body.meta || 'updatedAt' in body.meta || 'lastPage' in body.meta).toBe(false);
    const r = await checkBody(structuredClone(body), fp);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.files).toEqual(p.files);
    const data = new Map([[await assetHash(PNG), PNG], [await assetHash(JPG), JPG]]);
    const v = viewProject(p, r.state, data);
    expect(v.missing).toEqual([]);
    expect(v.project.assets).toEqual(p.assets);
  });

  it('同じ中身の素材は 1 つの hash になる（blobs は 1 つ）', async () => {
    const x = await prepareSnapshot(project({ assets: { 'images/a.png': PNG, 'images/copy.png': PNG } }));
    expect(x.blobs.size).toBe(1);
    expect(x.state.assets['images/a.png']).toBe(x.state.assets['images/copy.png']);
  });

  it('素材が見つからないときは、その名前を missing に返す', async () => {
    const { body, fp } = await bodyOf(project());
    const r = await checkBody(body, fp);
    if (!r.ok) throw new Error(r.reason);
    const v = viewProject(project(), r.state, new Map([[await assetHash(PNG), PNG]]));
    expect(v.missing).toEqual(['images/b.jpg']);
  });
});

describe('指紋（4-02）', () => {
  it('同じ中身なら同じ。キーの順が違っても同じ', async () => {
    const a = await prepareSnapshot(project());
    const p2 = project();
    const files = Object.fromEntries(Object.entries(p2.files).reverse());
    const b = await prepareSnapshot({ ...p2, files, meta: { ...p2.meta, updatedAt: 999, lastPage: 'index.html' } });
    expect(b.fp).toBe(a.fp);
    expect(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe('{"a":[1,{"c":3,"d":2}],"b":1}');
  });

  it('ファイル 1 文字・素材の対応 1 つ・Map の 1 項目が違えば違う', async () => {
    const base = (await prepareSnapshot(project())).fp;
    const p = project();
    expect((await prepareSnapshot({ ...p, files: { ...p.files, 'css/style.css': 'body{color:blue}' } })).fp).not.toBe(base);
    expect((await prepareSnapshot({ ...p, assets: { ...p.assets, 'images/a.png': JPG } })).fp).not.toBe(base);
    expect((await prepareSnapshot({ ...p, meta: { ...p.meta, map: { v: 1, pos: {} } } })).fp).not.toBe(base);
  });
});

describe('壊れの検出（4-03）', () => {
  it('圧縮したファイルを壊すと見つかる', async () => {
    const { body, fp } = await bodyOf(project());
    const broken = new Uint8Array(body.files);
    broken[Math.floor(broken.length / 2)] ^= 0xff;
    const r = await checkBody({ ...body, files: broken }, fp);
    expect(r.ok).toBe(false);
  });

  it('素材の対応を書き換えると、指紋が合わない', async () => {
    const { body, fp } = await bodyOf(project());
    const r = await checkBody({ ...body, assets: { ...body.assets, 'images/a.png': body.assets['images/b.jpg'] } }, fp);
    expect(r.ok).toBe(false);
  });

  it('新しい版の本体は読まない', async () => {
    const { body, fp } = await bodyOf(project());
    const r = await checkBody({ ...body, v: HISTORY_VERSION + 1 }, fp);
    expect(r.ok).toBe(false);
  });

  it('壊れた圧縮データ・文字でないファイルは null', () => {
    expect(unpackFiles(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(unpackFiles(packFiles({ a: 'x' }))).toEqual({ a: 'x' });
  });
});

describe('素材の hash（4-04）', () => {
  it('同じ data URL は同じ値。壊れた data URL も hash にでき、そのままの文字で残る', async () => {
    expect(await assetHash(PNG)).toBe(await assetHash(`${PNG}`));
    expect(await assetHash(PNG)).not.toBe(await assetHash(JPG));
    const bad = 'data:image/png;base64,@@@';
    const x = await prepareSnapshot(project({ assets: { 'images/bad.png': bad } }));
    expect([...x.blobs.values()]).toEqual([bad]);
    expect((await assetHash(bad)).startsWith('sha256-')).toBe(true);
  });
});

const point = (id: string, t: number): Omit<PointInfo, 'planId' | 'parentId'> => ({ id, kind: 'normal', name: id, memo: '', createdAt: t, page: 'index.html', fp: `fp-${id}`, size: { text: 1, pages: 1, assets: 0, assetBytes: 0 } });

describe('履歴の一覧（4-05〜4-07）', () => {
  it('最初の地点で案ができ、メイン＝編集中。2 つ目の親は 1 つ目', () => {
    const h1 = createHead('p1', '  ', point('pt_a', 10), 10);
    expect(h1.plans).toHaveLength(1);
    expect(h1.plans[0].name).toBe('デザイン案 1');
    expect(h1.mainPlanId).toBe(h1.editingPlanId);
    expect(h1.points[0].parentId).toBeNull();
    expect(h1.plans[0].basePointId).toBe('pt_a');
    const h2 = addPoint(h1, point('pt_b', 20), 20);
    expect(h2.rev).toBe(h1.rev + 1);
    expect(h2.points[1].parentId).toBe('pt_a');
    expect(h2.plans[0].basePointId).toBe('pt_b');
    expect(pointsOf(h2, h2.editingPlanId).map((p) => p.id)).toEqual(['pt_a', 'pt_b']);
    expect(readHead(structuredClone(h2)).kind).toBe('ok');
  });

  it('名前とメモの変更で、指紋・日時・中身の情報は変わらない（4-06）', () => {
    const h1 = createHead('p1', '海の案', point('pt_a', 10), 10);
    const h2 = editPointText(h1, 'pt_a', { name: '初稿', memo: 'メモ' })!;
    expect(h2.points[0]).toEqual({ ...h1.points[0], name: '初稿', memo: 'メモ' });
    expect(editPointText(h1, 'pt_x', { name: 'a', memo: '' })).toBeNull();
    expect(editPointText(h1, 'pt_a', { name: '   ', memo: '' })!.points[0].name).toBe('pt_a'); // 空の名前にはしない
  });

  it('新しい版・壊れた head は読み取り専用・読めないとして扱う（4-07）', () => {
    const h1 = createHead('p1', '海の案', point('pt_a', 10), 10);
    expect(readHead(undefined).kind).toBe('none');
    expect(readHead({ ...h1, v: HISTORY_VERSION + 1 }).kind).toBe('future');
    expect(readHead({ ...h1, editingPlanId: 'pl_none' }).kind).toBe('broken');
    expect(readHead({ format: 'other' }).kind).toBe('broken');
    expect(readHead({ ...h1, points: [{ id: 1 }] }).kind).toBe('broken');
  });

  it('同じ中身の指紋は fingerprint でも同じ', async () => {
    const s = { files: { a: 'x' }, assets: {}, meta: {} };
    expect(await fingerprint(s)).toBe(await fingerprint(structuredClone(s)));
    expect(snapMeta({ createdAt: 1, updatedAt: 2, lastPage: 'a' })).toEqual({});
  });
});
