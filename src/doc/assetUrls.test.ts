import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assetUrlFor, editScope, homeScope, liveAssetUrls, releaseAssetUrls } from './assetUrls';

const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const BLUE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

// 作った URL と解放した URL を数える
let made: string[] = [];
let revoked: string[] = [];
beforeEach(() => {
  made = [];
  revoked = [];
  const create = URL.createObjectURL.bind(URL);
  const revoke = URL.revokeObjectURL.bind(URL);
  vi.spyOn(URL, 'createObjectURL').mockImplementation((b) => {
    const u = create(b as Blob);
    made.push(u);
    return u;
  });
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((u) => {
    revoked.push(u);
    revoke(u);
  });
});
afterEach(() => {
  releaseAssetUrls(() => true);
  vi.restoreAllMocks();
});

describe('表示用の URL を制作物ごとに分ける', () => {
  it('同じ素材の名前で中身が違っても、互いの URL を解放しない（ホームの縮小表示）', () => {
    const a = assetUrlFor({ 'images/room.png': RED }, homeScope('A'));
    const b = assetUrlFor({ 'images/room.png': BLUE }, homeScope('B'));
    const ua = a('images/room.png')!;
    const ub = b('images/room.png')!;
    expect(ua).not.toBe(ub);
    // 何度描き直しても、同じ URL を使い続ける（相手の URL を消さない）
    for (let i = 0; i < 3; i++) {
      expect(assetUrlFor({ 'images/room.png': RED }, homeScope('A'))('images/room.png')).toBe(ua);
      expect(assetUrlFor({ 'images/room.png': BLUE }, homeScope('B'))('images/room.png')).toBe(ub);
    }
    expect(revoked).toEqual([]);
    expect(made).toHaveLength(2);
  });

  it('ホームと編集画面も分ける（同じ制作物でも、片方を解放してもう片方は残る）', () => {
    const home = assetUrlFor({ 'images/a.png': RED }, homeScope('A'))('images/a.png')!;
    const edit = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png')!;
    releaseAssetUrls(homeScope('A'));
    expect(revoked).toEqual([home]);
    expect(assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png')).toBe(edit);
  });

  it('編集画面とプレビューは、同じ制作物なら同じ URL を使い回す', () => {
    const canvas = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png');
    const preview = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png');
    expect(preview).toBe(canvas);
    expect(made).toHaveLength(1);
  });
});

describe('使わなくなった URL を解放する', () => {
  it('素材の中身が変わったら、古い URL を解放する', () => {
    const old = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png')!;
    const now = assetUrlFor({ 'images/a.png': BLUE }, editScope('A'))('images/a.png')!;
    expect(now).not.toBe(old);
    expect(revoked).toEqual([old]);
    expect(liveAssetUrls(editScope('A'))).toBe(1);
  });

  it('素材がなくなったら（削除・改名）、次に描くときに解放する', () => {
    const url = assetUrlFor({ 'images/a.png': RED, 'images/b.png': BLUE }, editScope('A'));
    const a = url('images/a.png')!;
    url('images/b.png');
    assetUrlFor({ 'images/b.png': BLUE }, editScope('A'));
    expect(revoked).toEqual([a]);
    expect(liveAssetUrls(editScope('A'))).toBe(1);
  });

  it('単位ごとにまとめて解放できる（ほかの単位はそのまま）', () => {
    assetUrlFor({ 'images/a.png': RED }, homeScope('A'))('images/a.png');
    assetUrlFor({ 'images/a.png': BLUE }, homeScope('B'))('images/a.png');
    const e = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png')!;
    releaseAssetUrls((s) => s.startsWith('home:'));
    expect(revoked).toHaveLength(2);
    expect(revoked).not.toContain(e);
    expect(liveAssetUrls()).toBe(1);
  });

  it('壊れた素材は URL を作らない（null・画面を止めない）', () => {
    const url = assetUrlFor({ 'images/a.png': 'data:image/png;base64,@@@@', 'images/b.svg': 'data:image/svg+xml,%ZZ', 'images/c.png': 'data:image/png;base64,' }, editScope('A'));
    expect(url('images/a.png')).toBeNull();
    expect(url('images/b.svg')).toBeNull();
    expect(url('images/c.png')).toBeNull();
    expect(made).toEqual([]);
    expect(liveAssetUrls()).toBe(0);
  });

  it('正常な素材が壊れたら、古い URL も解放する', () => {
    const ok = assetUrlFor({ 'images/a.png': RED }, editScope('A'))('images/a.png')!;
    expect(assetUrlFor({ 'images/a.png': 'data:image/png;base64,' }, editScope('A'))('images/a.png')).toBeNull();
    expect(revoked).toEqual([ok]);
    expect(liveAssetUrls()).toBe(0);
  });
});
