// @vitest-environment node
// 比較・復元・採用・削除・素材の修復（段階 6-6）を、メモリーの IndexedDB と本物のストアで確かめる
// （テスト計画 6-01〜6-18、5-03・5-04 の持ち越し）
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { installMemoryIdb, type MemoryDatabase } from '../../../store/memoryIdb';
import type { DocProject } from '../../../doc/types';
import type { HistoryHead, PointInfo } from '../../../history/types';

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
const { createBranch, switchToPlan, planWork } = await import('./planOps');
const { askMain, makeMain, revertMain } = await import('./adoptOps');
const { checkRestore, runRestore, needBackup, backupInfo } = await import('./restoreOps');
const { deleteImpact, runDelete, repairSource, runRepair, matchRepair, svgVariants } = await import('./manageOps');
const { openCompare, closeCompare, autoCompareMode, loadCompareMode, saveCompareMode, MODE_KEY } = await import('./compareOps');
const { pointView, scopedAssetUrl, releaseHistoryScope, liveHistoryUrls, resetPointData } = await import('./pointData');
const { loadProjectBound, loadBlobs, readHistoryUsage } = await import('../../../history/historyDB');
const { assetHash } = await import('../../../history/hash');

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();
const IMG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IMG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const IMG_C = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const html = (t: string, img = 'images/hero.png') => `<!DOCTYPE html><html><head><title>${t}</title></head><body><h1>${t}</h1><img src="${img}"></body></html>`;
const project = (): DocProject => ({ version: 2, id: 'p1', name: '凪の庭', files: { 'index.html': html('はじめ'), 'about.html': html('案内') }, assets: { 'images/hero.png': IMG_A }, meta: { createdAt: 1, updatedAt: 100 } });
const head = () => hv().head as HistoryHead;
const edit = (t: string) => st().applyFiles({ 'index.html': html(t) }, { label: t });
const toastText = () => useToast.getState().toast?.message ?? '';
const rows = (name: string) => [...mem.raw(name).values()].map((r) => (r as unknown as { value: Record<string, unknown> }).value);
const quota = () => Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });

async function open() {
  await storage.putProject(project());
  st().openProject((await storage.getProject('p1'))!);
  await hv().load('p1', true);
}
async function point(name: string): Promise<PointInfo> {
  const err = await savePoint({ name, memo: '', page: 'index.html', ...(hv().head ? {} : { planName: 'メインの案' }) });
  expect(err).toBeNull();
  return head().points[head().points.length - 1];
}
const flush = () => projectSaves.flush(st().saveSession);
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
const sameStores = (list: string[], want: string[]) => list.length === want.length && want.every((x) => list.includes(x));

beforeEach(async () => {
  if (st().project) st().closeEditor();
  resetHistoryView();
  resetPointData();
  for (const s of mem.stores.values()) s.rows.clear();
  answers.list = [];
  useToast.getState().hide();
  useFlowView.getState().set({ drafts: {} });
  await open();
});

describe('採用：メインにする（6-05・6-16）', () => {
  it('メインにすると mainPlanId だけが変わり、元のメインに戻せる。編集中の案・ファイルは変わらない', async () => {
    const p1 = await point('最初');
    expect(await createBranch(p1.id, { name: '別案', memo: '' })).toBeNull();
    const b = head().plans[1];
    const before = structuredClone(await storage.getProject('p1'));
    const h0 = structuredClone(head());
    askMain(b.id);
    expect(hv().mainAsk).toEqual({ planId: b.id, workUpdatedAt: b.workUpdatedAt });
    expect(await makeMain(hv().mainAsk!)).toBeNull();
    expect(head().mainPlanId).toBe(b.id);
    expect(head().editingPlanId).toBe(h0.editingPlanId);
    expect({ ...head(), mainPlanId: h0.mainPlanId, rev: h0.rev }).toEqual(h0);
    expect(await storage.getProject('p1')).toEqual(before);
    expect(toastText()).toContain('メインの案にしました');
    // 元のメインに戻す（通知から）
    await useToast.getState().toast!.action!.run();
    await vi.waitFor(() => expect(head().mainPlanId).toBe(h0.mainPlanId));
  });
  it('確かめたあとで案の作業が変わっていたら、メインにしない（確かめたものより新しい中身を採用しない）', async () => {
    const p1 = await point('最初');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    const err = await makeMain({ planId: b.id, workUpdatedAt: b.workUpdatedAt - 1 });
    expect(err).toContain('確かめたものより新しい中身を採用しない');
    expect(head().mainPlanId).not.toBe(b.id);
  });
  it('編集中の案：確かめたあとで編集したら止める。確かめたままならメインにする', async () => {
    const p1 = await point('最初');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    expect(await switchToPlan(b.id)).toBe(true);
    const ask = { planId: b.id, stamp: st().project!.meta.updatedAt };
    edit('確かめたあとの編集');
    expect(await makeMain(ask)).toContain('確かめたものより新しい中身');
    expect(await makeMain({ planId: b.id, stamp: st().project!.meta.updatedAt })).toBeNull();
    expect(head().mainPlanId).toBe(b.id);
  });
  it('元のメインに戻すのは、そのあとほかが変わっていたら行わない', async () => {
    const p1 = await point('最初');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    const main0 = head().mainPlanId;
    await makeMain({ planId: b.id, workUpdatedAt: b.workUpdatedAt });
    const rev = head().rev;
    await point('そのあとの地点');
    await revertMain(main0, 'メインの案', rev);
    expect(head().mainPlanId).toBe(b.id);
    expect(toastText()).toContain('戻していません');
  });
  it('地点から新しい案を作ってメインにする：新しい案がメイン、編集中の案は変わらない。中身はその地点と同じ指紋（6-16）', async () => {
    const p1 = await point('最初');
    edit('続き');
    await flush();
    const editing = head().editingPlanId;
    const before = structuredClone(await storage.getProject('p1'));
    expect(await createBranch(p1.id, { name: '最初からの案', memo: '' }, true)).toBeNull();
    const n = head().plans[head().plans.length - 1];
    expect(head().mainPlanId).toBe(n.id);
    expect(head().editingPlanId).toBe(editing);
    expect(await storage.getProject('p1')).toEqual(before);
    const w = rows('works').find((x) => x.planId === n.id)!;
    expect(w.fp).toBe(p1.fp);
    expect(toastText()).toContain('メインの案にしました');
  });
});

