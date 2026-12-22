import { describe, expect, it } from 'vitest';
import { arrange, CARD_H, CARD_W, descendants, emptyMap, fillMissing, freeSpot, groupBox, intrudersOf, overlapsOthers, packGroup, MAP_VERSION, placeCopy, pruneMap, readLinks, readMap, removeKeys, renameHref, renameKey, setGroup, setParent, type MapData, type MapNode } from './map';

const nodes = (...keys: string[]): MapNode[] => keys.map((k) => ({ key: k, kind: k.startsWith('c:') ? 'concept' : 'page', name: k, file: k.startsWith('c:') ? undefined : k }));
const sample = (): MapData => ({
  ...emptyMap(),
  pos: { 'index.html': { x: 0, y: 0 }, 'about.html': { x: 300, y: 0 }, 'c:x': { x: 600, y: 0 } },
  parent: { 'about.html': 'index.html', 'c:x': 'about.html' },
  groups: [{ id: 'g1', name: '案内', members: ['about.html', 'c:x'] }],
  concepts: [{ id: 'x', name: '周辺ガイド' }],
  tentative: [{ from: 'about.html', to: 'c:x' }],
});

describe('readMap：保存してある Map 情報を読む', () => {
  it('無いときは初期状態（書き換えてよい）', () => {
    expect(readMap(undefined).kind).toBe('none');
  });
  it('新しい版の情報は表示だけにする（読まずに残す）', () => {
    const r = readMap({ v: MAP_VERSION + 1, pos: { 'a.html': { x: 1, y: 2 } } });
    expect(r.kind).toBe('future');
  });
  it('形が読めない情報は壊れているとして扱う（勝手に上書きしない）', () => {
    expect(readMap('oops').kind).toBe('broken');
    expect(readMap({ pos: {} }).kind).toBe('broken');
  });
  it('壊れた項目だけを外し、正常な項目と知らない項目は残す', () => {
    const r = readMap({ v: 1, pos: { 'a.html': { x: 1, y: 2 }, 'b.html': { x: 'x' } }, memos: [{ id: 'm1', text: 'hi', x: 0, y: 0 }, { id: 2 }], extraFromNewerPatch: { keep: true } });
    expect(r.kind).toBe('ok');
    expect(r.dropped).toBe(2);
    expect(r.data.pos).toEqual({ 'a.html': { x: 1, y: 2 } });
    expect(r.data.memos).toHaveLength(1);
    expect(r.data.extraFromNewerPatch).toEqual({ keep: true });
  });
  it('1 つのページは多くても 1 つのグループに入る', () => {
    const r = readMap({ v: 1, groups: [{ id: 'a', name: 'A', members: ['p.html'] }, { id: 'b', name: 'B', members: ['p.html', 'q.html'] }] });
    expect(r.data.groups[1].members).toEqual(['q.html']);
  });
});

describe('改名・削除・複製', () => {
  it('改名：配置・親子・グループ・仮接続のキーを付け替える', () => {
    const m = renameKey(sample(), 'about.html', 'story.html');
    expect(m.pos['story.html']).toEqual({ x: 300, y: 0 });
    expect(m.pos['about.html']).toBeUndefined();
    expect(m.parent['story.html']).toBe('index.html');
    expect(m.parent['c:x']).toBe('story.html');
    expect(m.groups[0].members).toContain('story.html');
    expect(m.tentative[0].from).toBe('story.html');
  });
  it('削除：そのページの配置・所属・親子を外し、ほかは残す', () => {
    const m = removeKeys(sample(), ['about.html']);
    expect(m.pos['about.html']).toBeUndefined();
    expect(m.parent['c:x']).toBeUndefined(); // 親がなくなった子は、いちばん上へ
    expect(m.groups[0].members).toEqual(['c:x']);
    expect(m.tentative).toEqual([]);
    expect(m.pos['index.html']).toEqual({ x: 0, y: 0 });
  });
  it('関係のないキーを外しても、同じものを返す（保存し直さない）', () => {
    const s = sample();
    expect(removeKeys(s, ['nothing.html'])).toBe(s);
  });
  it('複製：元のページの隣・同じグループ・同じ親', () => {
    const m = placeCopy(sample(), 'about.html', 'about-copy.html');
    expect(m.pos['about-copy.html']).toEqual({ x: 332, y: 32 });
    expect(m.parent['about-copy.html']).toBe('index.html');
    expect(m.groups[0].members).toContain('about-copy.html');
  });
  it('なくなったカードの情報を整理する', () => {
    const m = pruneMap(sample(), new Set(['index.html', 'c:x']));
    expect(Object.keys(m.pos)).toEqual(['index.html', 'c:x']);
    expect(m.groups[0].members).toEqual(['c:x']);
  });
});

