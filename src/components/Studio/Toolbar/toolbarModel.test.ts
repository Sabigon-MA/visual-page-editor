import { describe, expect, it } from 'vitest';
import { arrangeState, barKind, editState, fitItems, hexOf, parseFontSize, REASON, type SelInfo } from './toolbarModel';

const sel = (p: Partial<SelInfo>): SelInfo => ({ count: 1, editing: false, cropping: false, body: false, area: false, allFree: false, ...p });

describe('上部固定ツールバー：選んだものの種類', () => {
  it('何も選ばない・ページ全体・エリア・自由配置の要素・通常の要素', () => {
    expect(barKind(sel({ count: 0 }))).toBe('none');
    expect(barKind(sel({ body: true }))).toBe('page');
    expect(barKind(sel({ area: true }))).toBe('area');
    expect(barKind(sel({ allFree: true }))).toBe('free');
    expect(barKind(sel({}))).toBe('element');
  });
  it('複数：同じエリアの自由配置の要素か、それ以外か', () => {
    expect(barKind(sel({ count: 3, allFree: true }))).toBe('multiFree');
    expect(barKind(sel({ count: 2 }))).toBe('multi');
  });
  it('切り抜き・文字の編集は、選んだものより先に決まる', () => {
    expect(barKind(sel({ cropping: true, editing: true }))).toBe('crop');
    expect(barKind(sel({ editing: true, allFree: true }))).toBe('edit');
  });
});

describe('上部固定ツールバー：揃える・等間隔・重なり（隠さずに、使えない理由を出す）', () => {
  it('自由配置の要素では使える。等間隔は 3 つ以上から', () => {
    expect(arrangeState('free', 1)).toEqual({ align: null, dist: REASON.three, z: null, detail: null });
    expect(arrangeState('multiFree', 3)).toEqual({ align: null, dist: null, z: null, detail: null });
  });
  it('自動で並ぶ要素・エリア・複数の通常の要素では、自由配置の理由', () => {
    for (const k of ['element', 'area', 'multi', 'page'] as const) {
      const a = arrangeState(k, 3);
      expect(a.align).toBe(REASON.free);
      expect(a.dist).toBe(REASON.free);
      expect(a.z).toBe(REASON.free);
      expect(a.detail).toBeNull();
    }
  });
  it('文字の編集中・切り抜き中・未選択は、その理由', () => {
    expect(arrangeState('edit', 1).align).toBe(REASON.editing);
    expect(arrangeState('edit', 1).detail).toBe(REASON.editing);
    expect(arrangeState('crop', 1).z).toBe(REASON.cropping);
    expect(arrangeState('none', 0).align).toBe(REASON.none);
    expect(arrangeState('none', 0).detail).toBeNull();
  });
});

describe('上部固定ツールバー：複製・コピー・貼り付け・削除', () => {
  it('選んでいれば使える。貼り付けはコピーしたものがあるとき', () => {
    expect(editState('free', false)).toEqual({ dup: null, copy: null, paste: 'コピーした要素がありません', del: null });
    expect(editState('element', true).paste).toBeNull();
  });
  it('未選択・ページ全体・文字の編集中は使えない', () => {
    expect(editState('none', true).dup).toBe(REASON.none);
    expect(editState('none', true).paste).toBeNull();
    expect(editState('page', true).del).toContain('ページ全体');
    expect(editState('edit', true).paste).toBe(REASON.editing);
  });
});

describe('上部固定ツールバー：入りきらない操作を「その他」へ回す', () => {
  const items = [
    { key: 'edit', w: 80, pr: 1 },
    { key: 'bold', w: 40, pr: 1 },
    { key: 'align', w: 90, pr: 2 },
    { key: 'size', w: 70, pr: 2 },
    { key: 'color', w: 50, pr: 3 },
  ];
  it('入るなら何も回さない', () => {
    expect(fitItems(items, 330, 50)).toEqual([]);
  });
  it('pr の大きいものから、同じ pr では後ろから回す（「その他」の幅も数える）', () => {
    expect(fitItems(items, 300, 50)).toEqual(['size', 'color']);
    expect(fitItems(items, 220, 50)).toEqual(['align', 'size', 'color']);
  });
  it('pr 0 は回さない', () => {
    expect(fitItems([{ key: 'done', w: 100, pr: 0 }, { key: 'x', w: 50, pr: 1 }], 60, 40)).toEqual(['x']);
  });
});

describe('上部固定ツールバー：文字サイズと色', () => {
  it('文字サイズの入力', () => {
    expect(parseFontSize('18')).toBe(18);
    expect(parseFontSize(' 24px ')).toBe(24);
    expect(parseFontSize('16.25')).toBe(16.3);
    expect(parseFontSize('0')).toBeNull();
    expect(parseFontSize('2em')).toBeNull();
    expect(parseFontSize('abc')).toBeNull();
  });
  it('色を #rrggbb にする', () => {
    expect(hexOf('rgb(29, 27, 41)')).toBe('#1d1b29');
    expect(hexOf('rgba(255, 0, 0, 0.5)')).toBe('#ff0000');
    expect(hexOf('#ABCDEF')).toBe('#abcdef');
    expect(hexOf('red')).toBeNull();
  });
});
