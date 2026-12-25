// @vitest-environment jsdom
// 画面を移るときに、使わなくなった表示用 URL を解放することを確かめる
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../doc/types';

vi.mock('./docStorage', async (orig) => ({
  ...(await orig<typeof import('./docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));

const { useStudio } = await import('./studio');
const { assetUrlFor, editScope, homeScope, liveAssetUrls, releaseAssetUrls } = await import('../doc/assetUrls');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const project = (id: string): DocProject => ({
  version: 2,
  id,
  name: id,
  files: { 'index.html': '<!DOCTYPE html><html><head></head><body><img src="images/a.png"></body></html>' },
  assets: { 'images/a.png': PNG },
  meta: { createdAt: 0, updatedAt: 0 },
});
const st = () => useStudio.getState();

// jsdom には blob: URL がないので、数えるだけの代わりを使う
let n = 0;
const revoked: string[] = [];
beforeEach(() => {
  releaseAssetUrls(() => true);
  revoked.length = 0;
  URL.createObjectURL = () => `blob:test/${++n}`;
  URL.revokeObjectURL = (u: string) => void revoked.push(u);
  if (st().project) st().closeEditor();
});

describe('画面を移るときの表示用 URL', () => {
  it('制作物を開くと、ホームの縮小表示の URL を解放する', () => {
    const a = assetUrlFor(project('A').assets, homeScope('A'))('images/a.png')!;
    const b = assetUrlFor(project('B').assets, homeScope('B'))('images/a.png')!;
    st().openProject(project('A'));
    expect(revoked.sort()).toEqual([a, b].sort());
    expect(liveAssetUrls()).toBe(0);
  });

  it('編集画面を閉じると、その制作物の編集画面・プレビューの URL を解放する', () => {
    st().openProject(project('A'));
    const e = assetUrlFor(st().project!.assets, editScope('A'))('images/a.png')!;
    st().closeEditor();
    expect(revoked).toEqual([e]);
    expect(liveAssetUrls()).toBe(0);
  });

  it('別の制作物を開いても、前の制作物の URL が残らない', () => {
    st().openProject(project('A'));
    const e = assetUrlFor(st().project!.assets, editScope('A'))('images/a.png')!;
    st().openProject(project('B')); // 閉じずに開いた場合も
    expect(revoked).toContain(e);
    expect(liveAssetUrls(editScope('A'))).toBe(0);
  });
});
