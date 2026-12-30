// @vitest-environment jsdom
// PG-21：Map の Pages を初めて開いたとき、制作物の表示の状態を読み込んだあとのキャンバスの大きさで最初の表示を合わせる。
// 開き直したときは覚えている表示位置を使い、別の制作物の表示位置は使わない。キャンバスと操作バーの倍率は同じ
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { DocProject } from '../../../doc/types';

vi.mock('../../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../../store/docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));
vi.mock('../../common/Toast', () => ({ toast: Object.assign(vi.fn(), { ok: vi.fn(), warn: vi.fn(), info: vi.fn() }), useToast: Object.assign(() => null, { getState: () => ({ hide: vi.fn(), checkAction: vi.fn() }) }) }));

const { useStudio } = await import('../../../store/studio');
const { useMapView } = await import('../../../store/mapView');
const { savePrefs } = await import('../../../store/docStorage');
const { MapWorkspace } = await import('./MapWorkspace');

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const st = () => useStudio.getState();
const html = (title: string, body = '') => `<!DOCTYPE html><html><head><title>${title}</title></head><body>${body}</body></html>`;
function project(n: number): DocProject {
  const files: Record<string, string> = { 'index.html': html('トップ', '<a href="p1.html">1</a>') };
  for (let i = 1; i < n; i++) files[`p${i}.html`] = html(`ページ ${i}`, `<a href="p${(i % (n - 1)) + 1}.html">次</a>`);
  return { version: 2, id: `t-${Math.random()}`, name: 'テスト', files, assets: {}, meta: { createdAt: 1, updatedAt: 1, lastPage: 'index.html' } };
}

// jsdom には大きさがないので、キャンバスの大きさを決める（右のパネルを開いていると狭くなる）
let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
    if (this.getAttribute('aria-label')?.startsWith('ページ構成のキャンバス')) return useMapView.getState().right ? 800 : 1100;
    return 0;
  });
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.getAttribute('aria-label')?.startsWith('ページ構成のキャンバス') ? 600 : 0;
  });
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mount = () => act(() => root.render(createElement(MapWorkspace)));
const unmount = () => act(() => root.render(createElement('div')));
// キャンバスに今描かれている表示と、操作バーの倍率
function shown() {
  const vp = host.querySelector('[aria-label^="ページ構成のキャンバス"]')!;
  const t = (vp.firstElementChild as HTMLElement).style.transform;
  const m = /translate\(([-\d.e]+)px, ([-\d.e]+)px\) scale\(([-\d.e]+)\)/.exec(t)!;
  const bar = [...vp.querySelectorAll('span')].map((s) => s.textContent ?? '').find((x) => /^\d+%$/.test(x));
  return { x: +m[1], y: +m[2], z: +m[3], bar };
}

describe('PG-21：Pages の最初の表示', () => {
  it('表示位置を覚えていない制作物：Map を初めて開いたときに、読み込んだあとの大きさで合わせる（Editor との往復は要らない）', () => {
    window.innerWidth = 1366; // 右のパネルは最初は閉じる
    st().openProject(project(11));
    mount();
    const view = useMapView.getState().view;
    expect(view).not.toBeNull();
    expect(useMapView.getState().right).toBe(false);
    const v = shown();
    expect(v).toMatchObject({ x: view!.x, y: view!.y, z: view!.z });
    expect(v.bar).toBe(`${Math.round(v.z * 100)}%`);
    expect(v.z).toBeGreaterThanOrEqual(0.7);
    // 今の（右のパネルを閉じた）キャンバスの大きさで合わせ直しても同じ＝大きさが決まってから合わせている
    act(() => useMapView.setState({ view: null }));
    expect(useMapView.getState().view).toEqual(view);
  });

  it('覚えている表示位置があれば、それを使い、合わせ直さない', () => {
    const p = project(11);
    savePrefs({ map: { [p.id]: { tab: 'pages', view: { x: -123, y: 45, z: 0.55 } } } });
    st().openProject(p);
    mount();
    expect(useMapView.getState().view).toEqual({ x: -123, y: 45, z: 0.55 });
    expect(shown()).toMatchObject({ x: -123, y: 45, z: 0.55, bar: '55%' });
  });

  it('別の制作物を開いたとき：前の制作物の表示位置は使わず、その制作物に合わせる。戻ると前の表示位置のまま', () => {
    const a = project(11);
    const b = project(1);
    savePrefs({ map: { [a.id]: { tab: 'pages', view: { x: -300, y: -200, z: 1.5 } } } });
    st().openProject(a);
    mount();
    expect(shown()).toMatchObject({ x: -300, y: -200, z: 1.5 });
    unmount();
    st().openProject(b);
    mount();
    const vb = shown();
    expect(useMapView.getState().projectId).toBe(b.id);
    expect(vb.z).not.toBe(1.5);
    expect(vb.bar).toBe(`${Math.round(vb.z * 100)}%`);
  });

  it('Editor との往復（描き直し）では表示位置を変えない', () => {
    st().openProject(project(30));
    mount();
    const first = useMapView.getState().view;
    useMapView.getState().patch({ view: { x: 10, y: 20, z: 0.9 } });
    unmount();
    mount();
    expect(first).not.toBeNull();
    expect(useMapView.getState().view).toEqual({ x: 10, y: 20, z: 0.9 });
    expect(shown()).toMatchObject({ x: 10, y: 20, z: 0.9, bar: '90%' });
  });
});