describe('復元（6-01〜6-13）', () => {
  it('退避が要るか：指紋が同じなら要らない・違う・元がない・計算できないときは要る（6-01）', async () => {
    const p1 = await point('最初');
    const plan = head().editingPlanId;
    expect((await needBackup('p1', head(), plan, p1.fp)).need).toBe(false);
    expect((await needBackup('p1', head(), plan, 'sha256-other')).need).toBe(true);
    expect((await needBackup('p1', head(), plan, null)).need).toBe(true);
    const h2 = { ...head(), plans: head().plans.map((p) => ({ ...p, basePointId: null })) };
    expect((await needBackup('p1', h2, plan, p1.fp)).need).toBe(true);
  });
  it('退避の名前・種類・restoreOf（6-02）', () => {
    const t = { id: 'pt_t', name: '初稿', createdAt: 5 } as PointInfo;
    const b = backupInfo(t, 'index.html', { fp: 'sha256-x', size: { text: 1, pages: 1, assets: 0, assetBytes: 0 } }, 99);
    expect(b).toMatchObject({ kind: 'backup', name: '初稿に戻す前', fp: 'sha256-x', restoreOf: { pointId: 'pt_t', name: '初稿', at: 99 } });
    expect(b.memo).toContain('「初稿」');
  });
  it('変更があるとき：退避してから戻す。ファイル・素材・Map・並び順が戻り、ほかの案は変わらない。id・名前・作成日時は今のまま。元に戻すの記録は空（6-04・6-07・6-08）', async () => {
    st().applyFiles({ 'index.html': html('初稿') }, { order: ['about.html', 'index.html'] });
    const p1 = await point('初稿');
    expect(await createBranch(p1.id, { name: '別案', memo: '' })).toBeNull();
    const other = rows('works')[0];
    edit('写真変更');
    st().setAsset('images/hero.png', IMG_B);
    st().setProjectName('凪の庭（新）');
    await flush();
    expect(st().past.length).toBeGreaterThan(0);
    const epoch0 = head().workEpoch;
    const r = await runRestore(p1.id, () => undefined);
    expect(r.ok).toBe(true);
    const saved = (await storage.getProject('p1'))!;
    expect(saved.files['index.html']).toBe(html('初稿'));
    expect(saved.assets['images/hero.png']).toBe(IMG_A);
    expect(saved.meta.pageOrder).toEqual(['about.html', 'index.html']);
    expect(saved).toMatchObject({ id: 'p1', name: '凪の庭（新）', meta: { createdAt: 1 } });
    expect(st().project!.files['index.html']).toBe(html('初稿'));
    expect(st().past).toEqual([]);
    expect(st().future).toEqual([]);
    expect(stashedUndo(head().editingPlanId)).toBeUndefined();
    // 退避
    const bk = head().points.find((p) => p.kind === 'backup')!;
    expect(bk).toMatchObject({ name: '初稿に戻す前', restoreOf: { pointId: p1.id } });
    expect(r.ok && r.backup?.id).toBe(bk.id);
    // head：回が変わり、元にした地点が戻した地点
    expect(head().workEpoch).toBe(epoch0 + 1);
    expect(head().plans.find((p) => p.id === head().editingPlanId)!.basePointId).toBe(p1.id);
    expect(st().planBind).toEqual({ planId: head().editingPlanId, epoch: epoch0 + 1 });
    // ほかの案の作業は変わらない
    expect(rows('works')[0]).toEqual(other);
    // 退避の地点には、戻す前の作業がそのまま入っている
    const v = await pointView('p1', bk);
    expect(v.ok && v.project.files['index.html']).toBe(html('写真変更'));
    expect(v.ok && v.project.assets['images/hero.png']).toBe(IMG_B);
    // 戻したあとも保存は続けられる（新しい回の保存の印）
    edit('戻したあとの編集');
    expect(await flush()).toBe(true);
    expect((await storage.getProject('p1'))!.files['index.html']).toBe(html('戻したあとの編集'));
  });
  it('いまの作業が最後の地点と同じなら、退避は作らない（6-01）', async () => {
    edit('初稿');
    const p1 = await point('初稿');
    edit('二稿');
    await point('二稿');
    const n = head().points.length;
    const c = await checkRestore(p1.id);
    expect('error' in c ? c.error : c.backup.need).toBe(false);
    const r = await runRestore(p1.id, () => undefined);
    expect(r.ok && r.backup).toBeNull();
    expect(head().points.length).toBe(n);
    expect(st().project!.files['index.html']).toBe(html('初稿'));
  });
  it('退避の保存に失敗したら、何も変わらない（6-09・6-18）', async () => {
    const p1 = await point('初稿');
    edit('変更');
    await flush();
    const before = structuredClone(await storage.getProject('p1'));
    const h0 = structuredClone(head());
    const past = st().past.length;
    failTx((n, m) => m === 'readwrite' && sameStores(n, ['histories', 'points', 'blobs']), quota());
    const r = await runRestore(p1.id, () => undefined);
    expect(r).toMatchObject({ ok: false, step: 'backup', quota: true });
    expect(!r.ok && r.message).toContain('戻す前の状態を記録に残せなかったため、復元は始めていません');
    expect(await storage.getProject('p1')).toEqual(before);
    expect(head()).toEqual(h0);
    expect(st().past.length).toBe(past);
    expect(st().hold).toBeNull();
  });
  it('復元の保存（トランザクション 2）に失敗したら、いまの作業・退避・元に戻すの記録が残る（6-10）', async () => {
    const p1 = await point('初稿');
    edit('変更');
    await flush();
    const before = structuredClone(await storage.getProject('p1'));
    const past = st().past.length;
    failTx((n, m) => m === 'readwrite' && sameStores(n, ['projects', 'histories', 'points', 'blobs']), new Error('書けませんでした'));
    const r = await runRestore(p1.id, () => undefined);
    expect(r).toMatchObject({ ok: false, step: 'restore' });
    expect(!r.ok && r.message).toContain('復元を取り消しました。いまの作業は、復元する前のままです。戻す前の状態の記録「初稿に戻す前」は残っています');
    expect(await storage.getProject('p1')).toEqual(before);
    expect(st().project!.files['index.html']).toBe(html('変更'));
    expect(st().past.length).toBe(past);
    await hv().load('p1', true);
    expect(head().points.some((p) => p.name === '初稿に戻す前' && p.kind === 'backup')).toBe(true);
    expect(st().hold).toBeNull();
    // そのまま編集と保存を続けられる
    edit('続き');
    expect(await flush()).toBe(true);
  });
  it('トランザクション 1 と 2 の間で止まった（再読み込み）：開き直すと、いまの作業は前のままで、退避だけがある（6-11）', async () => {
    const p1 = await point('初稿');
    edit('変更');
    await flush();
    failTx((n, m) => m === 'readwrite' && sameStores(n, ['projects', 'histories', 'points', 'blobs']), new Error('再読み込み'));
    await runRestore(p1.id, () => undefined);
    st().closeEditor();
    resetHistoryView();
    const opened = (await loadProjectBound('p1'))!;
    expect(opened.project.files['index.html']).toBe(html('変更'));
    st().openProject(opened.project, opened.bind);
    await hv().load('p1', true);
    expect(head().points.map((p) => p.kind)).toEqual(['normal', 'backup']);
    expect(head().workEpoch).toBe(1);
  });
  it('地点の中身が壊れていたら、復元は始めない（6-12）', async () => {
    const p1 = await point('初稿');
    edit('変更');
    await flush();
    const row = rows('points').find((x) => x.id === p1.id)!;
    row.files = new Uint8Array([1, 2, 3]);
    const c = await checkRestore(p1.id);
    expect('error' in c ? '' : c.assets.state).toBe('warn');
    const n = head().points.length;
    const r = await runRestore(p1.id, () => undefined);
    expect(r).toMatchObject({ ok: false, step: 'assets' });
    expect(head().points.length).toBe(n);
    expect(st().project!.files['index.html']).toBe(html('変更'));
  });
  it('素材が足りないときは ⚠ に名前を出し、始めない（6-13）', async () => {
    const p1 = await point('初稿');
    edit('変更');
    await flush();
    for (const [k, r] of mem.raw('blobs')) if ((r.value as { hash: string }).hash) mem.raw('blobs').delete(k);
    const c = await checkRestore(p1.id);
    expect('error' in c ? '' : c.assets).toMatchObject({ state: 'warn' });
    expect('error' in c ? '' : c.assets.text).toContain('images/hero.png');
    expect((await runRestore(p1.id, () => undefined)).ok).toBe(false);
    expect(st().project!.files['index.html']).toBe(html('変更'));
  });
  it('事前の確認：自動保存の途中は「待つ」、失敗していたら ⚠（6-03）', async () => {
    const p1 = await point('初稿');
    edit('保存前');
    const c1 = await checkRestore(p1.id);
    expect('error' in c1 ? '' : c1.save.state).toBe('wait');
    await flush();
    const c2 = await checkRestore(p1.id);
    expect('error' in c2 ? '' : c2.save.state).toBe('ok');
    expect('error' in c2 ? '' : c2.space.state).toBe('unknown'); // 目安を取れない環境では止めない
  });
  it('ほかの案の地点は、先に切り替えないと復元しない', async () => {
    const p1 = await point('初稿');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    expect(await switchToPlan(b.id)).toBe(true);
    const c = await checkRestore(p1.id);
    expect('error' in c && c.error).toContain('先にその案に切り替えてください');
    expect((await runRestore(p1.id, () => undefined)).ok).toBe(false);
  });
  it('地点の保存で容量が足りないときは、容量の内訳へ案内する（6-18）', async () => {
    await point('初稿');
    edit('変更');
    await flush();
    failTx((n, m) => m === 'readwrite' && n.includes('points'), quota());
    const err = await savePoint({ name: '二稿', memo: '', page: 'index.html' });
    expect(err).toContain('容量が足りない');
  });
});