describe('親子とグループ', () => {
  it('子孫を親にはできない（循環させない）', () => {
    const s = sample();
    expect(descendants(s, 'index.html')).toEqual(new Set(['about.html', 'c:x']));
    expect(setParent(s, 'index.html', 'c:x').parent['index.html']).toBeUndefined();
    expect(setParent(s, 'c:x', 'index.html').parent['c:x']).toBe('index.html');
  });
  it('グループの所属を変えても、配置は変わらない。空になったグループは消える', () => {
    const s = sample();
    const m = setGroup(setGroup(s, 'about.html', null), 'c:x', null);
    expect(m.groups).toEqual([]);
    expect(m.pos).toEqual(s.pos);
  });
  it('グループの枠はメンバーを囲む', () => {
    const b = groupBox(sample(), sample().groups[0])!;
    expect(b.x).toBeLessThan(300);
    expect(b.w).toBeGreaterThan(500);
  });
});

describe('リンク（HTML から読み取る）', () => {
  const files = {
    'index.html': '<a href="about.html">A</a><a href="rooms/a.html?plan=summer#price">R</a><a href="gone.html">X</a><a href="https://example.com/">E</a><a href="#top">T</a>',
    'about.html': '<a href="./index.html">トップ</a><a href="index.html">トップ2</a>',
    'rooms/a.html': '<a href="../about.html">戻る</a>',
  };
  it('ページ間のリンクを数え、行き先がないものはリンク切れにする', () => {
    const l = readLinks(files);
    expect(l.find((x) => x.from === 'about.html' && x.to === 'index.html')!.count).toBe(2);
    expect(l.find((x) => x.to === 'rooms/a.html')!.broken).toBe(false);
    expect(l.find((x) => x.to === 'gone.html')!.broken).toBe(true);
    expect(l.find((x) => x.from === 'rooms/a.html')!.to).toBe('about.html');
    expect(l.some((x) => x.to.startsWith('http'))).toBe(false);
  });
  it('改名の書き換えで、クエリとアンカーを残す', () => {
    expect(renameHref('rooms.html?plan=summer#price', 'suites.html')).toBe('suites.html?plan=summer#price');
    expect(renameHref('../rooms.html#price', 'suites.html')).toBe('../suites.html#price');
    expect(renameHref('./rooms.html', 'suites.html')).toBe('./suites.html');
  });
});

describe('配置', () => {
  it('初回：リンクの深さで列にし、グループは別の列にする', () => {
    const ns = nodes('index.html', 'about.html', 'c:x');
    const links = readLinks({ 'index.html': '<a href="about.html">a</a>', 'about.html': '' });
    const m = arrange(ns, links, { ...emptyMap(), concepts: [{ id: 'x', name: 'x' }] });
    expect(m.pos['about.html'].x).toBeGreaterThan(m.pos['index.html'].x);
    expect(Object.keys(m.pos)).toHaveLength(3);
  });
  it('新しいページは、今の配置を動かさずに空いている場所へ', () => {
    const s = { ...emptyMap(), pos: { 'index.html': { x: 10, y: 20 } } };
    const m = fillMissing(nodes('index.html', 'new.html'), [], s);
    expect(m.pos['index.html']).toEqual({ x: 10, y: 20 });
    expect(m.pos['new.html'].x).toBeGreaterThan(10);
  });
});

