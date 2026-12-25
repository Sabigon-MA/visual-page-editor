// 素材の改名 → 保存 → 開き直し → 同じ画像の取り込み直し → ZIP 書き出し、までの回帰テスト（段階3.5）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SaveQueue } from '../store/saveQueue';
import { assetStatus, cleanupRetired, exportAssets, preferredAsset, renamePlan, scanRefs, type RefScan } from './assetRefs';
import { sameAssets } from './images';
import type { DocProject } from './types';

const IMG = 'data:image/png;base64,QUJD';
const OTHER = 'data:image/png;base64,WFla';
const page = (body: string) => `<!DOCTYPE html>\n<html>\n<head>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

function project(files: Record<string, string>, assets: Record<string, string>, retired?: Record<string, string>): DocProject {
  return { version: 2, id: 'p1', name: 'テスト', files, assets, meta: { createdAt: 0, updatedAt: 0, ...(retired ? { retiredAssets: retired } : {}) } };
}

// ブラウザの保存（IndexedDB）の代わり：保存した内容は複製して持つ
function memoryStore() {
  const db = new Map<string, DocProject>();
  let fail: unknown = null;
  return {
    db,
    failWith(e: unknown) {
      fail = e;
    },
    async put(p: DocProject) {
      if (fail) throw fail;
      db.set(p.id, structuredClone(p));
    },
    get: (id: string) => structuredClone(db.get(id)!),
  };
}

// 名前を変える（アプリの renameAsset と同じデータの変え方）
function rename(p: DocProject, from: string, to: string): DocProject {
  const refs = scanRefs(p.files, Object.keys(p.assets)).refs;
  const plan = renamePlan(p.files, p.assets, p.meta.retiredAssets, from, to, refs);
  return { ...p, files: { ...p.files, ...plan.files }, assets: plan.assets, meta: { ...p.meta, retiredAssets: plan.retired } };
}

// 開き直す（アプリの openProject と同じ整理。開いた直後は元に戻す履歴が空）
function reopen(p: DocProject, history: RefScan[] = []): DocProject {
  const c = cleanupRetired(p.files, p.assets, p.meta.retiredAssets, history);
  return { ...p, assets: c.assets, meta: { ...p.meta, retiredAssets: c.retired } };
}

const scanOf = (p: DocProject) => scanRefs(p.files, Object.keys(p.assets));
const reimport = (p: DocProject, data: string, history: RefScan[] = []) => preferredAsset(sameAssets(p.assets, data), scanOf(p), history, p.meta.retiredAssets);
const exported = (p: DocProject, history: RefScan[] = []) => exportAssets(Object.keys(p.assets), scanOf(p), history, p.meta.retiredAssets).sort();

describe('改名 → 保存 → 開き直し → 取り込み直し → 書き出し', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  async function save(store: ReturnType<typeof memoryStore>, p: DocProject, base: DocProject) {
    const q = new SaveQueue({ put: (x) => store.put(x) });
    const s = q.open(base);
    q.change(s, p);
    return q.flush(s);
  }

  it('使っている素材の改名：旧名は書き出しに入らず、開き直すと整理され、取り込み直しは新しい名前', async () => {
    const store = memoryStore();
    const start = project({ 'index.html': page('<img src="images/room.png" alt="客室">') }, { 'images/room.png': IMG, 'images/keep.png': OTHER });
    await store.put(start);
    const renamed = rename(start, 'images/room.png', 'images/客室.png');
    // 開き直す前（元に戻す履歴に旧名が残っている）
    const history = [scanRefs(start.files, Object.keys(renamed.assets))];
    expect(assetStatus('images/room.png', scanOf(renamed), history, renamed.meta.retiredAssets)).toBe('history');
    expect(reimport(renamed, IMG, history)).toBe('images/客室.png');
    expect(exported(renamed, history)).toEqual(['images/keep.png', 'images/客室.png']);
    // 保存 → 開き直し
    expect(await save(store, renamed, start)).toBe(true);
    expect(store.get('p1').meta.retiredAssets).toEqual({ 'images/room.png': 'images/客室.png' });
    const opened = reopen(store.get('p1'));
    expect(Object.keys(opened.assets).sort()).toEqual(['images/keep.png', 'images/客室.png']);
    expect(opened.meta.retiredAssets).toEqual({});
    // 取り込み直し・書き出し
    expect(reimport(opened, IMG)).toBe('images/客室.png');
    expect(exported(opened)).toEqual(['images/keep.png', 'images/客室.png']);
    // 整理した内容を保存して、もう一度開いても旧名は戻らない
    expect(await save(store, opened, store.get('p1'))).toBe(true);
    expect(exported(reopen(store.get('p1')))).toEqual(['images/keep.png', 'images/客室.png']);
  });

  it('未使用の素材の改名でも、取り込み直しは新しい名前。保管している未使用素材はそのまま', async () => {
    const store = memoryStore();
    const start = project({ 'index.html': page('<p>本文</p>') }, { 'images/a.png': IMG, 'images/保管.png': OTHER });
    const renamed = rename(start, 'images/a.png', 'images/b.png');
    expect(reimport(renamed, IMG)).toBe('images/b.png');
    expect(exported(renamed)).toEqual(['images/b.png', 'images/保管.png']);
    await save(store, renamed, start);
    const opened = reopen(store.get('p1'));
    expect(Object.keys(opened.assets).sort()).toEqual(['images/b.png', 'images/保管.png']);
    expect(reimport(opened, IMG)).toBe('images/b.png');
    expect(exported(opened)).toEqual(['images/b.png', 'images/保管.png']);
    // 保管している未使用の素材は「未使用」のまま、整理されない
    expect(assetStatus('images/保管.png', scanOf(opened), [], opened.meta.retiredAssets)).toBe('unused');
  });

  it('何度も改名（A→B→C）しても、開き直すと A と B を整理して C を残す', async () => {
    const store = memoryStore();
    const start = project({ 'index.html': page('<img src="images/a.png">') }, { 'images/a.png': IMG });
    const c = rename(rename(start, 'images/a.png', 'images/b.png'), 'images/b.png', 'images/c.png');
    expect(c.files['index.html']).toContain('src="images/c.png"');
    expect(c.meta.retiredAssets).toEqual({ 'images/a.png': 'images/b.png', 'images/b.png': 'images/c.png' });
    expect(reimport(c, IMG)).toBe('images/c.png');
    expect(exported(c)).toEqual(['images/c.png']);
    await save(store, c, start);
    const opened = reopen(store.get('p1'));
    expect(Object.keys(opened.assets)).toEqual(['images/c.png']);
    expect(opened.meta.retiredAssets).toEqual({});
  });

  it('改名を元に戻して保存したとき：旧名は使っているので普通の素材に戻す。新しい名前は手で消すまで残す', async () => {
    const store = memoryStore();
    const start = project({ 'index.html': page('<img src="images/a.png">') }, { 'images/a.png': IMG });
    const renamed = rename(start, 'images/a.png', 'images/b.png');
    const undone = { ...renamed, files: start.files }; // 元に戻す（ファイルだけ戻り、素材はそのまま）
    await save(store, undone, start);
    const opened = reopen(store.get('p1'));
    expect(Object.keys(opened.assets).sort()).toEqual(['images/a.png', 'images/b.png']);
    expect(opened.meta.retiredAssets).toEqual({});
    expect(exported(opened)).toEqual(['images/a.png', 'images/b.png']);
    expect(reimport(opened, IMG)).toBe('images/a.png'); // 使っている方
  });

  it('判断できないときは消さない（参照不明・履歴・中身の違い・改名先がない）', () => {
    const base = { 'images/a.png': IMG, 'images/b.png': IMG };
    // 参照不明（スクリプトの中に旧名）
    const unknown = reopen(project({ 'index.html': page(''), 'script.js': "show('images/a.png');" }, base, { 'images/a.png': 'images/b.png' }));
    expect(unknown.assets['images/a.png']).toBe(IMG);
    expect(unknown.meta.retiredAssets).toEqual({}); // 普通の素材に戻す
    // 元に戻す履歴で使っている
    const p = project({ 'index.html': page('<img src="images/b.png">') }, base, { 'images/a.png': 'images/b.png' });
    const kept = reopen(p, [scanRefs({ 'index.html': page('<img src="images/a.png">') }, Object.keys(base))]);
    expect(kept.assets['images/a.png']).toBe(IMG);
    expect(kept.meta.retiredAssets).toEqual({ 'images/a.png': 'images/b.png' });
    // 中身が違う
    const diff = reopen(project({ 'index.html': page('') }, { 'images/a.png': IMG, 'images/b.png': OTHER }, { 'images/a.png': 'images/b.png' }));
    expect(diff.assets['images/a.png']).toBe(IMG);
    // 改名先が消えている（A→B→C で C がない）
    const lost = reopen(project({ 'index.html': page('') }, { 'images/a.png': IMG, 'images/b.png': IMG }, { 'images/a.png': 'images/b.png', 'images/b.png': 'images/c.png' }));
    expect(Object.keys(lost.assets).sort()).toEqual(['images/a.png', 'images/b.png']);
  });

  it('整理したあとの保存に失敗しても、保存してあるデータは元のまま', async () => {
    const store = memoryStore();
    const saved = project({ 'index.html': page('<img src="images/b.png">') }, { 'images/a.png': IMG, 'images/b.png': IMG }, { 'images/a.png': 'images/b.png' });
    await store.put(saved);
    const opened = reopen(store.get('p1'));
    expect(opened.assets['images/a.png']).toBeUndefined();
    store.failWith(Object.assign(new Error('quota'), { name: 'QuotaExceededError' }));
    expect(await save(store, opened, store.get('p1'))).toBe(false);
    expect(store.get('p1').assets['images/a.png']).toBe(IMG);
    expect(store.get('p1').meta.retiredAssets).toEqual({ 'images/a.png': 'images/b.png' });
  });

  it('以前のデータ（retiredAssets がない）はそのまま読める', () => {
    const old = project({ 'index.html': page('<img src="images/a.png">') }, { 'images/a.png': IMG, 'images/free.png': OTHER });
    const opened = reopen(old);
    expect(opened.assets).toEqual(old.assets);
    expect(exported(opened)).toEqual(['images/a.png', 'images/free.png']);
  });
});
