// @vitest-environment jsdom
// 通知の「元に戻す」が、通知を出した操作だけを戻すことを確かめる
// （自動整列の通知が出ている間にメモを足し、通知の「元に戻す」でメモが消えてしまった不具合の再発防止）
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../../doc/types';

vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));

const { useStudio } = await import('../../store/studio');
const { emptyMap, readMap } = await import('../../doc/map');
const { useToast, toast } = await import('../common/Toast');
const { undoAction } = await import('./undoToast');

const st = () => useStudio.getState();
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1></body></html>`;
const project = (): DocProject => ({ version: 2, id: `u-${Math.random()}`, name: 'テスト', files: { 'index.html': html('トップ'), 'about.html': html('宿') }, assets: {}, meta: { createdAt: 1, updatedAt: 1 } });
const mapOf = () => readMap(st().project!.meta.map).data;
const arranged = () => ({ ...emptyMap(), pos: { 'index.html': { x: 0, y: 0 }, 'about.html': { x: 300, y: 0 } } });
const withMemo = () => ({ ...mapOf(), memos: [{ id: 'm1', text: '', x: 0, y: 300 }] });
const shownAction = () => useToast.getState().toast?.action;

beforeEach(() => {
  st().openProject(project());
  useToast.getState().hide();
});

describe('通知の「元に戻す」', () => {
  it('通知を出した操作のあとに別の編集をしたら、その通知からは戻さない（あとの編集を消さない）', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    toast('カードを並べ直しました', undoAction());
    st().applyMap(withMemo(), { label: 'メモの追加' });
    // ボタンは消え、押せても何も戻さない
    expect(shownAction()).toBeUndefined();
    // 直前の操作（メモ）の通知なら戻せる
    expect(undoAction().alive!()).toBe(true);
    expect(mapOf().memos).toHaveLength(1);
  });

  it('古い通知のボタンを押しても、あとの編集は残る', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    const old = undoAction();
    st().applyMap(withMemo(), { label: 'メモの追加' });
    old.run();
    expect(mapOf().memos).toHaveLength(1);
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
  });

  it('直後に押せば、その操作だけを戻す', () => {
    st().applyMap(arranged(), { label: 'カードの移動' });
    st().applyMap({ ...arranged(), pos: { ...arranged().pos, 'about.html': { x: 900, y: 0 } } }, { label: '自動整列' });
    const a = undoAction();
    a.run();
    expect(mapOf().pos['about.html']).toEqual({ x: 300, y: 0 });
  });

  it('ズーム・選択・画面の切り替え・ページの移動のような、履歴に入らない操作では消えない', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    toast('カードを並べ直しました', undoAction());
    st().setWorkspace('map');
    st().select(['body']);
    st().setPage('about.html');
    st().setWorkspace('editor');
    expect(shownAction()).toBeDefined();
    shownAction()!.run();
    expect(st().project!.meta.map).toBeUndefined();
  });

  it('Editor のファイルの編集を挟んでも、通知は使えなくなる', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    toast('カードを並べ直しました', undoAction());
    st().applyFiles({ 'index.html': html('トップ2') });
    expect(shownAction()).toBeUndefined();
  });

  it('元に戻す・やり直すを挟んだら、通知は使えなくなる', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    const a = undoAction();
    st().undo();
    st().redo();
    expect(a.alive!()).toBe(false);
  });

  it('別の制作物では動かない', () => {
    st().applyMap(arranged(), { label: '自動整列' });
    toast('カードを並べ直しました', undoAction());
    const a = shownAction()!;
    const other = project();
    st().openProject(other);
    st().applyMap(arranged(), { label: '別の制作物の整列' });
    expect(shownAction()).toBeUndefined();
    a.run();
    expect(st().project!.id).toBe(other.id);
    expect(mapOf().pos['index.html']).toEqual({ x: 0, y: 0 });
  });
});
