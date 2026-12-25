import { describe, expect, it } from 'vitest';
import { assetPath, coverBox, dragPosition, extOf, flipValue, focusPosition, imgHtml, parseFlip, parsePosition, parseRotate, ratioId, ratioNumber, sameAssets, sniffImage } from './images';

describe('画像の計算', () => {
  it('素材の置き場所：同じ名前には番号を付け、使えない文字は置き換える', () => {
    expect(assetPath([], '朝のカフェ.JPG', 'jpg')).toBe('images/朝のカフェ.jpg');
    expect(assetPath(['images/photo.png', 'images/photo-2.png'], 'photo.png', 'png')).toBe('images/photo-3.png');
    expect(assetPath([], 'a b#c.png', 'png')).toBe('images/a-b-c.png');
    expect(assetPath([], '.png', 'png')).toBe('images/image.png');
  });

  it('形式：MIME と拡張子から決める。対応しない形式は null', () => {
    expect(extOf('image/jpeg', 'x.jpeg')).toBe('jpg');
    expect(extOf('image/png', 'x')).toBe('png');
    expect(extOf('', 'icon.svg')).toBe('svg');
    expect(extOf('application/pdf', 'x.pdf')).toBeNull();
  });

  it('同じ中身の素材は使い回す', () => {
    expect(sameAssets({ 'images/a.png': 'data:1', 'images/b.png': 'data:2' }, 'data:2')).toEqual(['images/b.png']);
    expect(sameAssets({ 'images/a.png': 'data:2', 'images/b.png': 'data:2' }, 'data:2')).toEqual(['images/a.png', 'images/b.png']);
    expect(sameAssets({}, 'data:2')).toEqual([]);
  });

  it('img の HTML（alt がないときは属性を付けない）', () => {
    expect(imgHtml('images/a "b".png', '')).toBe('<img src="images/a &quot;b&quot;.png" alt="">');
    expect(imgHtml('images/a.png', null)).toBe('<img src="images/a.png">');
  });

  it('縦横比', () => {
    expect(ratioNumber('16 / 9')).toBeCloseTo(16 / 9);
    expect(ratioNumber('auto 4 / 3')).toBeCloseTo(4 / 3);
    expect(ratioNumber('auto')).toBeNull();
    expect(ratioId('4 / 3')).toBe('4-3');
    expect(ratioId('auto')).toBe('original');
    expect(ratioId('5 / 4')).toBeNull();
  });

  it('object-position の読み取り', () => {
    expect(parsePosition('50% 50%')).toEqual([50, 50]);
    expect(parsePosition('right top')).toEqual([100, 0]);
    expect(parsePosition('top left')).toEqual([0, 0]);
    expect(parsePosition('bottom')).toEqual([50, 100]);
    expect(parsePosition('20px 0px', 80, 0)).toEqual([25, 50]); // はみ出していない向きは中央として扱う
  });

  it('cover の位置：横長の画像を正方形の枠に入れると、横にはみ出す', () => {
    const b = coverBox(100, 100, 200, 100, 50, 50);
    expect(b).toMatchObject({ w: 200, h: 100, x: -50, y: 0, slackX: 100, slackY: 0 });
    // 右へ 50px 動かすと左端が見える（0%）。縦ははみ出していないので動かない
    expect(dragPosition([50, 50], 50, 30, b)).toEqual([0, 50]);
    expect(dragPosition([50, 50], -200, 0, b)).toEqual([100, 50]);
    // 枠の右端をクリック（画像の 3/4 の位置）→ その点が中央に来る位置
    expect(focusPosition(100, 50, b, 100, 100)).toEqual([100, 50]);
    expect(focusPosition(50, 50, b, 100, 100)).toEqual([50, 50]);
  });

  it('回転と反転', () => {
    expect(parseRotate('90deg')).toBe(90);
    expect(parseRotate('0.5turn')).toBe(180);
    expect(parseRotate('none')).toBe(0);
    expect(parseFlip('-1 1')).toEqual({ x: true, y: false });
    expect(parseFlip('none')).toEqual({ x: false, y: false });
    expect(flipValue(false, true)).toBe('1 -1');
    expect(flipValue(false, false)).toBeNull();
  });
});

describe('画像の形式を中身で調べる', () => {
  const bytes = (...xs: (number | string)[]) => Uint8Array.from(xs.flatMap((x) => (typeof x === 'string' ? [...x].map((c) => c.charCodeAt(0)) : [x])));
  const text = (t: string) => new TextEncoder().encode(t);

  it('よく使う形式を見分ける（.jpg と .jpeg はどちらも jpg）', () => {
    expect(sniffImage(bytes(0x89, 'PNG', 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13))).toBe('png');
    expect(sniffImage(bytes(0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 'JFIF'))).toBe('jpg');
    expect(sniffImage(bytes('GIF89a', 1, 0))).toBe('gif');
    expect(sniffImage(bytes('GIF87a', 1, 0))).toBe('gif');
    expect(sniffImage(bytes('RIFF', 0, 0, 0, 0, 'WEBPVP8 '))).toBe('webp');
    expect(sniffImage(bytes(0, 0, 0, 0x1c, 'ftyp', 'avif', 0, 0, 0, 0, 'avif', 'mif1', 'miaf'))).toBe('avif');
    expect(sniffImage(bytes(0, 0, 0, 0x1c, 'ftyp', 'mif1', 0, 0, 0, 0, 'mif1', 'avif', 'miaf'))).toBe('avif');
  });

  it('SVG（XML 宣言・コメント・DOCTYPE・BOM があってもよい）', () => {
    expect(sniffImage(text('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe('svg');
    expect(sniffImage(text('\uFEFF<?xml version="1.0"?>\n<!-- icon -->\n<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x">\n<svg>'))).toBe('svg');
    expect(sniffImage(text('<html><svg></svg></html>'))).toBeNull();
  });

  it('画像でないもの・名前だけ画像のものは null', () => {
    expect(sniffImage(text('hello'))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
    expect(sniffImage(bytes('%PDF-1.7'))).toBeNull();
    expect(sniffImage(bytes(0, 0, 0, 0x18, 'ftyp', 'mp42', 0, 0, 0, 0, 'isom', 'mp42'))).toBeNull(); // 動画
  });
});