describe('削除と素材の到達（5-03・5-04・6-06・6-15）', () => {
  it('分かれ目の地点・メイン・編集中・分かれ目を持つ案は削除できない（5-03）', async () => {
    const p1 = await point('初稿');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    const i1 = await deleteImpact({ kind: 'point', id: p1.id });
    expect('error' in i1 ? '' : i1.blocked).toContain('分かれた案');
    const i2 = await deleteImpact({ kind: 'plan', id: head().mainPlanId });
    expect('error' in i2 ? '' : i2.blocked).toContain('メインの案は削除できません');
    // 別案から、さらに分かれた案があるとき
    await switchToPlan(b.id);
    edit('別案の変更');
    const q = await point('別案の地点');
    await switchToPlan(head().plans[0].id);
    await createBranch(q.id, { name: '孫の案', memo: '' });
    const i3 = await deleteImpact({ kind: 'plan', id: b.id });
    expect('error' in i3 ? '' : i3.blocked).toContain('孫の案');
    expect((await runDelete({ kind: 'plan', id: b.id }, i3 as never)).ok).toBe(false);
  });
  it('地点の削除：このあとの地点をつなぎ直し、ほかで使う素材は残し、その地点だけの素材を消す（6-06・6-15）', async () => {
    await point('一');
    st().setAsset('images/only.png', IMG_B);
    edit('二');
    const p2 = await point('二');
    st().setAsset('images/only.png', null);
    edit('三');
    const p3 = await point('三');
    expect(p3.parentId).toBe(p2.id);
    const hb = await assetHash(IMG_B);
    const ha = await assetHash(IMG_A);
    const imp = await deleteImpact({ kind: 'point', id: p2.id });
    expect('error' in imp ? null : imp).toMatchObject({ blocked: null, relink: 1, freed: [hb], unknown: false });
    expect(await runDelete({ kind: 'point', id: p2.id }, imp as never)).toEqual({ ok: true });
    expect(head().points.map((p) => p.name)).toEqual(['一', '三']);
    expect(head().points[1].parentId).toBe(head().points[0].id);
    const blobs = rows('blobs').map((b) => b.hash);
    expect(blobs).toContain(ha); // ほかの地点・いまの作業で使う
    expect(blobs).not.toContain(hb); // 消した地点だけが使っていた
    expect(rows('points').some((b) => b.id === p2.id)).toBe(false);
  });
  it('いまの作業だけが使う素材は消さない', async () => {
    st().setAsset('images/only.png', IMG_B);
    await point('一');
    edit('二');
    const p2 = await point('二');
    const imp = await deleteImpact({ kind: 'point', id: head().points[0].id });
    expect('error' in imp ? null : imp.freed).toEqual([]);
    expect(p2).toBeTruthy();
  });
  it('読めない地点が 1 つでもあれば、素材は 1 つも消さない（5-04）', async () => {
    st().setAsset('images/only.png', IMG_B);
    const p1 = await point('一');
    st().setAsset('images/only.png', null);
    edit('二');
    const p2 = await point('二');
    rows('points').find((x) => x.id === p2.id)!.v = 99; // 新しい版で書かれた（読めない）
    const imp = await deleteImpact({ kind: 'point', id: p1.id });
    expect('error' in imp ? null : imp).toMatchObject({ unknown: true });
    const n = rows('blobs').length;
    await runDelete({ kind: 'point', id: p1.id }, imp as never);
    expect(rows('blobs').length).toBe(n);
    expect(toastText()).toContain('画像のデータは消していません');
  });
  it('確認を開いたあとでほかが変わったら、削除せずに最新の影響を返す', async () => {
    await point('一');
    edit('二');
    const p2 = await point('二');
    const imp = (await deleteImpact({ kind: 'point', id: p2.id })) as never;
    edit('三');
    await point('三'); // ほかのタブで地点が足されたのと同じ（rev が変わる）
    const r = await runDelete({ kind: 'point', id: p2.id }, imp);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.changed?.relink).toBe(1);
    expect(head().points.some((p) => p.id === p2.id)).toBe(true);
  });
  it('案の削除：その案の地点と作業を消し、ほかで使う素材は残す', async () => {
    const p1 = await point('一');
    await createBranch(p1.id, { name: '別案', memo: '' });
    const b = head().plans[1];
    await switchToPlan(b.id);
    st().setAsset('images/b.png', IMG_C);
    edit('別案');
    await point('別案の地点');
    await switchToPlan(head().plans[0].id);
    const imp = (await deleteImpact({ kind: 'plan', id: b.id })) as Extract<Awaited<ReturnType<typeof deleteImpact>>, { rev: number }>;
    expect(imp.freed).toEqual([await assetHash(IMG_C)]);
    expect((await runDelete({ kind: 'plan', id: b.id }, imp)).ok).toBe(true);
    expect(head().plans.map((p) => p.id)).not.toContain(b.id);
    expect(rows('works').some((w) => w.planId === b.id)).toBe(false);
    expect(rows('blobs').map((x) => x.hash)).toContain(await assetHash(IMG_A));
  });
});

