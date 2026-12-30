// @vitest-environment node
// 6-5.1：複数のタブで、このタブの中身の案と、書き出す内容・控えの案の名前を食い違わせない。
// 「ほかのタブ」は、本物の writeSwitch・writePlanText を保存先（メモリーの IndexedDB）へ直接呼んで再現する
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { installMemoryIdb, type MemoryDatabase } from '../../../store/memoryIdb';
import type { DocProject } from '../../../doc/types';
import type { HistoryHead } from '../../../history/types';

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
const saved = vi.hoisted(() => [] as { blob: Blob; name: string }[]);
vi.mock('file-saver', () => ({ saveAs: (blob: Blob, name: string) => void saved.push({ blob, name }) }));

const storage = await import('../../../store/docStorage');
const { useStudio, projectSaves } = await import('../../../store/studio');
const { useHistoryView, resetHistoryView } = await import('../../../store/historyView');
const { useToast } = await import('../../common/Toast');
const { savePoint } = await import('./ops');
const { createBranch, switchToPlan, savePlanText, switchBlocked } = await import('./planOps');
const { exportZip, exportPlan, exportBackup } = await import('../actions');
const db = await import('../../../history/historyDB');
const { prepareSnapshot, viewProject } = await import('../../../history/snapshot');
const { tabPlanOf } = await import('../../../store/tabPlan');

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();
const IMG_A = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const IMG_B = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const html = (t: string) => `<!DOCTYPE html><html><head><title>${t}</title><link rel="stylesheet" href="css/style.css"></head><body><h1>${t}</h1><img src="images/hero.png"></body></html>`;
const project = (): DocProject => ({ version: 2, id: 'p1', name: '凪の庭', files: { 'index.html': html('A案のページ'), 'css/style.css': 'h1{color:red}' }, assets: { 'images/hero.png': IMG_A }, meta: { createdAt: 1, updatedAt: 100 } });
const head = () => hv().head as HistoryHead;
const shown = () => st().project!.files['index.html'];
const toastText = () => useToast.getState().toast?.message ?? '';
const zipOf = async (i: number) => unzipSync(new Uint8Array(await saved[i].blob.arrayBuffer()));
const text = (z: Record<string, Uint8Array>, f: string) => strFromU8(z[f]);

// 本物のアプリと同じ開き方（中身と案を 1 つのトランザクションで読む）
async function openTab() {
  const r = (await db.loadProjectBound('p1'))!;
  st().openProject(r.project, r.bind);
  resetHistoryView();
  await hv().load('p1', true);
}

// ほかのタブの切り替え：保存先の最新から、本物の writeSwitch で切り替える（このタブの画面の状態は使わない）
async function otherTabSwitch(to: string) {
  const r = await db.loadHead('p1');
  if (r.kind !== 'ok') throw new Error('head');
  const cur = (await storage.getProject('p1'))!;
  const current = await prepareSnapshot(cur);
  const work = await db.loadWork('p1', to);
  if (!work.ok) throw new Error(work.reason);
  const blobs = await db.loadBlobs('p1', Object.values(work.state.assets));
  const built = viewProject({ id: 'p1', name: cur.name }, work.state, blobs.data).project;
  await db.writeSwitch({ projectId: 'p1', stamp: cur.meta.updatedAt, expectRev: r.head.rev, expectEpoch: r.head.workEpoch, fromPlanId: r.head.editingPlanId, current, target: { planId: to, fp: work.body.fp, project: built }, now: Date.now() });
}

let A = '';
let B = '';
// A 案（メイン）と B 案（別の HTML・CSS・画像）を作り、このタブは A 案を編集している状態にする
beforeEach(async () => {
  if (st().project) st().closeEditor();
  resetHistoryView();
  for (const s of mem.stores.values()) s.rows.clear();
  answers.list = [];
  saved.length = 0;
  useToast.getState().hide();
  await storage.putProject(project());
  await openTab();
  expect(await savePoint({ name: '最初', memo: '', page: 'index.html', planName: 'A案' })).toBeNull();
  const p1 = head().points[0];
  expect(await createBranch(p1.id, { name: 'B案', memo: '' })).toBeNull();
  A = head().plans[0].id;
  B = head().plans[1].id;
  // B 案に切り替えて中身を変え、A 案に戻る（B 案の作業を保存先に残す）
  expect(await switchToPlan(B)).toBe(true);
  st().setAssets({ 'images/hero.png': IMG_B }, {});
  st().applyFiles({ 'index.html': html('B案のページ'), 'css/style.css': 'h1{color:blue}' }, { label: 'B' });
  expect(await switchToPlan(A)).toBe(true);
  expect(shown()).toContain('A案のページ');
  saved.length = 0;
});

