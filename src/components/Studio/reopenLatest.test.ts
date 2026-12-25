// @vitest-environment jsdom
// 競合のあとの「最新を開き直す」（DH-01）：最後に確かめたあとで最新を読み直し、読めるまでは今の編集を捨てない
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../../doc/types';

const stored = vi.hoisted(() => ({ value: undefined as DocProject | undefined | 'fail', onRead: null as null | (() => void) }));
vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));
// 開き直すときは、中身と案を 1 つのトランザクションで読む（6-5.1）
vi.mock('../../history/historyDB', async (orig) => ({
  ...(await orig<typeof import('../../history/historyDB')>()),
  loadProjectBound: vi.fn(async () => {
    stored.onRead?.();
    if (stored.value === 'fail') throw new Error('読めない');
    return stored.value ? { project: stored.value, bind: { planId: null, epoch: 0 } } : undefined;
  }),
}));
// 確認画面：テストの中で、押すボタンを順に決める（画面が出ているあいだに何かを起こすこともできる）
const answers = vi.hoisted(() => ({ list: [] as { choice: string; during?: () => void }[] }));
vi.mock('../Dialog/confirm', () => ({
  choiceDialog: vi.fn(async () => {
    const a = answers.list.shift()!;
    a.during?.();
    return a.choice;
  }),
  confirmDialog: vi.fn(async () => {
    const a = answers.list.shift()!;
    a.during?.();
    return a.choice === 'ok';
  }),
  promptDialog: vi.fn(),
}));

const { useStudio } = await import('../../store/studio');
const { useFlowView } = await import('../../store/flowView');
const { useToast } = await import('../common/Toast');
const { reopenLatest } = await import('./saveUi');

const st = () => useStudio.getState();
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1></body></html>`;
const project = (t: string, stamp: number): DocProject => ({ version: 2, id: 'r1', name: 'テスト', files: { 'index.html': html(t) }, assets: {}, meta: { createdAt: 1, updatedAt: stamp } });
const shown = () => st().project!.files['index.html'];
const draft = () => useFlowView.getState().setDraft({ session: st().saveSession } as never, 'x');

beforeEach(() => {
  st().openProject(project('この画面', 1));
  st().applyFiles({ 'index.html': html('この画面の編集') });
  useFlowView.getState().set({ drafts: {} });
  useToast.getState().hide();
  answers.list = [];
  stored.onRead = null;
  stored.value = project('タブBの1回目', 2);
});

describe('最新を開き直す', () => {
  it('確認のあいだにほかのタブがまた保存したら、確かめたあとの最新を開く', async () => {
    answers.list = [{ choice: 'extra', during: () => (stored.value = project('タブBの2回目', 3)) }, { choice: 'ok' }];
    expect(await reopenLatest()).toBe(true);
    expect(shown()).toContain('タブBの2回目');
    expect(useToast.getState().toast?.message).toContain('最新の内容を開き直しました');
  });

  it('確認のあいだに削除されたら、古い内容を開かず、今の編集と下書きを残す', async () => {
    draft();
    answers.list = [{ choice: 'extra' }, { choice: 'ok', during: () => (stored.value = undefined) }, { choice: 'cancel' }];
    expect(await reopenLatest()).toBe(false);
    expect(shown()).toContain('この画面の編集');
    expect(Object.keys(useFlowView.getState().drafts)).toHaveLength(1);
  });

  it('最新を読めないときは、今の編集と下書きを捨てない', async () => {
    draft();
    answers.list = [{ choice: 'extra' }, { choice: 'ok', during: () => (stored.value = 'fail') }];
    expect(await reopenLatest()).toBe(false);
    expect(shown()).toContain('この画面の編集');
    expect(Object.keys(useFlowView.getState().drafts)).toHaveLength(1);
    expect(useToast.getState().toast?.message).toContain('編集はそのまま残っています');
  });

  it('操作のあいだに別の制作物を開いたら、何もしない', async () => {
    answers.list = [{ choice: 'extra', during: () => st().openProject({ ...project('別の制作物', 5), id: 'r2' }) }, { choice: 'ok' }];
    expect(await reopenLatest()).toBe(false);
    expect(st().project!.id).toBe('r2');
    expect(shown()).toContain('別の制作物');
  });

  it('二重に押しても 1 回だけ動く', async () => {
    answers.list = [{ choice: 'extra' }, { choice: 'ok' }];
    const [a, b] = await Promise.all([reopenLatest(), reopenLatest()]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it('やめる・編集に戻るでは何も変わらない。保存していない変更がなければ確認 1 回で開き直す', async () => {
    answers.list = [{ choice: 'extra' }, { choice: 'cancel' }, { choice: 'cancel' }];
    expect(await reopenLatest()).toBe(false);
    expect(shown()).toContain('この画面の編集');
    st().openProject(project('保存済み', 2));
    answers.list = [{ choice: 'extra' }];
    expect(await reopenLatest()).toBe(true);
    expect(shown()).toContain('タブBの1回目');
  });

  it('削除されていてホームへ戻るときは、最後に確かめたあとも削除されたままのときだけ閉じる', async () => {
    stored.value = undefined;
    answers.list = [{ choice: 'extra' }, { choice: 'ok' }];
    expect(await reopenLatest()).toBe(true);
    expect(st().project).toBeNull();
  });
});