// 段階 6-6.1：退避を省いてよいかの確かめ（DH-15）・削除で残る地点の素材の確かめ（DH-16）・削除の確認のあとの変化（DH-17）
describe('6-6.1：復元の前の退避（DH-15）', () => {
  // 初稿 → 最新（最新の地点は、最新だけが使う画像 images/new.png を持つ）。いまの作業は最新と同じ
  async function setup() {
    edit('初稿');
    const p1 = await point('初稿');
    st().setAsset('images/new.png', IMG_B);
    edit('最新');
    const p2 = await point('最新');
    expect(head().plans[0].basePointId).toBe(p2.id);
    return { p1, p2, hb: await assetHash(IMG_B) };
  }
  const bodyRow = (id: string) => rows('points').find((x) => x.id === id)!;
  const blobKey = (hash: string) => [...mem.raw('blobs').entries()].find(([, r]) => (r.value as { hash: string }).hash === hash)![0];
  // いまの作業が失われていない：退避の地点に最新の中身がある
  async function backupHasLatest(r: Awaited<ReturnType<typeof runRestore>>) {
    expect(r.ok && r.backup).toBeTruthy();
    const bk = head().points.find((p) => p.kind === 'backup')!;
    const v = await pointView('p1', bk);
    expect(v.ok && v.project.files['index.html']).toBe(html('最新'));
    expect(v.ok && v.project.assets['images/new.png']).toBe(IMG_B);
  }
  it('元になった地点の本体がないときは、退避してから戻す', async () => {
    const { p1, p2 } = await setup();
    mem.raw('points').delete(JSON.stringify(['p1', p2.id]));
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(true);
    const r = await runRestore(p1.id, () => undefined);
    await backupHasLatest(r);
  });
  it('元になった地点の本体が展開できないときは、退避してから戻す', async () => {
    const { p1, p2 } = await setup();
    bodyRow(p2.id).files = new Uint8Array([9, 9, 9]);
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(true);
    await backupHasLatest(await runRestore(p1.id, () => undefined));
  });
  it('元になった地点の指紋が合わないときは、退避してから戻す', async () => {
    const { p1, p2 } = await setup();
    bodyRow(p2.id).assets = {};
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(true);
    await backupHasLatest(await runRestore(p1.id, () => undefined));
  });
  it('元になった地点の画像のデータがないときは、退避してから戻す（画像のデータも退避で戻る）', async () => {
    const { p1, hb } = await setup();
    mem.raw('blobs').delete(blobKey(hb));
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(true);
    await backupHasLatest(await runRestore(p1.id, () => undefined));
  });
  it('元になった地点の画像のデータが壊れているときは、退避できないので復元しない。いまの作業・元に戻す・下書きは残る', async () => {
    const { p1, hb } = await setup();
    (mem.raw('blobs').get(blobKey(hb))!.value as { data: string }).data = IMG_C;
    const before = structuredClone(await storage.getProject('p1'));
    const past = st().past.length;
    useFlowView.getState().set({ drafts: { l1: { linkId: 'l1', base: { kind: 'none' } as never, page: 'index.html', value: 'about.html', session: st().saveSession } } });
    answers.list = ['ok'];
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(true);
    const r = await runRestore(p1.id, () => undefined);
    expect(r).toMatchObject({ ok: false, step: 'backup' });
    expect(await storage.getProject('p1')).toEqual(before);
    expect(st().project!.files['index.html']).toBe(html('最新'));
    expect(st().past.length).toBe(past);
    expect(Object.keys(useFlowView.getState().drafts)).toEqual(['l1']);
  });
  it('元になった地点が正しく読め、いまの作業と同じときだけ、退避を省く', async () => {
    const { p1 } = await setup();
    const n = head().points.length;
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(false);
    const r = await runRestore(p1.id, () => undefined);
    expect(r.ok && r.backup).toBeNull();
    expect(head().points.length).toBe(n);
  });
  it('退避が要るのに容量が足りないときは、復元しない。いまの作業・元に戻すは残る', async () => {
    const { p1, p2 } = await setup();
    mem.raw('points').delete(JSON.stringify(['p1', p2.id]));
    const before = structuredClone(await storage.getProject('p1'));
    const past = st().past.length;
    failTx((n, m) => m === 'readwrite' && sameStores(n, ['histories', 'points', 'blobs']), quota());
    const r = await runRestore(p1.id, () => undefined);
    expect(r).toMatchObject({ ok: false, step: 'backup', quota: true });
    expect(await storage.getProject('p1')).toEqual(before);
    expect(st().past.length).toBe(past);
  });
  it('確認のあとで元になった地点が壊れたら、復元のときに確かめ直して退避する', async () => {
    const { p1, p2 } = await setup();
    const c = await checkRestore(p1.id);
    expect('error' in c ? null : c.backup.need).toBe(false);
    mem.raw('points').delete(JSON.stringify(['p1', p2.id]));
    await backupHasLatest(await runRestore(p1.id, () => undefined));
  });
  it('退避を省くと決めたあと、戻す直前に元になった地点が壊れたら、戻さない（いまの作業は残る）', async () => {
    const { p1, p2 } = await setup();
    const before = structuredClone(await storage.getProject('p1'));
    const r = await runRestore(p1.id, (s, skipped) => {
      if (s === 'backup' && skipped) mem.raw('points').delete(JSON.stringify(['p1', p2.id]));
    });
    expect(r.ok).toBe(false);
    expect(await storage.getProject('p1')).toEqual(before);
    expect(st().project!.files['index.html']).toBe(html('最新'));
  });
});