describe('再現①：ほかのタブが B 案に切り替えたあと、このタブで B 案へ切り替え・書き出しを試す', () => {
  it('切り替えは止まり、画面の案は A 案のまま。通常の書き出しは止め、控えは A 案の中身と A 案の名前・ID', async () => {
    await otherTabSwitch(B); // タブ2
    expect(await switchToPlan(B)).toBe(false); // タブ1
    expect(toastText()).toContain('編集中の案が切り替わりました');
    // このタブの中身は A 案。画面に出す編集中の案も A 案（B 案にしない）
    expect(shown()).toContain('A案のページ');
    expect(head().editingPlanId).toBe(A);
    expect(hv().stale).toBe('B案');
    expect(st().planBind.planId).toBe(A);
    // B 案の書き出し：中身を正しく決められないので書き出さない
    expect(await exportPlan(B)).toContain('編集中の案が切り替わりました');
    expect(await exportPlan(A)).toContain('編集中の案が切り替わりました');
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('バックアップ（続きを編集するためのZIP）を保存してから');
    // 控え：A 案の中身と、A 案の名前・ID
    exportBackup();
    expect(saved.length).toBe(1);
    expect(saved[0].name).toMatch(/^凪の庭-A案-バックアップ-/);
    const z = await zipOf(0);
    expect(text(z, 'index.html')).toContain('A案のページ');
    expect(JSON.parse(text(z, '_pageedit-recovery/recovery.json')).plan).toEqual({ id: A, name: 'A案' });
    // 保存先は B 案のまま（このタブの古い中身で上書きしない）
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('B案のページ');
    expect(st().saveError?.kind).toBe('conflict');
    expect(switchBlocked(B)).toContain('編集中の案が切り替わりました');
  });
});

describe('再現②：ほかのタブが B 案に切り替えたあと、このタブで A 案のメモを変える', () => {
  it('メモは変わるが、画面の案は A 案のまま。書き出しは止まり、控えは A 案', async () => {
    await otherTabSwitch(B);
    expect(await savePlanText(A, { name: 'A案', memo: '新しいメモ' }, { name: 'A案', memo: '' })).toBeNull();
    expect(head().plans.find((p) => p.id === A)!.memo).toBe('新しいメモ');
    expect(head().editingPlanId).toBe(A);
    expect(hv().stale).toBe('B案');
    expect(await exportPlan(B)).toContain('編集中の案が切り替わりました');
    exportBackup();
    const z = await zipOf(0);
    expect(text(z, 'index.html')).toContain('A案のページ');
    expect(JSON.parse(text(z, '_pageedit-recovery/recovery.json')).plan).toEqual({ id: A, name: 'A案' });
  });
});

describe('ふつうの切り替えと書き出し', () => {
  it('A→B→A と切り替えても、書き出す案のファイル名・HTML・CSS・画像が合う', async () => {
    expect(await switchToPlan(B)).toBe(true);
    expect(await exportPlan(B)).toBeNull(); // 編集中の案：画面の最新
    expect(await exportPlan(A)).toBeNull(); // ほかの案：保存した作業
    expect(saved.map((x) => x.name)).toEqual(['凪の庭-B案.zip', '凪の庭.zip']);
    const zb = await zipOf(0);
    expect(text(zb, 'index.html')).toContain('B案のページ');
    expect(text(zb, 'css/style.css')).toBe('h1{color:blue}');
    expect(zb['images/hero.png'].length).toBeGreaterThan(0);
    const za = await zipOf(1);
    expect(text(za, 'index.html')).toContain('A案のページ');
    expect(text(za, 'css/style.css')).toBe('h1{color:red}');
    expect([...zb['images/hero.png']].join()).not.toBe([...za['images/hero.png']].join()); // 案ごとに別の画像
    expect(await switchToPlan(A)).toBe(true);
    expect(hv().stale).toBeNull();
    expect(await exportPlan(A)).toBeNull();
    expect(saved[2].name).toBe('凪の庭.zip');
    expect(text(await zipOf(2), 'index.html')).toContain('A案のページ');
  });

  it('ほかのタブが A→B→A と切り替えたら、同じ A 案でも中身は古いので、書き出さない', async () => {
    await otherTabSwitch(B);
    await otherTabSwitch(A);
    const r = await db.loadHead('p1');
    expect(r.kind === 'ok' && r.head.editingPlanId).toBe(A);
    expect(r.kind === 'ok' && tabPlanOf(r.head).fresh).toBe(false); // 回が変わっている
    await exportZip();
    expect(saved.length).toBe(0);
    expect(hv().stale).toBe('A案');
    exportBackup();
    expect(JSON.parse(text(await zipOf(0), '_pageedit-recovery/recovery.json')).plan).toEqual({ id: A, name: 'A案' });
  });

  it('保存していない編集があるときにほかのタブが切り替えても、編集は消えず、保存先を上書きしない。控えに入る', async () => {
    st().applyFiles({ 'index.html': html('A案の保存していない編集') }, { label: 'A' });
    await otherTabSwitch(B);
    expect(await projectSaves.flush(st().saveSession)).toBe(false); // 古い中身で上書きしない
    expect(st().saveError?.kind).toBe('conflict');
    expect(shown()).toContain('A案の保存していない編集');
    expect(await switchToPlan(B)).toBe(false);
    expect(shown()).toContain('A案の保存していない編集');
    expect((await storage.getProject('p1'))!.files['index.html']).toContain('B案のページ');
    exportBackup();
    const z = await zipOf(0);
    expect(text(z, 'index.html')).toContain('A案の保存していない編集');
    expect(JSON.parse(text(z, '_pageedit-recovery/recovery.json')).plan.id).toBe(A);
  });

  it('最新の内容を開き直すと、ほかのタブの B 案が正しく開き、ふつうに書き出し・切り替えができる', async () => {
    await otherTabSwitch(B);
    expect(await switchToPlan(B)).toBe(false);
    await openTab(); // 開き直す（中身と案を一緒に読む）
    expect(hv().stale).toBeNull();
    expect(head().editingPlanId).toBe(B);
    expect(st().planBind).toEqual({ planId: B, epoch: head().workEpoch });
    expect(shown()).toContain('B案のページ');
    await exportZip(); // 案が 2 つあるので、選ぶ画面を出す
    expect(hv().exportOpen).toBe(true);
    expect(await exportPlan(B)).toBeNull();
    expect(saved[0].name).toBe('凪の庭-B案.zip');
    expect(text(await zipOf(0), 'index.html')).toContain('B案のページ');
    expect(await switchToPlan(A)).toBe(true);
    expect(shown()).toContain('A案のページ');
  });
});

