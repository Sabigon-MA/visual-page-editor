import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../doc/types';
import { classifySaveError, conflictError, SaveQueue, validateProject, type SaveState } from './saveQueue';

const project = (id: string, text: string, assets: Record<string, string> = {}): DocProject => ({
  version: 2,
  id,
  name: id,
  files: { 'index.html': text },
  assets,
  meta: { createdAt: 0, updatedAt: 0 },
});

// 書き込み先（ブラウザの保存の代わり）。resolve を手で呼ぶまで書き込みが終わらないようにもできる
function fakeStore() {
  const saved = new Map<string, DocProject>();
  const calls: { p: DocProject; resolve(): void; reject(e: unknown): void }[] = [];
  let manual = false;
  let fail: unknown = null;
  return {
    saved,
    calls,
    hold() {
      manual = true;
    },
    failWith(e: unknown) {
      fail = e;
    },
    put(p: DocProject): Promise<void> {
      if (fail) return Promise.reject(fail);
      if (!manual) {
        saved.set(p.id, structuredClone(p));
        return Promise.resolve();
      }
      return new Promise((resolve, reject) => {
        calls.push({
          p,
          resolve: () => {
            saved.set(p.id, structuredClone(p));
            resolve();
          },
          reject,
        });
      });
    },
  };
}

const quota = () => Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });

describe('保存の順番と状態', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('連続して編集しても、「保存済み」は最新の変更を保存できたときだけ', async () => {
    const store = fakeStore();
    store.hold();
    const states: SaveState[] = [];
    const q = new SaveQueue({ put: (p) => store.put(p), onChange: (_s, st) => states.push(st) });
    const s = q.open(project('a', 'v0'));
    q.change(s, project('a', 'v1'));
    states.length = 0; // 開いた直後の「保存済み」は数えない
    await vi.advanceTimersByTimeAsync(700);
    expect(q.state(s).status).toBe('saving');
    // 保存中に編集を続ける
    q.change(s, project('a', 'v2'));
    q.change(s, project('a', 'v3'));
    store.calls[0].resolve(); // v1 の保存が終わる
    await vi.advanceTimersByTimeAsync(0);
    // v1 が終わっても、v3 がまだなので「保存済み」にしない
    expect(q.state(s).status).not.toBe('saved');
    expect(states.some((x) => x.status === 'saved')).toBe(false);
    expect(store.calls).toHaveLength(2);
    expect(store.calls[1].p.files['index.html']).toBe('v3');
    store.calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(q.state(s).status).toBe('saved');
    expect(store.saved.get('a')!.files['index.html']).toBe('v3');
  });

  it('保存中に画面を離れても、最新の編集まで保存し終えてから離れる', async () => {
    const store = fakeStore();
    store.hold();
    const q = new SaveQueue({ put: (p) => store.put(p) });
    const s = q.open(project('a', 'v0'));
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(700); // v1 を保存中
    q.change(s, project('a', 'v2')); // 保存中の追加の編集
    let left: boolean | null = null;
    void q.flush(s).then((ok) => (left = ok));
    await vi.advanceTimersByTimeAsync(0);
    expect(left).toBeNull(); // まだ離れない
    store.calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(left).toBeNull();
    store.calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(left).toBe(true);
    expect(store.saved.get('a')!.files['index.html']).toBe('v2');
  });

  it('容量不足：保存済みと出さず、編集内容を覚えたまま、自動の再試行は繰り返さない。手で再試行できる', async () => {
    const store = fakeStore();
    const put = vi.fn((p: DocProject) => store.put(p));
    const q = new SaveQueue({ put });
    const s = q.open(project('a', 'v0'));
    store.failWith(quota());
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(700);
    expect(q.state(s).status).toBe('error');
    expect(q.state(s).error!.kind).toBe('quota');
    expect(q.dirty(s)).toBe(true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(put).toHaveBeenCalledTimes(1); // 自動では繰り返さない
    // 容量不足の間の編集でも、むだに保存を試みない
    q.change(s, project('a', 'v2'));
    await vi.advanceTimersByTimeAsync(5000);
    expect(put).toHaveBeenCalledTimes(1);
    expect(await q.flush(s)).toBe(false); // 離れようとしても保存できない → 離れない
    // 空きができたら、手で再試行すれば最新の編集が保存される
    store.failWith(null);
    expect(await q.flush(s)).toBe(true);
    expect(store.saved.get('a')!.files['index.html']).toBe('v2');
    expect(q.state(s).status).toBe('saved');
  });

  it('一時的な失敗は、上限つきで自動で再試行する', async () => {
    const store = fakeStore();
    const put = vi.fn((p: DocProject) => store.put(p));
    const q = new SaveQueue({ put, retryDelays: [1000, 2000] });
    const s = q.open(project('a', 'v0'));
    store.failWith(new Error('disk busy'));
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(700);
    expect(q.state(s)).toMatchObject({ status: 'error', retrying: true });
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(put).toHaveBeenCalledTimes(3); // 最初の1回 + 再試行2回で止まる
    expect(q.state(s)).toMatchObject({ status: 'error', retrying: false });
    // 途中で直れば、再試行で保存される
    const q2 = new SaveQueue({ put: (p) => store.put(p), retryDelays: [1000] });
    const s2 = q2.open(project('b', 'v0'));
    q2.change(s2, project('b', 'v1'));
    await vi.advanceTimersByTimeAsync(700);
    store.failWith(null);
    await vi.advanceTimersByTimeAsync(1000);
    expect(q2.state(s2).status).toBe('saved');
    expect(store.saved.get('b')!.files['index.html']).toBe('v1');
  });

  it('別の制作物・同じ制作物を開き直したときに、前の回の保存の結果を混ぜない', async () => {
    const store = fakeStore();
    store.hold();
    const seen: [number, SaveState][] = [];
    const q = new SaveQueue({ put: (p) => store.put(p), onChange: (id, st) => seen.push([id, st]) });
    const a1 = q.open(project('a', 'v0'));
    q.change(a1, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(700); // a の v1 を書き込み中のまま、閉じる
    q.close(a1);
    // 同じ制作物を開き直して編集
    const a2 = q.open(project('a', 'v1'));
    q.change(a2, project('a', 'v2'));
    seen.length = 0; // 開いた直後の「保存済み」は数えない
    const b = q.open(project('b', 'w0'));
    q.change(b, project('b', 'w1'));
    await vi.advanceTimersByTimeAsync(700);
    // 前の回の書き込みが終わっても、今の回は「保存済み」にならない
    store.calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(q.state(a2).status).not.toBe('saved');
    expect(seen.filter(([id, st]) => id === a2 && st.status === 'saved')).toHaveLength(0);
    // 同じ制作物への書き込みは順番どおり（前の回の v1 のあとに v2）
    const order = store.calls.map((c) => `${c.p.id}:${c.p.files['index.html']}`);
    expect(order.indexOf('a:v2')).toBeGreaterThan(order.indexOf('a:v1'));
    for (const c of store.calls.slice(1)) c.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(store.saved.get('a')!.files['index.html']).toBe('v2');
    expect(q.state(a2).status).toBe('saved');
    expect(q.state(b).status).toBe('saved');
  });

  it('保存せずに離れた回の、待っている保存と再試行は行わない', async () => {
    const store = fakeStore();
    const put = vi.fn((p: DocProject) => store.put(p));
    const q = new SaveQueue({ put, retryDelays: [1000] });
    const s = q.open(project('a', 'v0'));
    store.failWith(new Error('busy'));
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(700);
    q.close(s);
    store.failWith(null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(put).toHaveBeenCalledTimes(1);
    expect(store.saved.has('a')).toBe(false);
  });

  it('壊れた素材があっても、ほかの編集は保存を止めない（素材はそのまま残す）', async () => {
    const store = fakeStore();
    const put = vi.fn((p: DocProject) => store.put(p));
    const q = new SaveQueue({ put });
    const s = q.open(project('a', 'v0'));
    const assets = { 'images/a.png': 'data:image/png;base64,AAAA', 'images/broken.png': 'data:image/png;base64,@@@' };
    q.change(s, project('a', 'v1', assets));
    await vi.advanceTimersByTimeAsync(700);
    expect(q.state(s).status).toBe('saved');
    expect(store.saved.get('a')!.files['index.html']).toBe('v1');
    expect(store.saved.get('a')!.assets).toEqual(assets); // 壊れた素材も消さずに残す（あとで直せるように）
  });

  it('ファイルの中身が読めないときは、保存済みと出さずに理由を示す（自動では繰り返さない）', async () => {
    const store = fakeStore();
    const put = vi.fn((p: DocProject) => store.put(p));
    const q = new SaveQueue({ put });
    const s = q.open(project('a', 'v0'));
    const bad = project('a', 'v1');
    (bad.files as Record<string, unknown>)['css/style.css'] = 42;
    q.change(s, bad);
    await vi.advanceTimersByTimeAsync(700);
    expect(q.state(s).status).toBe('error');
    expect(q.state(s).error).toMatchObject({ kind: 'invalid' });
    expect(q.state(s).error!.message).toContain('css/style.css');
    expect(put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(put).not.toHaveBeenCalled();
  });
});

describe('保存のエラーと確認', () => {
  it('容量不足を見分ける', () => {
    expect(classifySaveError(quota()).kind).toBe('quota');
    expect(classifySaveError(new Error('x')).kind).toBe('other');
  });
  it('壊れた素材だけなら保存を止めない', () => {
    expect(validateProject(project('a', 'x', { 'images/a.png': 'data:image/png;base64,AA' }))).toBeNull();
    expect(validateProject(project('a', 'x', { 'images/a.png': '' }))).toBeNull();
  });
});

describe('ほかの画面との競合（J-10）', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('回の印（ctx）を put に渡し、保存できたら put が書き換えた印が次の保存に使われる', async () => {
    const seen: (number | undefined)[] = [];
    const q = new SaveQueue({
      put: async (_p, ctx) => {
        seen.push(ctx?.stamp);
        if (ctx) ctx.stamp = (ctx.stamp ?? 0) + 1;
      },
    });
    const s = q.open(project('a', 'v0'), { stamp: 10 });
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(800);
    q.change(s, project('a', 'v2'));
    await vi.advanceTimersByTimeAsync(800);
    expect(seen).toEqual([10, 11]);
    expect(q.context(s)?.stamp).toBe(12);
  });

  it('ctx なしで開いた回は、今までどおり put(p) だけで保存する', async () => {
    const put = vi.fn(async () => {});
    const q = new SaveQueue({ put });
    const s = q.open(project('a', 'v0'));
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(800);
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]).toHaveLength(2);
    expect((put.mock.calls[0] as unknown[])[1]).toBeUndefined();
  });

  it('競合は自動で再試行せず、手で保存しても false。編集の内容は回に残る', async () => {
    const put = vi.fn(async () => {
      throw conflictError('changed');
    });
    const q = new SaveQueue({ put, retryDelays: [1000, 2000] });
    const s = q.open(project('a', 'v0'), { stamp: 1 });
    q.change(s, project('a', 'v1'));
    await vi.advanceTimersByTimeAsync(800);
    expect(q.state(s).status).toBe('error');
    expect(q.state(s).error?.kind).toBe('conflict');
    expect(q.state(s).retrying).toBe(false);
    await vi.advanceTimersByTimeAsync(10000);
    expect(put).toHaveBeenCalledTimes(1); // 自動では繰り返さない
    q.change(s, project('a', 'v2'));
    await vi.advanceTimersByTimeAsync(10000);
    expect(put).toHaveBeenCalledTimes(1); // 編集が続いても自動では保存し直さない
    expect(q.dirty(s)).toBe(true);
    expect(await q.flush(s)).toBe(false);
  });

  it('削除された制作物の競合の文言', () => {
    const e = classifySaveError(conflictError('deleted'));
    expect(e.kind).toBe('conflict');
    expect(e.message).toContain('削除');
  });
});