describe('6-6.1：削除で残る地点・案の素材（DH-16）', () => {
  const del = (what: { kind: 'point' | 'plan'; id: string }, imp: unknown) => runDelete(what, imp as never);
  // 地点 A・B が同じ画像を使い、いまの作業はその画像を使わない
  async function setup() {
    st().setAsset('images/shared.png', IMG_B);
    edit('A');
    const a = await point('A');
    edit('B');
    const b = await point('B');
    st().setAsset('images/shared.png', null);
    edit('いま');
    await point('いま');
    return { a, b, hb: await assetHash(IMG_B) };
  }
  it('残る地点の素材の表が（形は正しいまま）書き換わっていたら、画像は消さない', async () => {
    const { a, b, hb } = await setup();
    rows('points').find((x) => x.id === b.id)!.assets = {};
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.unknown).toBe(true);
    await del({ kind: 'point', id: a.id }, imp);
    expect(rows('blobs').map((x) => x.hash)).toContain(hb);
  });
  it('残る地点が正しければ、ほかで使う画像は残り、使っていない画像だけ消す', async () => {
    const { a, hb } = await setup();
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp).toMatchObject({ unknown: false, freed: [] });
    expect((await del({ kind: 'point', id: a.id }, imp)).ok).toBe(true);
    expect(rows('blobs').map((x) => x.hash)).toContain(hb);
  });
  it('あるはずの案の作業（works）がないときは、画像は消さない', async () => {
    const { a, b, hb } = await setup();
    expect(await createBranch(b.id, { name: '別案', memo: '' })).toBeNull();
    const pb = head().plans[1].id;
    mem.raw('works').delete(JSON.stringify(['p1', pb]));
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.unknown).toBe(true);
    expect(rows('blobs').map((x) => x.hash)).toContain(hb);
  });
  it('案の作業の素材の表が（形は正しいまま）書き換わっていたら、画像は消さない', async () => {
    // A は X を使う。地点 B は使わない。別案のいまの作業（works）だけが X を使う
    st().setAsset('images/x.png', IMG_B);
    edit('A');
    const a = await point('A');
    st().setAsset('images/x.png', null);
    edit('B');
    const b = await point('B');
    expect(await createBranch(b.id, { name: '別案', memo: '' })).toBeNull();
    const pb = head().plans[1].id;
    expect(await switchToPlan(pb)).toBe(true);
    st().setAsset('images/x.png', IMG_B);
    edit('別案の作業');
    await flush();
    expect(await switchToPlan(head().plans[0].id)).toBe(true);
    const hx = await assetHash(IMG_B);
    const w = rows('works').find((x) => x.planId === pb)!;
    expect(Object.values(w.assets as object)).toContain(hx);
    w.assets = {};
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.unknown).toBe(true);
    await del({ kind: 'point', id: a.id }, imp);
    expect(rows('blobs').map((x) => x.hash)).toContain(hx);
  });
});

