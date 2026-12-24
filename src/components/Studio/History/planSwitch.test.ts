// @vitest-environment node
// 制作案（段階 6-5）：別案・切り替え・案ごとの元に戻す・しまう・書き出す案の中身を、メモリーの IndexedDB と本物のストアで確かめる
// （テスト計画 5-01・5-02・5-05・5-06・5-07、6-4 から持ち越した 4-10、切り替えの安全性）
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryIdb, type MemoryDatabase } from '../../../store/memoryIdb';
import type { DocProject } from '../../../doc/types';
import type { HistoryHead } from '../../../history/types';

let mem: MemoryDatabase;
beforeAll(() => {
  mem = installMemoryIdb();
});
// 確認画面：押すボタンを順に決める
const answers = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('../../Dialog/confirm', () => ({
  choiceDialog: vi.fn(async () => answers.list.shift() ?? 'cancel'),
  confirmDialog: vi.fn(async () => (answers.list.shift() ?? 'cancel') === 'ok'),
  promptDialog: vi.fn(),
}));

const storage = await import('../../../store/docStorage');
const { useStudio, projectSaves, stashedUndo, PLAN_UNDO_LIMIT } = await import('../../../store/studio');
const { useHistoryView, resetHistoryView, WORK } = await import('../../../store/historyView');
const { useFlowView } = await import('../../../store/flowView');
const { useToast } = await import('../../common/Toast');
const { savePoint } = await import('./ops');
const { createBranch, switchToPlan, setPlanArchived, savePlanText, loadPlanProject, planWork } = await import('./planOps');
const { editTicket, sameSession } = await import('../imageOps');
const { recoveryJson } = await import('../actions');
const { loadProjectBound } = await import('../../../history/historyDB');

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();
const IMG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IMG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1><img src="images/hero.png"></body></html>`;
const project = (): DocProject => ({ version: 2, id: 'p1', name: '凪の庭', files: { 'index.html': html('はじめ'), 'about.html': html('案内') }, assets: { 'images/hero.png': IMG_A }, meta: { createdAt: 1, updatedAt: 100 } });
const shown = () => st().project!.files['index.html'];
const head = () => hv().head as HistoryHead;
const toastText = () => useToast.getState().toast?.message ?? '';
const edit = (t: string) => st().applyFiles({ 'index.html': html(t) }, { label: t });

async function open() {
  await storage.putProject(project());
  st().openProject((await storage.getProject('p1'))!);
  await hv().load('p1', true);
}
async function point(name: string) {
  const err = await savePoint({ name, memo: '', page: 'index.html', ...(hv().head ? {} : { planName: 'メインの案' }) });
  expect(err).toBeNull();
  return head().points[head().points.length - 1];
}
async function branch(pointId: string, name: string) {
  expect(await createBranch(pointId, { name, memo: '' })).toBeNull();
  return head().plans[head().plans.length - 1];
}
// 指定したトランザクションだけ、確定を失敗させる
function failTx(match: (names: string[], mode: string) => boolean, error: unknown) {
  const orig = mem.transaction.bind(mem);
  mem.transaction = ((names: string | string[], mode = 'readonly') => {
    const list = Array.isArray(names) ? names : [names];
    if (match(list, mode)) {
      mem.failNextCommit = error;
      mem.transaction = orig;
    }
    return orig(names, mode);
  }) as typeof mem.transaction;
}
// メモリーの DB の行の中身
const rows = (name: string) => [...mem.raw(name).values()].map((r) => (r as unknown as { value: Record<string, unknown> }).value);
const quota = () => Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });

beforeEach(async () => {
  if (st().project) st().closeEditor();
  resetHistoryView();
  for (const s of mem.stores.values()) s.rows.clear();
  answers.list = [];
  useToast.getState().hide();
  useFlowView.getState().set({ drafts: {} });
  await open();
});

describe('別案を作る（5-01）', () => {
  it('分かれ目が記録され、新しい案のいまの作業は地点と同じ指紋。編集中の案・メイン・projects は変わらない', async () => {
    const p1 = await point('最初');
    edit('A の続き');
    await projectSaves.flush(st().saveSession);
    const before = structuredClone(await storage.getProject('p1'));
    const b = await branch(p1.id, '別案');
    expect(b).toMatchObject({ fromPointId: p1.id, basePointId: p1.id, archived: false });
    expect(head().editingPlanId).not.toBe(b.id);
    expect(head().mainPlanId).not.toBe(b.id);
    const work = rows('works').find((w) => w.planId === b.id);
    expect(work?.fp).toBe(p1.fp);
    const w = await loadPlanProject(b.id);
    expect(w.ok && w.project.files['index.html']).toContain('はじめ');
    expect(await storage.getProject('p1')).toEqual(before);
    expect(shown()).toContain('A の続き');
    expect(hv().sel).toBe(planWork(b.id));
  });
});

describe('しまう・名前とメモ（5-02）', () => {
  it('メインと編集中の案はしまえない。ほかの案はしまえて、地点と素材は変わらない', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, '別案');
    const main = head().mainPlanId;
    expect(await setPlanArchived(main, true)).toContain('メインの案はしまえません');
    const before = structuredClone([...mem.raw('points').values(), ...mem.raw('blobs').values(), ...mem.raw('works').values()]);
    expect(await setPlanArchived(b.id, true)).toBeNull();
    expect(head().plans.find((p) => p.id === b.id)?.archived).toBe(true);
    expect([...mem.raw('points').values(), ...mem.raw('blobs').values(), ...mem.raw('works').values()]).toEqual(before);
    // しまってある案には切り替えられない。再表示すれば切り替えられる
    expect(await switchToPlan(b.id)).toBe(false);
    expect(await setPlanArchived(b.id, false)).toBeNull();
    expect(await switchToPlan(b.id)).toBe(true);
    expect(await setPlanArchived(b.id, true)).toContain('編集中の案はしまえません');
  });

  it('案の名前とメモ：ほかのタブが先に変えていたら上書きせず、最新を返す', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, '別案');
    const start = { name: '別案', memo: '' };
    expect(await savePlanText(b.id, { name: '別案', memo: 'タブA' }, start)).toBeNull();
    const r = await savePlanText(b.id, { name: 'タブB', memo: '' }, start);
    expect(r?.latest).toEqual({ name: '別案', memo: 'タブA' });
    expect(head().plans.find((p) => p.id === b.id)).toMatchObject({ name: '別案', memo: 'タブA' });
  });
});

describe('切り替え：案ごとの中身', () => {
  it('3 つの案で編集と切り替えを繰り返しても、HTML・素材・Map・並び順・改名前の名前が混ざらない', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const c = await branch(p1.id, 'C');
    const a = head().editingPlanId;
    // A：見出しと画像
    edit('A1');
    st().setAsset('images/hero.png', IMG_B);
    st().applyMap({ v: 1, pos: { 'index.html': { x: 10, y: 10 } }, parent: {}, groups: [], memos: [], concepts: [], tentative: [] } as never, { label: 'Map A' } as never);
    expect(await switchToPlan(b.id)).toBe(true);
    expect(shown()).toContain('はじめ');
    expect(st().project!.assets['images/hero.png']).toBe(IMG_A);
    expect((st().project!.meta.map as { pos?: Record<string, unknown> } | undefined)?.pos?.['index.html']).toBeUndefined();
    // B：ページを足し、素材の名前を変えた印を残す
    st().applyFiles({ 'index.html': html('B1'), 'menu.html': html('メニュー') }, { label: 'B1' });
    st().setAssets({ 'images/hero-b.png': IMG_A }, { 'images/hero.png': 'images/hero-b.png' });
    expect(await switchToPlan(c.id)).toBe(true);
    edit('C1');
    expect(await switchToPlan(a)).toBe(true);
    expect(shown()).toContain('A1');
    expect(st().project!.assets['images/hero.png']).toBe(IMG_B);
    expect(st().project!.files['menu.html']).toBeUndefined();
    expect((st().project!.meta.map as { pos: Record<string, unknown> }).pos['index.html']).toEqual({ x: 10, y: 10 });
    expect(await switchToPlan(b.id)).toBe(true);
    expect(shown()).toContain('B1');
    expect(st().project!.files['menu.html']).toBeDefined();
    expect(st().project!.assets).toEqual({ 'images/hero-b.png': IMG_A });
    expect(st().project!.meta.retiredAssets).toEqual({ 'images/hero.png': 'images/hero-b.png' });
    expect(await switchToPlan(c.id)).toBe(true);
    expect(shown()).toContain('C1');
    // 同じパスの別の画像は、どちらも残る（blobs は 2 つ）
    expect(mem.raw('blobs').size).toBe(2);
    // 保存してある projects は、いつも編集中の案
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('C1');
    // 地点は変わらない
    expect(head().points.map((p) => p.fp)).toEqual([p1.fp]);
  });

  it('切り替えは元に戻すの記録に入らない。案ごとに記録が残り、戻れば続きから戻せる（5-05）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const a = head().editingPlanId;
    edit('A1');
    edit('A2');
    edit('A3');
    expect(st().past.length).toBe(3);
    expect(await switchToPlan(b.id)).toBe(true);
    expect(st().past.length).toBe(0);
    edit('B1');
    expect(await switchToPlan(a)).toBe(true);
    expect(st().past.length).toBe(3);
    st().undo();
    expect(shown()).toContain('A2');
    expect(stashedUndo(b.id)?.past.length).toBe(1);
    expect(await switchToPlan(b.id)).toBe(true);
    st().undo();
    expect(shown()).toContain('はじめ');
  });

  it('編集中ではない案の記録は合わせて上限まで。超えたら長く使っていない案の古い方から捨て、戻ったときに知らせる（5-06）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const c = await branch(p1.id, 'C');
    const a = head().editingPlanId;
    for (let i = 0; i < 150; i++) edit(`A${i}`);
    expect(await switchToPlan(b.id)).toBe(true);
    for (let i = 0; i < 100; i++) edit(`B${i}`);
    expect(await switchToPlan(c.id)).toBe(true);
    const total = (stashedUndo(a)?.past.length ?? 0) + (stashedUndo(b.id)?.past.length ?? 0);
    expect(total).toBe(PLAN_UNDO_LIMIT);
    expect(stashedUndo(b.id)?.past.length).toBe(100); // 新しく使った案は残る
    expect(await switchToPlan(a)).toBe(true);
    expect(st().past.length).toBe(100);
    expect(toastText()).toContain('一部だけ残っています');
  });
});

describe('切り替えの安全性', () => {
  it('保存の待ち（自動保存の前）の変更は、元の案に保存されてから切り替わる（5-14）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const a = head().editingPlanId;
    edit('保存前の変更');
    expect(st().saveState).toBe('pending');
    expect(await switchToPlan(b.id)).toBe(true);
    expect(shown()).toContain('はじめ');
    const w = await loadPlanProject(a);
    expect(w.ok && w.project.files['index.html']).toContain('保存前の変更');
  });

  it('切り替えの途中は編集・画像の読み込みを受け付けず、終わったら新しい案の回になる（4-10・5-07・5-12）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const ticket = editTicket()!;
    const going = switchToPlan(b.id);
    expect(st().hold).toContain('切り替えています');
    edit('切り替え中の入力');
    st().setAsset('images/new.png', IMG_B);
    st().undo();
    expect(editTicket()).toBeNull();
    expect(sameSession(ticket)).toBe(false);
    // 途中で読み込みが終わった画像のお知らせは、切り替えのお知らせで消さない
    useToast.getState().show('読み込んでいる間に、制作物や案の切り替えがあったため、読み込み中だった画像（late.png）は追加していません');
    expect(await going).toBe(true);
    expect(toastText()).toContain('切り替えました');
    expect(toastText()).toContain('late.png');
    expect(st().hold).toBeNull();
    expect(shown()).toContain('はじめ');
    expect(st().project!.assets['images/new.png']).toBeUndefined();
    expect(sameSession(ticket)).toBe(false); // 前の回の読み込みの結果は入らない
    const w = await loadPlanProject(head().plans[0].id);
    expect(w.ok && w.project.files['index.html']).not.toContain('切り替え中の入力');
  });

  it('切り替えのトランザクションが失敗したら、projects・works・head は前のまま。元の案で編集と保存を続けられる（5-13）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    edit('A の編集');
    await projectSaves.flush(st().saveSession);
    const before = structuredClone({ projects: [...mem.raw('projects').values()], works: [...mem.raw('works').values()], histories: [...mem.raw('histories').values()] });
    failTx((n, mode) => mode === 'readwrite' && n.includes('works') && n.includes('projects'), quota());
    expect(await switchToPlan(b.id)).toBe(false);
    expect(toastText()).toContain('容量が足りない');
    expect({ projects: [...mem.raw('projects').values()], works: [...mem.raw('works').values()], histories: [...mem.raw('histories').values()] }).toEqual(before);
    expect(st().hold).toBeNull();
    expect(shown()).toContain('A の編集');
    edit('失敗のあとの編集');
    expect(await projectSaves.flush(st().saveSession)).toBe(true);
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('失敗のあとの編集');
    // もう一度押せば切り替えられる
    expect(await switchToPlan(b.id)).toBe(true);
  });

  it('ほかのタブが先に保存していたら切り替えない。古いタブの保存は、切り替えのあとの案を上書きしない（5-15）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const a = head().editingPlanId;
    // タブ 2 が保存した（印が進む）
    const other = (await storage.getProject('p1'))!;
    await storage.putProject({ ...other, files: { ...other.files, 'index.html': html('タブ2') }, meta: { ...other.meta, updatedAt: other.meta.updatedAt + 5 } });
    expect(await switchToPlan(b.id)).toBe(false);
    expect(toastText()).toContain('ほかのタブ');
    expect(head().editingPlanId).toBe(a);
    // 開き直してから切り替える。そのあと、古い印のままの保存は止まる
    st().openProject((await storage.getProject('p1'))!);
    const oldStamp = st().project!.meta.updatedAt;
    expect(await switchToPlan(b.id)).toBe(true);
    const stale = { ...st().project!, files: { 'index.html': html('古いタブ') } };
    await expect(storage.putProject(stale, { stamp: oldStamp })).rejects.toMatchObject({ name: 'SaveConflictError' });
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('はじめ');
  });

  it('ほかのタブで編集中の案が変わっていたら、切り替えずに履歴を読み直す', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const c = await branch(p1.id, 'C');
    // 別のタブが C に切り替えた（head だけを進めて再現）
    const [k, r] = [...mem.raw('histories').entries()][0] as [string, { key: never; value: HistoryHead }];
    const h = r.value;
    mem.raw('histories').set(k, { ...r, value: { ...h, rev: h.rev + 1, editingPlanId: c.id, workEpoch: h.workEpoch + 1 } });
    const a = st().planBind.planId ?? head().plans[0].id;
    expect(await switchToPlan(b.id)).toBe(false);
    expect(toastText()).toContain('編集中の案が切り替わりました');
    expect(shown()).toContain('はじめ');
    // 画面の案は、このタブの中身の案のまま（最新の履歴の C にしない）。古い中身で上書きしないよう、保存は止める
    expect(head().editingPlanId).toBe(a);
    expect(hv().stale).toBe('C');
    expect(st().saveError?.kind).toBe('conflict');
  });

  it('A→B→A を続けて押しても、2 つ目は 1 つ目が終わるまで始まらず、中身が混ざらない', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const a = head().editingPlanId;
    edit('A だけ');
    const first = switchToPlan(b.id);
    const second = switchToPlan(a); // 切り替え中は受け付けない
    expect(await second).toBe(false);
    expect(await first).toBe(true);
    expect(shown()).toContain('はじめ');
    expect(await switchToPlan(a)).toBe(true);
    expect(shown()).toContain('A だけ');
    expect(await switchToPlan(b.id)).toBe(true);
    expect(shown()).toContain('はじめ');
  });

  it('切り替え先の画像のデータがない・壊れているときは切り替えない（今の案はそのまま）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const blobs = mem.raw('blobs');
    const [k, r] = [...blobs.entries()][0] as [string, { key: never; value: { data: string } }];
    blobs.set(k, { ...r, value: { ...r.value, data: IMG_B } }); // 壊す（hash と中身が合わない）
    expect(await switchToPlan(b.id)).toBe(false);
    expect(toastText()).toContain('壊れている');
    expect(toastText()).toContain('images/hero.png');
    blobs.delete(k);
    expect(await switchToPlan(b.id)).toBe(false);
    expect(toastText()).toContain('見つからない');
    expect(head().editingPlanId).not.toBe(b.id);
  });

  it('Page Flow の下書き：「編集に戻る」なら何も変わらず下書きも残る。捨てて切り替えたときだけ消える（5-16）', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    useFlowView.getState().setDraft({ session: st().saveSession, base: { text: 'お店' }, value: 'menu.html' } as never, 'l1');
    answers.list = ['cancel'];
    expect(await switchToPlan(b.id)).toBe(false);
    expect(Object.keys(useFlowView.getState().drafts)).toEqual(['l1']);
    expect(head().editingPlanId).not.toBe(b.id);
    // 保存に失敗して切り替えられなかったときも、下書きは残る
    answers.list = ['ok'];
    failTx((n, mode) => mode === 'readwrite' && n.includes('works') && n.includes('projects'), quota());
    expect(await switchToPlan(b.id)).toBe(false);
    expect(Object.keys(useFlowView.getState().drafts)).toEqual(['l1']);
    answers.list = ['ok'];
    expect(await switchToPlan(b.id)).toBe(true);
    expect(useFlowView.getState().drafts).toEqual({});
  });

  it('読み込み直したあとは、保存されている編集中の案が開き、各案の中身はそのまま', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const a = head().editingPlanId;
    edit('A 最後');
    expect(await switchToPlan(b.id)).toBe(true);
    edit('B 最後');
    await projectSaves.flush(st().saveSession);
    // 読み込み直し（画面の状態を捨てて、保存先から開く）
    st().closeEditor();
    resetHistoryView();
    const opened = (await loadProjectBound('p1'))!;
    st().openProject(opened.project, opened.bind);
    await hv().load('p1', true);
    expect(head().editingPlanId).toBe(b.id);
    expect(hv().stale).toBeNull();
    expect(shown()).toContain('B 最後');
    expect(st().past.length).toBe(0);
    expect(await switchToPlan(a)).toBe(true);
    expect(shown()).toContain('A 最後');
    expect(hv().sel).toBe(WORK);
  });
});

describe('書き出す案の中身（5-17・J-08）', () => {
  it('ほかの案は、その案の保存した作業と素材だけ。編集中の案は画面の最新', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    expect(await switchToPlan(b.id)).toBe(true);
    st().setAssets({ 'images/b-only.png': IMG_B }, {});
    st().applyFiles({ 'index.html': '<img src="images/b-only.png">' }, { label: 'B' });
    const a = head().plans[0].id;
    const ra = await loadPlanProject(a);
    expect(ra.ok && ra.project.assets).toEqual({ 'images/hero.png': IMG_A });
    expect(ra.ok && ra.project.files['index.html']).toContain('はじめ');
    const rb = await loadPlanProject(b.id);
    expect(rb.ok && rb.project).toBe(st().project); // 画面の最新（保存していない変更も入る）
  });

  it('控えの recovery.json に、編集中の案の名前と ID が入る（version は 1 のまま）', () => {
    const j = JSON.parse(recoveryJson(st().project!, { id: 'pl_x', name: 'B 案' }));
    expect(j.version).toBe(1);
    expect(j.plan).toEqual({ id: 'pl_x', name: 'B 案' });
    expect('plan' in JSON.parse(recoveryJson(st().project!))).toBe(false);
  });
});

describe('履歴マップの折りたたみ（DH-10）', () => {
  it('保存データ・元に戻すの記録は変わらず、切り替えた案は開く。別の制作物を開くと戻る', async () => {
    const p1 = await point('最初');
    const b = await branch(p1.id, 'B');
    const before = JSON.stringify(rows('histories'));
    const stamp = (await storage.getProject('p1'))!.meta.updatedAt;
    const past = st().past.length;
    hv().fold(b.id, true);
    hv().fold(head().plans[0].id, true);
    expect(Object.keys(hv().folded).length).toBe(2);
    expect(JSON.stringify(rows('histories'))).toBe(before);
    expect((await storage.getProject('p1'))!.meta.updatedAt).toBe(stamp);
    expect(st().past.length).toBe(past);
    expect(await switchToPlan(b.id)).toBe(true);
    expect(hv().folded[b.id]).toBeUndefined(); // 編集する案は見失わないように開く
    hv().fold(b.id, false);
    resetHistoryView();
    expect(hv().folded).toEqual({});
  });
});