// 指定したトランザクションだけ、確定を失敗させる（読み込みの失敗の再現）
let restoreTx: (() => void) | null = null;
afterEach(() => {
  restoreTx?.();
  restoreTx = null;
  mem.failNextCommit = null;
});
function failTx(match: (names: string[], mode: string) => boolean) {
  const orig = mem.transaction.bind(mem);
  restoreTx = () => (mem.transaction = orig);
  mem.transaction = ((names: string | string[], mode = 'readonly') => {
    const list = Array.isArray(names) ? names : [names];
    if (match(list, mode)) {
      mem.failNextCommit = new Error('読めない');
      mem.transaction = orig;
    }
    return orig(names, mode);
  }) as typeof mem.transaction;
}
const readsHistory = (n: string[], mode: string) => mode === 'readonly' && n.includes('histories') && n.includes('projects');

describe('DH-11 の追加：競合を見つけたあとの通常の書き出し', () => {
  async function conflictOnB() {
    expect(await switchToPlan(B)).toBe(true);
    st().applyFiles({ 'index.html': html('B案の編集') }, { label: 'B' }); // タブ1 が B を編集
    await otherTabSwitch(A); // タブ2 が A に切り替える
    expect(await projectSaves.flush(st().saveSession)).toBe(false); // タブ1 が競合を見つける
    expect(st().saveError?.kind).toBe('conflict');
    await exportZip();
    expect(saved.length).toBe(0);
  }

  it('履歴の読み込みが失敗しても、競合を見つけた回では通常の書き出しを止める（控えは書き出せる）', async () => {
    await conflictOnB();
    failTx(readsHistory);
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('通常の書き出しは止めています');
    exportBackup();
    expect(saved.length).toBe(1);
    expect(text(await zipOf(0), 'index.html')).toContain('B案の編集');
  });

  it('競合中にほかのタブで削除されても、削除前の内容を通常の zip にしない', async () => {
    await conflictOnB();
    mem.raw('projects').clear();
    await exportZip();
    expect(saved.length).toBe(0);
    expect(await exportPlan(A)).not.toBeNull();
    exportBackup();
    expect(saved.length).toBe(1);
  });

  it('競合を見つける前でも、削除済み・履歴を読めない・履歴が壊れている・開いたときの履歴がないときは止める', async () => {
    failTx(readsHistory);
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('保存先を読めないため');
    const [k, r] = [...mem.raw('histories').entries()][0] as [string, { key: never; value: HistoryHead }];
    mem.raw('histories').set(k, { ...r, value: { ...r.value, plans: 'こわれた' } as never });
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('読めないため');
    mem.raw('histories').delete(k);
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('開いたときにあった履歴が見つからない');
    mem.raw('projects').clear();
    await exportZip();
    expect(saved.length).toBe(0);
    expect(toastText()).toContain('削除されています');
  });

  it('履歴のない正常な制作物は、これまでどおり書き出せる', async () => {
    st().closeEditor();
    for (const s of mem.stores.values()) s.rows.clear();
    await storage.putProject(project());
    await openTab();
    await exportZip();
    expect(saved.length).toBe(1);
    expect(saved[0].name).toBe('凪の庭.zip');
    expect(text(await zipOf(0), 'index.html')).toContain('A案のページ');
  });
});