describe('6-6.1：削除の確認のあとの変化（DH-17）', () => {
  const del = (what: { kind: 'point' | 'plan'; id: string }, imp: unknown) => runDelete(what, imp as never);
  // ほかのタブが制作物だけを保存した（履歴の rev は変わらない）
  const otherTabSaves = (assets: Record<string, string>) => {
    const p = rows('projects').find((x) => x.id === 'p1') as unknown as DocProject;
    p.assets = assets;
    p.meta = { ...p.meta, updatedAt: p.meta.updatedAt + 10 };
  };
  it('確認のあとでほかのタブが制作物の画像を外したら、削除しないで最新の影響を出す（rev は同じ）', async () => {
    // A は X を使う。地点 B は X を使わない。いまの作業は X を使う → 確認では何も消えない
    st().setAsset('images/x.png', IMG_B);
    edit('A');
    const a = await point('A');
    st().setAsset('images/x.png', null);
    edit('B');
    await point('B');
    st().setAsset('images/x.png', IMG_B);
    await flush();
    const hx = await assetHash(IMG_B);
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.freed).toEqual([]);
    const rev = head().rev;
    otherTabSaves({});
    expect((rows('histories')[0] as unknown as HistoryHead).rev).toBe(rev); // 履歴の rev は変わっていない
    const r = await del({ kind: 'point', id: a.id }, imp);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.changed?.freed).toEqual([hx]);
    expect(head().points.some((p) => p.id === a.id)).toBe(true);
    expect(rows('blobs').map((x) => x.hash)).toContain(hx);
  });
  it('件数が同じでも、消える画像が別の画像に変わったら、削除しない', async () => {
    // A は X と Y を使う。地点 B はどちらも使わない。いまの作業は Y を使う → 確認では X が消える
    st().setAsset('images/x.png', IMG_B);
    st().setAsset('images/y.png', IMG_C);
    edit('A');
    const a = await point('A');
    st().setAsset('images/x.png', null);
    st().setAsset('images/y.png', null);
    edit('B');
    await point('B');
    st().setAsset('images/y.png', IMG_C);
    await flush();
    const hx = await assetHash(IMG_B);
    const hy = await assetHash(IMG_C);
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.freed).toEqual([hx]);
    const rev = head().rev;
    // ほかのタブ：いまの作業を X だけを使う形にして保存（Y を外す）
    otherTabSaves({ 'images/x.png': IMG_B });
    expect((rows('histories')[0] as unknown as HistoryHead).rev).toBe(rev);
    const r = await del({ kind: 'point', id: a.id }, imp);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.changed?.freed).toEqual([hy]);
    expect(rows('blobs').map((x) => x.hash)).toEqual(expect.arrayContaining([hx, hy]));
  });
  it('確認のあとで、消える画像のデータが同じ長さの別の中身に変わったら、削除しない（中身そのものを比べる。6-7・DH-14）', async () => {
    st().setAsset('images/x.png', IMG_B);
    edit('A');
    const a = await point('A');
    st().setAsset('images/x.png', null);
    edit('B');
    await point('B');
    const hx = await assetHash(IMG_B);
    const imp = await deleteImpact({ kind: 'point', id: a.id });
    expect('error' in imp ? null : imp.freed).toEqual([hx]);
    const row = rows('blobs').find((b) => b.hash === hx)!;
    const d = row.data as string;
    row.data = d.slice(0, -3) + (d.endsWith('AAA') ? 'BBB' : 'AAA'); // 長さも hash のキーも同じまま、中身だけ変わった
    const r = await del({ kind: 'point', id: a.id }, imp);
    expect(r.ok).toBe(false);
    expect(head().points.some((p) => p.id === a.id)).toBe(true);
    expect(rows('blobs').map((x) => x.hash)).toContain(hx);
  });
});