describe('重ならない配置', () => {
  it('空いていればその場所、ふさがっていれば近くの空いた場所を返す', () => {
    const s = { ...emptyMap(), pos: { 'a.html': { x: 0, y: 0 } } };
    expect(freeSpot(s, { x: 1000, y: 0 }, CARD_W, CARD_H)).toEqual({ x: 1000, y: 0 });
    const p = freeSpot(s, { x: 10, y: 10 }, CARD_W, CARD_H);
    const hit = p.x < CARD_W && p.y < CARD_H && p.x + CARD_W > 0 && p.y + CARD_H > 0;
    expect(hit).toBe(false);
  });
  it('メモもよける', () => {
    const s = { ...emptyMap(), memos: [{ id: 'm1', text: '', x: 0, y: 0 }] };
    expect(freeSpot(s, { x: 0, y: 0 }, 100, 100)).not.toEqual({ x: 0, y: 0 });
  });
  it('グループの枠にほかのカードが入るときだけ、メンバーを詰めて並べる', () => {
    const near = { ...emptyMap(), pos: { 'a.html': { x: 0, y: 0 }, 'b.html': { x: 280, y: 0 }, 'c.html': { x: 0, y: 600 } } };
    expect(packGroup(near, ['a.html', 'b.html']).moved).toBe(false);
    // a と c の間に b があるので、a と c をまとめると b が枠に入る
    const far = { ...emptyMap(), pos: { 'a.html': { x: 0, y: 0 }, 'b.html': { x: 0, y: 240 }, 'c.html': { x: 0, y: 480 } } };
    const r = packGroup({ ...far, groups: [{ id: 'g', name: 'G', members: ['a.html', 'c.html'] }] }, ['a.html', 'c.html']);
    expect(r.moved).toBe(true);
    expect(r.map.pos['b.html']).toEqual({ x: 0, y: 240 });
    const box = groupBox(r.map, r.map.groups[0])!;
    const b = r.map.pos['b.html'];
    expect(b.x + CARD_W <= box.x || b.x >= box.x + box.w || b.y + CARD_H <= box.y || b.y >= box.y + box.h).toBe(true);
  });
  it('カードがほかのカード・メモと重なっているか（すき間なしで比べる）', () => {
    const m = { ...emptyMap(), pos: { 'a.html': { x: 0, y: 0 }, 'b.html': { x: 100, y: 50 }, 'c.html': { x: CARD_W, y: 0 } } };
    expect(overlapsOthers(m, 'a.html')).toBe(true);
    expect(overlapsOthers({ ...m, pos: { ...m.pos, 'b.html': { x: 0, y: 600 } } }, 'a.html')).toBe(false);
    expect(overlapsOthers({ ...m, pos: { 'a.html': { x: 0, y: 0 } }, memos: [{ id: 'x', text: '', x: 10, y: 10 }] }, 'a.html')).toBe(true);
  });
  it('グループの枠に入って見える、メンバーではないカードを数える（詰めて並べると 0 になる）', () => {
    const far = { ...emptyMap(), pos: { 'a.html': { x: 0, y: 0 }, 'b.html': { x: 0, y: 240 }, 'c.html': { x: 0, y: 480 } }, groups: [{ id: 'g', name: 'G', members: ['a.html', 'c.html'] }] };
    expect(intrudersOf(far, ['a.html', 'c.html'])).toEqual(['b.html']);
    expect(intrudersOf(far, ['a.html', 'b.html'])).toEqual([]);
    expect(intrudersOf(packGroup(far, ['a.html', 'c.html']).map, ['a.html', 'c.html'])).toEqual([]);
  });
});
