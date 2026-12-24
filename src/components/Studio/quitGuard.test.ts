// @vitest-environment jsdom
// デスクトップ版の終了・以前のエディターへの移動の前に、作業を守る（MG-01・K-05）。
// 自動保存を待たずに最新を保存し、保存中なら終わるのを待ち、保存できなければ勝手に進まない
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../../doc/types';

const save = vi.hoisted(() => ({ calls: [] as string[], fail: false, gate: null as null | Promise<void> }));
vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: vi.fn(async (p: DocProject) => {
    save.calls.push(p.files['index.html']);
    if (save.gate) await save.gate;
    if (save.fail) {
      const e = new Error('quota');
      e.name = 'QuotaExceededError';
      throw e;
    }
  }),
  logActivity: vi.fn(),
}));
const answers = vi.hoisted(() => ({ list: [] as string[], asked: [] as string[], onAsk: null as null | (() => void) }));
vi.mock('../Dialog/confirm', () => ({
  choiceDialog: vi.fn(async (o: { title: string }) => {
    answers.asked.push(o.title);
    answers.onAsk?.();
    return answers.list.shift() ?? 'cancel';
  }),
  confirmDialog: vi.fn(async (o: { title: string }) => {
    answers.asked.push(o.title);
    return (answers.list.shift() ?? 'cancel') === 'ok';
  }),
  promptDialog: vi.fn(),
}));

const { useStudio } = await import('../../store/studio');
const { useFlowView } = await import('../../store/flowView');
const { useHistoryView } = await import('../../store/historyView');
const { protectWork, leaveEditor, leaveForOldEditor, studioWindowTitle } = await import('./saveUi');
const { protectStudio, setStudioGuard } = await import('./engine');