describe('退避を省いたときの、元の地点の確かめ（6-7・DH-14）', () => {
  it('確かめたあとで、元の地点の画像のデータが同じ長さの別の中身に変わったら、復元のトランザクションで止める', async () => {
    const { needBackup: need } = await import('./restoreOps');
    const { writeRestore } = await import('../../../history/historyDB');
    edit('初稿');
    const p1 = await point('初稿');
    st().setAsset('images/new.png', IMG_B);
    edit('最新');
    const p2 = await point('最新');
    const b = await need('p1', head(), head().editingPlanId, p2.fp);
    expect(b.need).toBe(false);
    const hb = await assetHash(IMG_B);
    const row = rows('blobs').find((x) => x.hash === hb)!;
    const d = row.data as string;
    row.data = d.slice(0, -3) + (d.endsWith('AAA') ? 'BBB' : 'AAA');
    const cur = rows('projects').find((x) => x.id === 'p1') as unknown as DocProject;
    const before = structuredClone(cur);
    await expect(writeRestore({ projectId: 'p1', expectRev: head().rev, planId: head().editingPlanId, stamp: cur.meta.updatedAt, point: p1, project: project(), now: Date.now(), keep: b.keep })).rejects.toMatchObject({ why: 'baseChanged' });
    expect(rows('projects').find((x) => x.id === 'p1')).toEqual(before);
  });
});

describe('壊れた共有素材の修復と、過去の地点（6-14）', () => {
  it('利用者が直すと、blobs の中身だけが正しい中身に戻る。地点の指紋・ファイルは変わらない', async () => {
    const p1 = await point('一');
    const ha = await assetHash(IMG_A);
    const row = rows('blobs').find((b) => b.hash === ha)!;
    row.data = IMG_B; // 保存したあとで壊れた（中身が hash と合わない）
    expect((await loadBlobs('p1', [ha])).damaged).toEqual([ha]);
    const before = structuredClone(rows('points').find((x) => x.id === p1.id));
    expect((await repairSource(ha))?.name).toBe('images/hero.png');
    expect(await runRepair(ha, IMG_B)).toBeNull();
    expect((await loadBlobs('p1', [ha])).damaged).toEqual([]);
    expect(rows('points').find((x) => x.id === p1.id)).toEqual(before);
    expect(head().points[0].fp).toBe(p1.fp);
  });
  it('修復元がないとき・確認のあとで変わったときは直さない', async () => {
    await point('一');
    const ha = await assetHash(IMG_A);
    rows('blobs').find((b) => b.hash === ha)!.data = IMG_B;
    expect(await runRepair(ha, 'data:image/png;base64,ちがう')).toContain('直していません');
    st().setAsset('images/hero.png', IMG_C); // 編集中の案に、同じ中身の画像がない
    expect(await repairSource(ha)).toBeNull();
    expect(await runRepair(ha, IMG_B)).toContain('見つからない');
  });
  it('選んだファイルの中身で直す（DH-13）：hash が完全に一致したときだけ。地点の指紋・ファイル・Map・日時は変わらない', async () => {
    const p1 = await point('一');
    const ha = await assetHash(IMG_A);
    rows('blobs').find((b) => b.hash === ha)!.data = IMG_B;
    st().setAsset('images/hero.png', IMG_C); // 編集中の案には修復元がない
    await flush();
    expect(await repairSource(ha)).toBeNull();
    const before = structuredClone(rows('points').find((x) => x.id === p1.id));
    const h0 = structuredClone(head());
    // 見た目が違う・別の画像は使わない
    expect(await matchRepair(ha, [IMG_B, IMG_C])).toBeNull();
    expect(await runRepair(ha, IMG_B, IMG_C)).toContain('見つからない');
    expect((await loadBlobs('p1', [ha])).damaged).toEqual([ha]);
    // 元の画像と同じ中身
    expect(await matchRepair(ha, [IMG_C, IMG_A])).toBe(IMG_A);
    expect(await runRepair(ha, IMG_B, IMG_A)).toBeNull();
    expect((await loadBlobs('p1', [ha])).damaged).toEqual([]);
    expect(rows('points').find((x) => x.id === p1.id)).toEqual(before);
    await hv().load('p1', true);
    expect(head()).toEqual(h0);
  });
  it('選んだファイルで直す前に、ほかのタブが同じ画像のデータを変えていたら直さない', async () => {
    await point('一');
    const ha = await assetHash(IMG_A);
    rows('blobs').find((b) => b.hash === ha)!.data = IMG_B;
    st().setAsset('images/hero.png', IMG_C);
    rows('blobs').find((b) => b.hash === ha)!.data = 'data:image/png;base64,ほかのタブ';
    expect(await runRepair(ha, IMG_B, IMG_A)).toContain('データが変わったため');
    expect(rows('blobs').find((b) => b.hash === ha)!.data).toBe('data:image/png;base64,ほかのタブ');
  });
  it('SVG：保存したときの書き方（URL エンコード）と同じ候補が一致したときだけ使う。Base64 とは一致しない', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="#2f6f73"/></svg>';
    const saved = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    const h = await assetHash(saved);
    const b64 = `data:image/svg+xml;base64,${btoa(svg)}`;
    expect(await matchRepair(h, [b64])).toBeNull();
    expect(await matchRepair(h, [b64, ...svgVariants(svg)])).toBe(saved);
    expect(await matchRepair(h, svgVariants(svg.replace('#2f6f73', '#000000')))).toBeNull();
  });
  it('いまの作業で画像を選び直しても、過去の地点はその時点の画像のまま。保存したときから壊れていた画像は、そのまま見せる（6-14）', async () => {
    st().setAsset('images/broken.png', 'data:image/png;base64,@@@');
    const p1 = await point('一');
    st().setAsset('images/hero.png', IMG_B);
    st().setAsset('images/broken.png', IMG_C);
    await flush();
    resetPointData();
    const v = await pointView('p1', p1);
    expect(v.ok && v.project.assets['images/hero.png']).toBe(IMG_A);
    expect(v.ok && v.project.assets['images/broken.png']).toBe('data:image/png;base64,@@@');
    expect(v.ok && v.damaged).toEqual([]);
  });
});

