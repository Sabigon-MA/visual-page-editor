import { describe, expect, it } from 'vitest';
import { brokenAssets, checkDataUrl, decodeDataUrl } from './assetCheck';

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

describe('素材のデータを調べる', () => {
  it('正しいデータは問題なし', () => {
    expect(checkDataUrl(PNG_1PX)).toBeNull();
    expect(checkDataUrl('data:image/png;base64,AA')).toBeNull(); // 末尾の = は省いてよい
    expect(checkDataUrl('data:image/png;base64,iVBO\nRw0K')).toBeNull(); // 空白・改行は無視される
    expect(checkDataUrl('data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E')).toBeNull();
    expect(checkDataUrl('data:image/svg+xml;charset=utf-8,<svg xmlns="http://www.w3.org/2000/svg"/>')).toBeNull();
  });

  it('不正な Base64 を見つける', () => {
    expect(checkDataUrl('data:image/png;base64,@@@@')).toBe('base64');
    expect(checkDataUrl('data:image/png;base64,AAAAA')).toBe('base64'); // 長さが合わない（1文字余る）
    expect(checkDataUrl('data:image/png;base64,AA=A')).toBe('base64'); // = が途中にある
    expect(checkDataUrl('data:image/png;base64,ああ')).toBe('base64');
  });

  it('中身が空の画像を見つける', () => {
    expect(checkDataUrl('data:image/png;base64,')).toBe('empty');
    expect(checkDataUrl('data:image/png;base64, \n ')).toBe('empty'); // 空白だけ
    expect(checkDataUrl('data:image/png;base64,A')).toBe('base64');
    expect(checkDataUrl('data:image/svg+xml,')).toBe('empty');
  });

  it('不正な URL エンコードを見つける', () => {
    expect(checkDataUrl('data:image/svg+xml,%3Csvg%ZZ')).toBe('encoding');
    expect(checkDataUrl('data:image/svg+xml,%E3%81')).toBe('encoding'); // 文字の途中で切れている
  });

  it('data URL でないものを見つける', () => {
    expect(checkDataUrl('')).toBe('format');
    expect(checkDataUrl('images/a.png')).toBe('format');
    expect(checkDataUrl(null)).toBe('format');
    expect(checkDataUrl(42)).toBe('format');
  });
});

describe('書き出すときのファイルの中身', () => {
  it('正しいデータはバイト列にできる', () => {
    const b = decodeDataUrl(PNG_1PX)!;
    expect([...b.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]); // PNG の目印
    expect([...decodeDataUrl('data:image/png;base64,AA')!]).toEqual([0]);
    expect(new TextDecoder().decode(decodeDataUrl('data:image/svg+xml,%3Csvg%2F%3E')!)).toBe('<svg/>');
  });

  it('壊れた・空のデータは null（抜け落ちや 0 バイトのファイルを作らない）', () => {
    for (const d of ['data:image/png;base64,', 'data:image/png;base64,@@@@', 'data:image/svg+xml,%E3%81', 'data:image/svg+xml,', 'oops']) {
      expect(decodeDataUrl(d)).toBeNull();
    }
  });
});

describe('壊れた素材の一覧', () => {
  it('壊れている素材と理由だけを返す', () => {
    const assets = { 'images/ok.png': PNG_1PX, 'images/empty.png': 'data:image/png;base64,', 'images/bad.svg': 'data:image/svg+xml,%ZZ' };
    expect(brokenAssets(assets)).toEqual({ 'images/empty.png': 'empty', 'images/bad.svg': 'encoding' });
  });

  it('中身が変わったら調べ直す（同じ中身は調べ直さない）', () => {
    const assets: Record<string, string> = { 'images/x.png': 'data:image/png;base64,' };
    expect(brokenAssets(assets)).toEqual({ 'images/x.png': 'empty' });
    assets['images/x.png'] = PNG_1PX;
    expect(brokenAssets(assets)).toEqual({});
    assets['images/x.png'] = 'data:image/png;base64,@@';
    expect(brokenAssets(assets)).toEqual({ 'images/x.png': 'base64' });
  });

  it('大きな素材でも、2回目からは調べ直さない', () => {
    const big = `data:image/png;base64,${'A'.repeat(8_000_000)}`;
    const assets = { 'images/big.png': big };
    brokenAssets(assets);
    const t = performance.now();
    for (let i = 0; i < 1000; i++) brokenAssets(assets);
    expect(performance.now() - t).toBeLessThan(200);
  });
});