const st = () => useStudio.getState();
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1></body></html>`;
const project = (): DocProject => ({ version: 2, id: 'q1', name: '終了の確認', files: { 'index.html': html('最初') }, assets: {}, meta: { createdAt: 1, updatedAt: 1 } });

beforeEach(() => {
  st().openProject(project());
  useFlowView.getState().set({ drafts: {} });
  useHistoryView.setState({ saving: false });
  save.calls = [];
  save.fail = false;
  save.gate = null;
  answers.list = [];
  answers.asked = [];
  answers.onAsk = null;
});

describe('終了の前に作業を守る', () => {
  it('自動保存（700ms）の前に閉じても、最後の編集をすぐ保存してから進む', async () => {
    st().applyFiles({ 'index.html': html('閉じる直前の編集') });
    expect(await protectWork('quit')).toBe(true);
    expect(save.calls.at(-1)).toContain('閉じる直前の編集');
    expect(answers.asked).toEqual([]);
  });

  it('保存中なら、終わるのを待ってから進む', async () => {
    let open!: () => void;
    save.gate = new Promise<void>((r) => (open = r));
    st().applyFiles({ 'index.html': html('保存中の編集') });
    let done = false;
    const p = protectWork('quit').then((v) => ((done = v), v));
    await new Promise((r) => setTimeout(r, 20));
    expect(done).toBe(false);
    open();
    expect(await p).toBe(true);
    expect(save.calls.at(-1)).toContain('保存中の編集');
  });

  it('保存できなければ勝手に終了しない。「編集に戻る」なら進まない', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('保存できない編集') });
    answers.list = ['cancel'];
    expect(await protectWork('quit')).toBe(false);
    expect(answers.asked[0]).toBe('保存できなかったため、まだ終了していません');
    expect(st().project!.files['index.html']).toContain('保存できない編集');
  });

  it('再試行で保存できたら進む', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('再試行する編集') });
    answers.list = ['ok'];
    answers.onAsk = () => (save.fail = false); // 確認が出ているあいだに、保存できる状態に戻った
    expect(await protectWork('quit')).toBe(true);
    expect(save.calls.at(-1)).toContain('再試行する編集');
  });

  it('保存せずに終了するのは、2 回はっきり確かめたときだけ', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('捨てる編集') });
    answers.list = ['extra', 'cancel', 'extra', 'ok'];
    expect(await protectWork('quit')).toBe(true);
    expect(answers.asked.filter((t) => t === '保存していない変更を捨てて終了しますか')).toHaveLength(2);
  });

  it('確かめている途中にもう一度閉じても、確認も保存も重ねない', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('連打') });
    answers.list = ['cancel'];
    const first = protectWork('quit');
    const second = await protectWork('quit');
    expect(second).toBe(false);
    expect(await first).toBe(false);
    expect(answers.asked).toHaveLength(1);
  });

  it('案の切り替え・復元・地点の保存の途中は進まない', async () => {
    st().set({ hold: '地点に復元しています…' });
    expect(await protectWork('quit')).toBe(false);
    st().set({ hold: null });
    useHistoryView.setState({ saving: true });
    expect(await protectWork('quit')).toBe(false);
    expect(answers.asked).toEqual([]);
  });

  it('Page Flow の未確定の下書きは、捨ててよいか聞く。「編集に戻る」なら進まず下書きも残す', async () => {
    useFlowView.getState().setDraft({ session: st().saveSession, base: { text: 'about' } } as never, 'about.html');
    answers.list = ['cancel'];
    expect(await protectWork('quit')).toBe(false);
    expect(answers.asked[0]).toBe('未確定の href の変更があります');
    expect(Object.keys(useFlowView.getState().drafts)).toHaveLength(1);
  });

  it('以前のエディターへ移るときは、保存してから編集画面を閉じる。保存できなければ閉じない', async () => {
    st().applyFiles({ 'index.html': html('移る前の編集') });
    const off = setStudioGuard((purpose) => (purpose === 'quit' ? protectWork('quit') : leaveForOldEditor()));
    expect(await protectStudio('switch')).toBe(true);
    expect(save.calls.at(-1)).toContain('移る前の編集');
    expect(st().project).toBeNull();
    st().openProject(project());
    save.fail = true;
    st().applyFiles({ 'index.html': html('保存できない') });
    answers.list = ['cancel'];
    expect(await protectStudio('switch')).toBe(false);
    expect(st().project).not.toBeNull();
    off();
  });

  // 段階 8-5：下書きは、本当に離れると決まってから捨てる（MG-03）
  const draft = (text = 'about') => useFlowView.getState().setDraft({ session: st().saveSession, base: { text }, value: `${text}.html` } as never, text);
  const draftCount = () => Object.keys(useFlowView.getState().drafts).length;

  it('終了：下書きを捨てると答えたあと、保存できずに「編集に戻る」なら、制作物も下書きも残る', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('終了で保存できない') });
    draft();
    answers.list = ['ok', 'cancel'];
    expect(await protectWork('quit')).toBe(false);
    expect(st().project!.files['index.html']).toContain('終了で保存できない');
    expect(draftCount()).toBe(1);
  });

  it('ホームへ：下書きを捨てると答えたあと、保存できずに「編集に戻る」なら、制作物も下書きも残る', async () => {
    save.fail = true;
    st().applyFiles({ 'index.html': html('ホームで保存できない') });
    draft();
    answers.list = ['ok', 'cancel'];
    expect(await leaveEditor()).toBe(false);
    expect(st().project!.files['index.html']).toContain('ホームで保存できない');
    expect(draftCount()).toBe(1);
  });

  it('以前のエディターへ：下書きを捨てると答えたあと、保存できずに「編集に戻る」なら、移らず制作物も下書きも残る', async () => {
    const off = setStudioGuard((purpose, open) => (purpose === 'quit' ? protectWork('quit') : leaveForOldEditor(open)));
    save.fail = true;
    st().applyFiles({ 'index.html': html('移る前に保存できない') });
    draft();
    answers.list = ['ok', 'cancel'];
    const open = vi.fn(async () => true);
    expect(await protectStudio('switch', open)).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(st().project!.files['index.html']).toContain('移る前に保存できない');
    expect(draftCount()).toBe(1);
    off();
  });

  it('以前のエディターへ：ファイルを開けなかった・やめたときは、編集画面も下書きも残る。開けたら閉じて下書きを捨てる', async () => {
    const off = setStudioGuard((purpose, open) => (purpose === 'quit' ? protectWork('quit') : leaveForOldEditor(open)));
    st().applyFiles({ 'index.html': html('開く前の編集') });
    draft();
    answers.list = ['ok'];
    expect(await protectStudio('switch', async () => false)).toBe(false);
    expect(st().project).not.toBeNull();
    expect(draftCount()).toBe(1);
    expect(save.calls.at(-1)).toContain('開く前の編集');
    answers.list = ['ok'];
    expect(await protectStudio('switch', async () => true)).toBe(true);
    expect(st().project).toBeNull();
    expect(draftCount()).toBe(0);
    off();
  });

  // 段階 8-5：保存を待つあいだに状態が変わったら、確かめ直す（MG-04）
  it('保存を待っているあいだに下書きができたら、確かめずに終了しない', async () => {
    let open!: () => void;
    save.gate = new Promise<void>((r) => (open = r));
    st().applyFiles({ 'index.html': html('待っている編集') });
    const p = protectWork('quit');
    await new Promise((r) => setTimeout(r, 20));
    draft('待ち中の下書き');
    answers.list = ['cancel'];
    open();
    expect(await p).toBe(false);
    expect(answers.asked).toContain('未確定の href の変更があります');
    expect(draftCount()).toBe(1);
  });

  it('保存を待っているあいだに History の処理が始まったら、終了しない', async () => {
    let open!: () => void;
    save.gate = new Promise<void>((r) => (open = r));
    st().applyFiles({ 'index.html': html('待っている編集') });
    const p = protectWork('quit');
    await new Promise((r) => setTimeout(r, 20));
    st().set({ hold: '案を切り替えています…' });
    open();
    expect(await p).toBe(false);
    st().set({ hold: null });
    expect(st().project).not.toBeNull();
  });

  it('ウィンドウのタイトルは、制作物の名前と保存の状態', async () => {
    expect(studioWindowTitle()).toBe('終了の確認 — PageEdit');
    st().applyFiles({ 'index.html': html('未保存') });
    expect(studioWindowTitle()).toBe('● 終了の確認 — PageEdit');
    await protectWork('quit');
    expect(studioWindowTitle()).toBe('終了の確認 — PageEdit');
    st().closeEditor();
    expect(studioWindowTitle()).toBe('PageEdit');
  });
});