describe('たくさんの地点の縮小表示（6-7・DH-18）', () => {
  it('たくさんの地点を一度に読み始めても、同じ画像は 1 回だけ読み、同じデータを使う（地点の数だけ写しを作らない）', async () => {
    const ps = [await point('一'), await point('二'), await point('三'), await point('四')];
    resetPointData();
    let reads = 0;
    const orig = mem.transaction.bind(mem);
    mem.transaction = ((names: string | string[], mode = 'readonly') => {
      if (sameStores(Array.isArray(names) ? names : [names], ['blobs'])) reads++;
      return orig(names, mode);
    }) as typeof mem.transaction;
    try {
      const vs = await Promise.all(ps.map((p) => pointView('p1', p)));
      expect(reads).toBe(1);
      expect(vs.every((v) => v.ok && v.project.assets['images/hero.png'] === IMG_A && v.damaged.length === 0)).toBe(true);
      const a = vs.map((v) => (v.ok ? v.project.assets['images/hero.png'] : ''));
      expect(a.every((x) => x === a[0])).toBe(true);
    } finally {
      mem.transaction = orig;
    }
  });
  it('壊れた画像は覚えず、読み込み中に重なった地点にも「壊れている」と伝える。直したあとは読み直す', async () => {
    const ps = [await point('一'), await point('二')];
    const h = await assetHash(IMG_A);
    const raw = mem.raw('blobs');
    const key = JSON.stringify(['p1', h]);
    const row = raw.get(key) as unknown as { value: { data: string } };
    row.value.data = IMG_B;
    resetPointData();
    const vs = await Promise.all(ps.map((p) => pointView('p1', p)));
    expect(vs.map((v) => v.ok && v.damaged)).toEqual([['images/hero.png'], ['images/hero.png']]);
    row.value.data = IMG_A;
    resetPointData();
    const v = await pointView('p1', ps[0]);
    expect(v.ok && v.damaged).toEqual([]);
    expect(v.ok && v.project.assets['images/hero.png']).toBe(IMG_A);
  });
});

describe('比較（6-17・並べ方）', () => {
  it('比較・確認の画面の画像の URL は、閉じたら解放する（6-17）', async () => {
    const p1 = await point('一');
    const v = await pointView('p1', p1);
    if (!v.ok) throw new Error(v.reason);
    const u = scopedAssetUrl(v.state, 'hist:p1:cmp-a')('images/hero.png');
    expect(u).toMatch(/^blob:/);
    scopedAssetUrl(v.state, 'hist:p1:cmp-b')('images/hero.png');
    expect(liveHistoryUrls('*')).toBe(2);
    releaseHistoryScope('hist:p1:cmp-a');
    releaseHistoryScope('hist:p1:cmp-b');
    expect(liveHistoryUrls('*')).toBe(0);
  });
  it('比較を開く前に、このタブの中身と案を確かめる。閉じると、前に確認していた地点に戻る', async () => {
    const p1 = await point('一');
    hv().set({ looking: p1.id });
    expect(await openCompare(p1.id, WORK)).toBe(true);
    expect(hv().cmp).toMatchObject({ a: p1.id, b: WORK, back: p1.id });
    expect(hv().looking).toBeNull();
    closeCompare();
    expect(hv().cmp).toBeNull();
    expect(hv().looking).toBe(p1.id);
    // 競合を見つけた回は開かない
    st().set({ saveError: { kind: 'conflict', message: '', detail: '' } as never });
    expect(await openCompare(p1.id, WORK)).toBe(false);
    expect(await openCompare(planWork('none'), WORK)).toBe(false);
  });
  it('自動の並べ方：1366 の PC は切り替え、1920 の PC は左右、タブレット・スマホは 1366 でも左右', () => {
    // UI デザイン仕様 6.1：1366 の中央 約 1060 px で 0.37、1920 の中央 約 1340 px で 0.48
    expect(autoCompareMode(1060, 1280)).toBe('ab');
    expect(autoCompareMode(1340, 1280)).toBe('side');
    expect(autoCompareMode(1060, 768)).toBe('side');
    expect(autoCompareMode(1060, 390)).toBe('side');
  });
  it('選んだ並べ方を覚える（pageedit.history.compareMode）。保存できない環境では開いている間だけ', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
    saveCompareMode('side');
    expect(store.get(MODE_KEY)).toBe('side');
    expect(loadCompareMode()).toBe('side');
    saveCompareMode(null);
    expect(loadCompareMode()).toBeNull();
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('denied');
      },
      setItem: () => {
        throw new Error('denied');
      },
      removeItem: () => undefined,
    });
    saveCompareMode('ab');
    expect(loadCompareMode()).toBe('ab');
    vi.unstubAllGlobals();
  });
});

describe('容量の内訳（同じ素材を重ねて数えない）', () => {
  it('地点が同じ画像を使っていても、画像のデータは 1 つとして数える', async () => {
    await point('一');
    edit('二');
    await point('二');
    const u = await readHistoryUsage('p1');
    expect(u).toMatchObject({ points: 2, backups: 0, plans: 1, blobs: 1 });
    expect(u.blobBytes).toBeGreaterThan(0);
    expect(u.pointBytes).toBeGreaterThan(0);
  });
});
