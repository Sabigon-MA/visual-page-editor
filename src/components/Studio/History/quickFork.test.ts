// @vitest-environment node
// UX-04「＋ 別案を試す」：保存地点がなくても、いまの作業から案を作ってすぐ切り替える。
// メモリーの IndexedDB と本物のストアで、0 地点・名前・分かれ目・元に戻す・失敗・ほかのタブ・2 回押し・下書き・
// 0 地点での比較・切り替え・メイン・最初の地点・削除・名前の変更・複製・控えを確かめる
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryIdb, type MemoryDatabase } from '../../../store/memoryIdb';
import type { DocProject } from '../../../doc/types';
import type { HistoryHead, PlanInfo } from '../../../history/types';

let mem: MemoryDatabase;
beforeAll(() => {
  mem = installMemoryIdb();
});
const answers = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('../../Dialog/confirm', () => ({
  choiceDialog: vi.fn(async () => answers.list.shift() ?? 'cancel'),
  confirmDialog: vi.fn(async () => (answers.list.shift() ?? 'cancel') === 'ok'),
  promptDialog: vi.fn(),
}));

const storage = await import('../../../store/docStorage');
const { useStudio, projectSaves, stashedUndo } = await import('../../../store/studio');
const { useHistoryView, resetHistoryView, WORK } = await import('../../../store/historyView');
const { useFlowView } = await import('../../../store/flowView');
const { useToast } = await import('../../common/Toast');
const { savePoint } = await import('./ops');
const { quickFork, quickForkBlocked, switchToPlan, savePlanText, loadPlanProject, planWork } = await import('./planOps');
const { askMain, makeMain } = await import('./adoptOps');
const { deleteImpact, runDelete } = await import('./manageOps');
const { defaultPair, openCompare } = await import('./compareOps');
const { originText } = await import('./HistoryWorkspace');
const { quickPlanName } = await import('../../../history/head');
const { readHead } = await import('../../../history/head');
const { loadProjectBound } = await import('../../../history/historyDB');
const { recoveryJson } = await import('../actions');

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();
const IMG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1><img src="images/hero.png"></body></html>`;
const project = (): DocProject => ({ version: 2, id: 'p1', name: '凪の庭', files: { 'index.html': html('はじめ'), 'about.html': html('案内') }, assets: { 'images/hero.png': IMG_A }, meta: { createdAt: 1, updatedAt: 100, pageOrder: ['about.html', 'index.html'], map: { v: 1, pos: { 'index.html': { x: 5, y: 6 } }, parent: {}, groups: [], memos: [], concepts: [], tentative: [] } } as never });
const shown = () => st().project!.files['index.html'];
const head = () => hv().head as HistoryHead;
const plan = (id: string) => head().plans.find((p) => p.id === id) as PlanInfo;
const toastText = () => useToast.getState().toast?.message ?? '';
const edit = (t: string) => st().applyFiles({ 'index.html': html(t) }, { label: t });
const rows = (name: string) => [...mem.raw(name).values()].map((r) => (r as unknown as { value: Record<string, unknown> }).value);
const snapshotDb = () => JSON.stringify(['projects', 'histories', 'works', 'points', 'blobs'].map((n) => rows(n)));
const quota = () => Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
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
// 別案のトランザクション（projects・histories・works・blobs を書く。points は書かない）
const forkTx = (n: string[], mode: string) => mode === 'readwrite' && n.includes('projects') && n.includes('works') && n.includes('histories') && !n.includes('points');

async function open() {
  await storage.putProject(project());
  st().openProject((await storage.getProject('p1'))!);
  await hv().load('p1', true);
}
async function fork() {
  const id = await quickFork();
  expect(id, toastText()).not.toBeNull();
  return plan(id!);
}

beforeEach(async () => {
  if (st().project) st().closeEditor();
  resetHistoryView();
  for (const s of mem.stores.values()) s.rows.clear();
  answers.list = [];
  useToast.getState().hide();
  useFlowView.getState().set({ drafts: {} });
  await open();
});

describe('保存地点が 0 のとき', () => {
  it('押すだけで、いまの作業を「デザイン案 1」、新しい案を「デザイン案 2」にして切り替える。地点は作らない。中身・素材・Map・並び順はそのまま。確認は出さない', async () => {
    edit('A1');
    edit('A2');
    st().setPage('about.html');
    expect(hv().head).toBeNull();
    await projectSaves.flush(st().saveSession);
    const before = (await storage.getProject('p1'))!;
    const b = await fork();
    expect(answers.list).toEqual([]); // 確認の画面は呼ばれていない（呼ばれたら 'cancel' で止まる）
    expect(b.name).toBe('デザイン案 2');
    const h = head();
    expect(h.points).toEqual([]);
    expect(h.plans.length).toBe(2);
    const a = h.plans.find((p) => p.id !== b.id)!;
    expect(a).toMatchObject({ name: 'デザイン案 1', fromPointId: null, basePointId: null }); // 「メイン」は札。名前とは別
    expect(a.fromPlanId).toBeUndefined();
    expect(h.mainPlanId).toBe(a.id); // メインは変えない
    expect(h.editingPlanId).toBe(b.id);
    expect(b).toMatchObject({ fromPointId: null, basePointId: null, fromPlanId: a.id });
    expect(typeof b.fromFp).toBe('string');
    // 画面：同じページのまま、同じ中身
    expect(st().page).toBe('about.html');
    expect(shown()).toContain('A2');
    expect(st().planBind).toEqual({ planId: b.id, epoch: h.workEpoch });
    // 保存：projects は同じ中身（印だけ進む）。元の案の作業は works に、同じ指紋で
    const after = (await storage.getProject('p1'))!;
    expect(after.files).toEqual(before.files);
    expect(after.assets).toEqual(before.assets);
    expect(after.meta.map).toEqual(before.meta.map);
    expect(after.meta.pageOrder).toEqual(before.meta.pageOrder);
    expect(after.meta.updatedAt).toBeGreaterThan(before.meta.updatedAt);
    const works = rows('works');
    expect(works.map((w) => w.planId)).toEqual([a.id]);
    expect(works[0].fp).toBe(b.fromFp);
    expect(rows('points')).toEqual([]);
    // 素材は 1 つだけ（同じ画像を 2 つ持たない）
    expect(mem.raw('blobs').size).toBe(1);
    // 新しい案の元に戻すは空。元の案の記録は元の案に残る
    expect(st().past.length).toBe(0);
    expect(stashedUndo(a.id)?.past.length).toBe(2);
    expect(toastText()).toContain('「デザイン案 2」を作って切り替えました');
    // 読み込み直しても同じ（保存した履歴の名前・メイン・編集中）
    resetHistoryView();
    await hv().load('p1', true);
    expect(head().plans.map((p) => p.name)).toEqual(['デザイン案 1', 'デザイン案 2']);
    expect(head().mainPlanId).toBe(a.id);
    expect(head().editingPlanId).toBe(b.id);
  });

  it('続けて押すと「デザイン案 3」「デザイン案 4」。名前は重ならず、今ある案の名前は変えない', async () => {
    const b1 = await fork();
    edit('B1');
    const b2 = await fork();
    const b3 = await fork();
    expect([b1.name, b2.name, b3.name]).toEqual(['デザイン案 2', 'デザイン案 3', 'デザイン案 4']);
    expect(plan(b2.id).fromPlanId).toBe(b1.id);
    expect(plan(b3.id).fromPlanId).toBe(b2.id);
    expect(head().plans.map((p) => p.name)).toEqual(['デザイン案 1', 'デザイン案 2', 'デザイン案 3', 'デザイン案 4']);
    // 名前を変えた・しまった案の名前とも重ならない
    // 次は「デザイン案 5」。名前を変えた・しまった案の名前とも重ならない
    expect(quickPlanName(head())).toBe('デザイン案 5');
    expect(await savePlanText(b1.id, { name: 'デザイン案 5', memo: '' }, { name: 'デザイン案 2', memo: '' })).toBeNull();
    expect(quickPlanName(head())).toBe('デザイン案 6');
    const h = { ...head(), plans: [...head().plans, { ...b1, id: 'pl_x', name: 'デザイン案 6', archived: true }] };
    expect(quickPlanName(h)).toBe('デザイン案 7');
    // 利用者が付けた名前・以前の既定の名前（「メインの案」）の案があっても、その名前は変えない
    expect(head().plans.map((p) => p.name)).toEqual(['デザイン案 1', 'デザイン案 5', 'デザイン案 3', 'デザイン案 4']);
  });

  it('元の案に戻ると、元の中身と元に戻すの記録が戻る。新しい案の続きもそのまま', async () => {
    edit('A1');
    const a = st().planBind;
    expect(a.planId).toBeNull();
    const b = await fork();
    const aid = head().plans.find((p) => p.id !== b.id)!.id;
    edit('B1');
    expect(await switchToPlan(aid)).toBe(true);
    expect(shown()).toContain('A1');
    expect(st().past.length).toBe(1);
    st().undo();
    expect(shown()).toContain('はじめ');
    expect(await switchToPlan(b.id)).toBe(true);
    expect(shown()).toContain('B1');
    expect(st().past.length).toBe(1); // B1 の 1 回だけ（A の記録は混ざらない）
  });

  it('比較・メインにする・読み込み直し：地点が 0 でも使える', async () => {
    const b = await fork();
    edit('B1');
    await projectSaves.flush(st().saveSession);
    const aid = head().mainPlanId;
    // 比較：もう一方の案のいまの作業と比べる
    expect(defaultPair()).toEqual([planWork(aid), WORK]);
    expect(await openCompare(planWork(aid), WORK)).toBe(true);
    expect(hv().cmp).toMatchObject({ a: planWork(aid), b: WORK });
    hv().set({ cmp: null });
    const other = await loadPlanProject(aid);
    expect(other.ok && other.project.files['index.html']).toContain('はじめ');
    // メインにする（編集中の新しい案を採用）
    askMain(b.id);
    expect(await makeMain(hv().mainAsk!)).toBeNull();
    expect(head().mainPlanId).toBe(b.id);
    // 読み込み直しても、編集中の案と中身が正しく結び付く
    const bound = (await loadProjectBound('p1'))!;
    expect(bound.bind.planId).toBe(b.id);
    expect(bound.project.files['index.html']).toContain('B1');
  });

  it('最初の地点：新しい案で保存すると、その案の最初の地点になる（分かれ目は作らない）。案の名前は変えない', async () => {
    const b = await fork();
    edit('B1');
    expect(await savePoint({ name: 'B の地点', memo: '', page: 'index.html' })).toBeNull();
    const pt = head().points[0];
    expect(pt).toMatchObject({ planId: b.id, parentId: null, name: 'B の地点' });
    expect(plan(b.id)).toMatchObject({ name: 'デザイン案 2', basePointId: pt.id, fromPlanId: head().mainPlanId });
    // 元の案に戻って保存しても、その案の地点として残る
    expect(await switchToPlan(head().mainPlanId)).toBe(true);
    expect(await savePoint({ name: 'A の地点', memo: '', page: 'index.html' })).toBeNull();
    expect(head().points.map((p) => [p.name, p.planId])).toEqual([['B の地点', b.id], ['A の地点', head().mainPlanId]]);
  });
});

describe('分かれ目の記録（偽りの分かれ目を見せない）', () => {
  it('元にした地点と中身が同じなら、その地点を分かれ目にする。足す項目はない。地点は増えない', async () => {
    expect(await savePoint({ name: '最初', memo: '', page: 'index.html', planName: 'メインの案' })).toBeNull();
    const p1 = head().points[0];
    const b = await fork();
    expect(b).toMatchObject({ fromPointId: p1.id, basePointId: p1.id });
    expect('fromPlanId' in b).toBe(false);
    expect('fromFp' in b).toBe(false);
    expect(head().points.length).toBe(1);
    expect(originText(head(), b)).toBe('「メインの案」の「最初」から分かれた案');
  });

  it('地点のあとに変えていたら、分かれ目の地点は作らず、元の案と指紋だけを残す', async () => {
    expect(await savePoint({ name: '最初', memo: '', page: 'index.html', planName: 'メインの案' })).toBeNull();
    edit('A1');
    const b = await fork();
    expect(b).toMatchObject({ fromPointId: null, basePointId: null, fromPlanId: head().mainPlanId });
    expect(head().points.length).toBe(1);
    expect(originText(head(), b)).toBe('「メインの案」の作業から（保存地点なし）');
  });

  it('「最初の案」と出すのは、本当に最初の案だけ', async () => {
    const b = await fork();
    const a = plan(head().mainPlanId);
    expect(originText(head(), a)).toBe('最初の案');
    expect(originText(head(), b)).not.toBe('最初の案');
  });

  it('元の案の名前を変えても、今の名前で正しく追える。元の案を削除しても、派生した案は壊れず、説明が出る', async () => {
    const b = await fork();
    const aid = head().mainPlanId;
    expect(await savePlanText(aid, { name: '最初のデザイン', memo: '' }, { name: 'デザイン案 1', memo: '' })).toBeNull();
    expect(originText(head(), plan(b.id))).toBe('「最初のデザイン」の作業から（保存地点なし）');
    // 元の案を消すには、メインを移す（メインと編集中の案は消せない）
    askMain(b.id);
    expect(await makeMain(hv().mainAsk!)).toBeNull();
    const imp = await deleteImpact({ kind: 'plan', id: aid });
    expect('error' in imp ? imp.error : imp.blocked).toBeNull();
    expect(await runDelete({ kind: 'plan', id: aid }, imp as never)).toEqual({ ok: true });
    expect(head().plans.map((p) => p.id)).toEqual([b.id]);
    expect(originText(head(), plan(b.id))).toBe('分かれ元の案は削除されています（保存地点なしで分かれた案）');
    expect(readHead(rows('histories')[0]).kind).toBe('ok');
    // 消した案の作業はなくなり、素材はいまの案が使うので残る
    expect(rows('works')).toEqual([]);
    edit('B2');
    expect(await savePoint({ name: 'B', memo: '', page: 'index.html' })).toBeNull();
    expect(quickForkBlocked()).toBeNull();
    const c = await fork();
    expect(plan(c.id).fromPointId).toBe(head().points[0].id);
  });

  it('地点の削除の保護：「別案を試す」で地点を分かれ目にした案があれば、その地点は消せない', async () => {
    expect(await savePoint({ name: '最初', memo: '', page: 'index.html', planName: 'メインの案' })).toBeNull();
    const p1 = head().points[0];
    await fork();
    const imp = await deleteImpact({ kind: 'point', id: p1.id });
    expect('error' in imp ? '' : imp.blocked).toContain('デザイン案 2');
    expect(head().plans.map((p) => p.name)).toEqual(['メインの案', 'デザイン案 2']); // 以前の既定の名前の案は、そのまま
  });
});

describe('安全性', () => {
  it('保存に失敗したら何も変わらない：元の案のまま、ページ・中身・元に戻すもそのまま（0 地点）', async () => {
    edit('A1');
    st().setPage('about.html');
    await projectSaves.flush(st().saveSession);
    const before = snapshotDb();
    failTx(forkTx, new Error('書き込みに失敗'));
    expect(await quickFork()).toBeNull();
    expect(toastText()).toContain('別案を作れませんでした。何も変わっていません');
    expect(snapshotDb()).toBe(before);
    expect(hv().head).toBeNull();
    expect(st().planBind.planId).toBeNull();
    expect(st().page).toBe('about.html');
    expect(shown()).toContain('A1');
    expect(st().past.length).toBe(1);
    expect(st().hold).toBeNull();
    // 続けて編集・保存できる
    edit('A2');
    await projectSaves.flush(st().saveSession);
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('A2');
  });

  it('容量が足りないときも何も変わらず、理由を知らせる（地点あり）', async () => {
    expect(await savePoint({ name: '最初', memo: '', page: 'index.html', planName: 'メインの案' })).toBeNull();
    edit('A1');
    await projectSaves.flush(st().saveSession);
    const before = snapshotDb();
    const a = head().editingPlanId;
    failTx(forkTx, quota());
    expect(await quickFork()).toBeNull();
    expect(toastText()).toContain('容量が足りない');
    expect(snapshotDb()).toBe(before);
    expect(head().editingPlanId).toBe(a);
    expect(head().plans.length).toBe(1);
  });

  it('2 回続けて押しても、案は 1 つだけ', async () => {
    const [x, y] = await Promise.all([quickFork(), quickFork()]);
    expect([x, y].filter(Boolean).length).toBe(1);
    expect(head().plans.length).toBe(2);
    expect(toastText()).not.toBe('');
  });

  it('切り替え中は押せない（理由が出る）', async () => {
    st().set({ hold: '切り替えています…' });
    expect(quickForkBlocked()).toContain('切り替えています');
    st().set({ hold: null });
    expect(quickForkBlocked()).toBeNull();
  });

  it('ほかのタブが先に保存していたら作らない（古い状態で上書きしない）', async () => {
    const other = (await storage.getProject('p1'))!;
    await storage.putProject({ ...other, files: { ...other.files, 'index.html': html('タブ2') }, meta: { ...other.meta, updatedAt: other.meta.updatedAt + 5 } });
    const before = snapshotDb();
    expect(await quickFork()).toBeNull();
    expect(toastText()).toContain('ほかのタブ');
    expect(snapshotDb()).toBe(before);
  });

  it('ほかのタブが先に履歴を作っていたら作らない（2 つのタブで同時に最初の履歴を作らない）', async () => {
    // タブ 2 が「別案を試す」を先に押した（このタブは履歴のない状態で開いている）
    const tab2 = (await storage.getProject('p1'))!;
    const { writeQuickFork } = await import('../../../history/historyDB');
    const { prepareSnapshot } = await import('../../../history/snapshot');
    await writeQuickFork({ projectId: 'p1', stamp: tab2.meta.updatedAt, expectRev: null, expectEpoch: null, fromPlanId: null, current: await prepareSnapshot(tab2), plan: { id: 'pl_tab2', name: 'デザイン案 1' }, firstPlanId: 'pl_tab2a', now: 5 });
    const before = snapshotDb();
    expect(await quickFork()).toBeNull();
    expect(snapshotDb()).toBe(before);
    expect(toastText()).toContain('ほかのタブ');
  });

  it('ほかのタブで編集中の案が切り替わっていたら作らない', async () => {
    const b = await fork();
    const aid = head().mainPlanId;
    // 別のタブが元の案に切り替えた（head だけを進めて再現）
    const [k, r] = [...mem.raw('histories').entries()][0] as [string, { key: never; value: HistoryHead }];
    mem.raw('histories').set(k, { ...r, value: { ...r.value, rev: r.value.rev + 1, editingPlanId: aid, workEpoch: r.value.workEpoch + 1 } });
    const before = snapshotDb();
    expect(await quickFork()).toBeNull();
    expect(toastText()).toContain('編集中の案が切り替わりました');
    expect(snapshotDb()).toBe(before);
    expect(head().editingPlanId).toBe(b.id);
  });

  it('古いタブの保存は、別案を作ったあとの中身を上書きしない', async () => {
    const oldStamp = st().project!.meta.updatedAt;
    await fork();
    const stale = { ...st().project!, files: { 'index.html': html('古いタブ') } };
    await expect(storage.putProject(stale, { stamp: oldStamp })).rejects.toMatchObject({ name: 'SaveConflictError' });
  });

  it('Page Flow の下書き：「編集に戻る」なら作らず下書きも残る。捨てたときだけ消える。失敗したときも残る', async () => {
    useFlowView.getState().setDraft({ session: st().saveSession, base: { text: 'お店' }, value: 'menu.html' } as never, 'l1');
    answers.list = ['cancel'];
    expect(await quickFork()).toBeNull();
    expect(Object.keys(useFlowView.getState().drafts)).toEqual(['l1']);
    expect(hv().head).toBeNull();
    answers.list = ['ok'];
    failTx(forkTx, quota());
    expect(await quickFork()).toBeNull();
    expect(Object.keys(useFlowView.getState().drafts)).toEqual(['l1']);
    answers.list = ['ok'];
    expect(await quickFork()).not.toBeNull();
    expect(useFlowView.getState().drafts).toEqual({});
  });

  it('自動保存が失敗しているときは作らない', async () => {
    st().set({ saveState: 'error', saveError: { kind: 'other', message: '保存できません' } as never });
    expect(quickForkBlocked()).toContain('自動保存に失敗');
    expect(await quickFork()).toBeNull();
    expect(hv().head).toBeNull();
  });

  it('控え（復旧用の情報）と複製：0 地点の履歴があっても、いまの案の中身だけを扱う', async () => {
    edit('A1');
    await fork();
    edit('B1');
    await projectSaves.flush(st().saveSession);
    expect(recoveryJson(st().project!)).toContain('pageOrder');
    const cur = (await storage.getProject('p1'))!;
    expect(cur.files['index.html']).toContain('B1');
    // 古い版の履歴（項目が足りない案）も、そのまま読める
    const h = rows('histories')[0] as unknown as HistoryHead;
    const old = { ...h, plans: h.plans.map(({ fromPlanId: _a, fromFp: _b, ...p }) => p) };
    expect(readHead(old).kind).toBe('ok');
    expect(originText(old as HistoryHead, old.plans[1] as PlanInfo)).toBe('分かれ目の記録がない案');
  });
});
