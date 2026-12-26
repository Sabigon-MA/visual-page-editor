// Design History の IndexedDB の読み書き（histories・points・blobs）。
// 準備（圧縮・hash・指紋）は呼ぶ側がトランザクションの外で済ませる。ここでは読み・確かめ・書きだけを行う。
// 確かめで違いが見つかったら中止し、何も書かない
import type { DocProject } from '../doc/types';
import { inTx, nextStamp, projectRange, req, STORE } from '../store/docStorage';
import { assetHash } from './hash';
import { addPlan, addPoint, addQuickPlan, archiveBlocked, createEmptyHead, createHead, editPlanText, editPointText, planDeleteBlocked, pointDeleteBlocked, readHead, removePlan, removePoint, restoreHead, setArchived, setMain, switchHead, type HeadRead } from './head';
import { assetsSig, blobSig, recordSig, sameTexts } from './proof';
import { tableOf, unusedHashes } from './reach';
import { checkBody, dataBytes, type BodyCheck, type Prepared } from './snapshot';
import { HISTORY_VERSION, UNBOUND, type AssetBlob, type PlanBind, type AssetHash, type HistoryHead, type PointBody, type PointInfo, type PointState, type WorkBody } from './types';

const MESSAGES = {
  deleted: 'この制作物は、ほかのタブ（または画面）で削除されています。地点は保存していません',
  changed: 'ほかのタブ（または画面）でこの制作物が保存されたため、地点を保存しませんでした（古い状態を地点にしないため）。今の編集内容はこの画面に残っています。控えを書き出してから、制作物を開き直してください',
  initialized: 'ほかのタブ（または画面）で、この制作物の履歴が先に作られました。最新の履歴を読み直したので、もう一度「地点を保存」を押してください',
  headChanged: 'ほかのタブ（または画面）で履歴が変わりました。最新の履歴を読み直したので、もう一度保存してください',
  unreadable: '履歴が読めない状態のため、書き換えていません',
  noPoint: 'この保存地点が見つかりません（ほかの画面で変わった可能性があります）',
  textChanged: 'ほかのタブ（または画面）で、この地点の名前かメモが変わったため、変えていません。入力した内容はそのまま残っています。下に出ている最新の内容を確かめ、必要なら入力を直してから、もう一度「変える」を押してください',
  damagedBlob: '以前の保存地点に入っている画像のデータが壊れているため、この地点は保存していません。今の編集内容と、ほかの保存地点はそのままです。',
  noPlan: 'この制作案が見つかりません（ほかの画面で変わった可能性があります）',
  planChanged: 'ほかのタブ（または画面）で、編集中の案が切り替わったか、履歴が変わったため、切り替えていません。最新の履歴を読み直したので、もう一度お試しください',
  workChanged: '切り替える先の案の作業が、準備のあいだに変わったため、切り替えていません。もう一度お試しください',
  missingWork: '切り替える先の案の作業が見つからないため、切り替えていません',
  missingBlob: '必要な画像のデータが見つからないため、操作を止めました。今の案はそのままです。',
  archived: 'しまってある案です。先に「再表示」してください',
  planTextChanged: 'ほかのタブ（または画面）で、この案の名前かメモが変わったため、変えていません。入力した内容はそのまま残っています。下に出ている最新の内容を確かめてから、もう一度「変える」を押してください',
  adoptChanged: '確かめた中身のあとで、この案の作業が変わったため、メインにしていません（確かめたものより新しい中身を採用しないため）。もう一度確かめてください',
  deleteChanged: '確認を開いたあとで、ほかのタブ（または画面）で制作物か履歴が変わったため、削除していません。最新の内容で、もう一度確かめてください',
  baseChanged: '確かめたあとで、いまの作業の元になった地点が変わったため、復元していません',
  repairChanged: '確認のあとで、この画像のデータが変わったため、直していません。もう一度お試しください',
};
export type HistoryProblem = keyof typeof MESSAGES;

export class HistoryError extends Error {
  constructor(
    readonly why: HistoryProblem,
    readonly latest?: { name: string; memo: string }, // textChanged：保存先にある最新の名前とメモ
    detail = '',
  ) {
    super(MESSAGES[why] + detail);
    this.name = 'HistoryError';
  }
}

export async function loadHead(projectId: string): Promise<HeadRead> {
  const raw = await inTx([STORE.histories], 'readonly', (tx) => req(tx.objectStore(STORE.histories).get(projectId)));
  return readHead(raw);
}

// 制作物と、その中身がどの案の作業かを、1 つのトランザクションで読む（開くとき・開き直すとき）。
// 別々に読むと、そのあいだにほかのタブが案を切り替えたとき、中身と案の名前が食い違う
export async function loadProjectBound(projectId: string): Promise<{ project: DocProject; bind: PlanBind } | undefined> {
  return inTx([STORE.projects, STORE.histories], 'readonly', async (tx) => {
    const project = (await req(tx.objectStore(STORE.projects).get(projectId))) as DocProject | undefined;
    if (!project) return undefined;
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    return { project, bind: r.kind === 'ok' ? { planId: r.head.editingPlanId, epoch: r.head.workEpoch } : UNBOUND };
  });
}

// 制作物があるか・履歴・ある案の作業を、1 つのトランザクションで読む（書き出し・比較・復元などで、案の中身を正しく特定するため）
export async function loadHeadAndWork(projectId: string, planId?: string): Promise<{ exists: boolean; head: HeadRead; work: WorkBody | undefined }> {
  return inTx([STORE.projects, STORE.histories, STORE.works], 'readonly', async (tx) => ({
    exists: (await req(tx.objectStore(STORE.projects).getKey(projectId))) !== undefined,
    head: readHead(await req(tx.objectStore(STORE.histories).get(projectId))),
    work: planId ? ((await req(tx.objectStore(STORE.works).get([projectId, planId]))) as WorkBody | undefined) : undefined,
  }));
}

// 地点の本体を読み、形・展開・指紋を確かめる
export async function loadPointBody(projectId: string, info: PointInfo): Promise<BodyCheck> {
  const raw = await inTx([STORE.points], 'readonly', (tx) => req(tx.objectStore(STORE.points).get([projectId, info.id])));
  return checkBody(raw, info.fp);
}

export interface BlobRead {
  data: Map<AssetHash, string>;
  missing: AssetHash[]; // 見つからない
  damaged: AssetHash[]; // 中身の hash が名前と合わない（壊れている）
}

// 素材のデータを読む。読み出した中身の hash を計算し直し、合わないものは使わない
export async function loadBlobs(projectId: string, hashes: AssetHash[]): Promise<BlobRead> {
  const want = [...new Set(hashes)];
  const raw = await inTx([STORE.blobs], 'readonly', async (tx) => {
    const store = tx.objectStore(STORE.blobs);
    const out: (AssetBlob | undefined)[] = [];
    for (const h of want) out.push((await req(store.get([projectId, h]))) as AssetBlob | undefined);
    return out;
  });
  const data = new Map<AssetHash, string>();
  const missing: AssetHash[] = [];
  const damaged: AssetHash[] = [];
  for (let i = 0; i < want.length; i++) {
    const b = raw[i];
    if (!b || typeof b.data !== 'string') missing.push(want[i]);
    else if ((await assetHash(b.data)) !== want[i]) damaged.push(want[i]);
    else data.set(want[i], b.data);
  }
  return { data, missing, damaged };
}

export interface PointDraft {
  name: string;
  memo: string;
  page: string;
  planName?: string; // はじめての保存のときの案の名前
}

// 地点を保存する（projects・histories・points・blobs を 1 つのトランザクションで）。
// stamp：準備した中身の元になった、保存済みの記録の印（ほかのタブが保存していたら止める）
// expectRev：画面に出している head の rev（null＝まだ履歴がない。ほかのタブが先に作っていたら止める）
export async function writePoint(a: { projectId: string; stamp: number | undefined; expectRev: number | null; prepared: Prepared; draft: PointDraft; pointId: string; now: number }): Promise<HistoryHead> {
  const { projectId, prepared } = a;
  const info: Omit<PointInfo, 'planId' | 'parentId'> = { id: a.pointId, kind: 'normal', name: a.draft.name, memo: a.draft.memo, createdAt: a.now, page: a.draft.page, fp: prepared.fp, size: prepared.size };
  const body: PointBody = { v: HISTORY_VERSION, projectId, id: a.pointId, fp: prepared.fp, enc: 'deflate-json', files: prepared.packed, assets: prepared.state.assets, meta: prepared.state.meta };
  return inTx([STORE.projects, STORE.histories, STORE.points, STORE.blobs], 'readwrite', async (tx) => {
    const cur = (await req(tx.objectStore(STORE.projects).get(projectId))) as DocProject | undefined;
    if (!cur) throw new HistoryError('deleted');
    if (cur.meta?.updatedAt !== a.stamp) throw new HistoryError('changed');
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    let head: HistoryHead;
    if (a.expectRev === null) {
      if (r.kind === 'ok') throw new HistoryError('initialized'); // 初めての地点を 2 か所で同時に作らない
      if (r.kind !== 'none') throw new HistoryError('unreadable');
      head = createHead(projectId, a.draft.planName ?? '', info, a.now);
    } else {
      if (r.kind === 'none') throw new HistoryError('headChanged');
      if (r.kind !== 'ok') throw new HistoryError('unreadable');
      if (r.head.rev !== a.expectRev) throw new HistoryError('headChanged');
      head = addPoint(r.head, info, a.now);
    }
    const blobs = tx.objectStore(STORE.blobs);
    const damaged: AssetHash[] = [];
    for (const [hash, data] of prepared.blobs) {
      // ないときだけ足す（上書きしない）。あるときは、キーだけでなく中身が同じかも確かめる。
      // 壊れていたら、その素材を使う新しい地点も壊れるので、保存しない（壊れた素材は勝手に直さない）
      const old = (await req(blobs.get([projectId, hash]))) as AssetBlob | undefined;
      if (old === undefined) await req(blobs.put({ projectId, hash, data, bytes: dataBytes(data) } satisfies AssetBlob));
      else if (old?.data !== data) damaged.push(hash);
    }
    if (damaged.length) throw new HistoryError('damagedBlob', undefined, damagedNames(prepared.state.assets, damaged));
    await req(tx.objectStore(STORE.points).put(body));
    await req(tx.objectStore(STORE.histories).put(head));
    return head;
  });
}

// 壊れた素材の名前（知らせる文に出す。多いときは 3 つまで）
function damagedNames(assets: Record<string, AssetHash>, damaged: AssetHash[]): string {
  const names = Object.keys(assets).filter((n) => damaged.includes(assets[n]));
  const shown = names.slice(0, 3).join('、') + (names.length > 3 ? ` ほか ${names.length - 3} 件` : '');
  return `壊れている画像：${shown}（同じ画像を使う以前の地点を確かめると、壊れていることが分かります）`;
}

// 地点の名前とメモを変える（head だけ。地点の本体・指紋・素材は変えない）。
// before：編集を始めたときの名前とメモ。保存先の値がこれと違えば（ほかのタブが変えた）、上書きせずに止める
export async function writePointText(projectId: string, pointId: string, text: { name: string; memo: string }, before: { name: string; memo: string }): Promise<HistoryHead> {
  return inTx([STORE.histories], 'readwrite', async (tx) => {
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    if (r.kind !== 'ok') throw new HistoryError('unreadable');
    const cur = r.head.points.find((x) => x.id === pointId);
    if (!cur) throw new HistoryError('noPoint');
    if (cur.name !== before.name || cur.memo !== before.memo) throw new HistoryError('textChanged', { name: cur.name, memo: cur.memo });
    const next = editPointText(r.head, pointId, text);
    if (!next) throw new HistoryError('noPoint');
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

// 確かめる用：制作物の履歴のストアの件数
export async function countHistory(projectId: string): Promise<{ heads: number; points: number; works: number; blobs: number }> {
  return inTx([STORE.histories, STORE.points, STORE.works, STORE.blobs], 'readonly', async (tx) => ({
    heads: (await req(tx.objectStore(STORE.histories).count(projectId))) as number,
    points: (await req(tx.objectStore(STORE.points).count(projectRange(projectId)))) as number,
    works: (await req(tx.objectStore(STORE.works).count(projectRange(projectId)))) as number,
    blobs: (await req(tx.objectStore(STORE.blobs).count(projectRange(projectId)))) as number,
  }));
}

// --- 制作案（段階 6-5） ---

// 編集中ではない案のいまの作業（works）を読み、形・展開・指紋を確かめる
export async function loadWork(projectId: string, planId: string): Promise<{ ok: true; state: PointState; body: WorkBody } | { ok: false; reason: string }> {
  const raw = (await inTx([STORE.works], 'readonly', (tx) => req(tx.objectStore(STORE.works).get([projectId, planId])))) as WorkBody | undefined;
  return checkWork(raw);
}

export async function checkWork(raw: WorkBody | undefined): Promise<{ ok: true; state: PointState; body: WorkBody } | { ok: false; reason: string }> {
  if (!raw) return { ok: false, reason: 'この案のいまの作業が見つかりません' };
  const r = await checkBody(raw, raw.fp);
  return r.ok ? { ok: true, state: r.state, body: raw } : { ok: false, reason: r.reason.replace('地点', '案の作業') };
}

// head の中で確かめる共通の部分
function okHead(r: HeadRead, expectRev?: number): HistoryHead {
  if (r.kind === 'none') throw new HistoryError('headChanged');
  if (r.kind !== 'ok') throw new HistoryError('unreadable');
  if (expectRev !== undefined && r.head.rev !== expectRev) throw new HistoryError('headChanged');
  return r.head;
}

async function blobsPresent(store: IDBObjectStore, projectId: string, hashes: Iterable<AssetHash>) {
  for (const h of new Set(hashes)) if ((await req(store.getKey([projectId, h]))) === undefined) throw new HistoryError('missingBlob');
}

// 地点から別案を作る（histories・points・works・blobs を 1 つのトランザクションで）。
// 新しい案のいまの作業は、地点の本体をそのまま写したもの（同じ指紋）。編集中の案・メイン・projects は変えない
// main：新しい案をメインにもする（6-6。編集中の案は変えない）
export async function writeBranch(a: { projectId: string; expectRev: number; point: PointInfo; plan: { id: string; name: string; memo: string }; now: number; main?: boolean }): Promise<HistoryHead> {
  const { projectId } = a;
  return inTx([STORE.histories, STORE.points, STORE.works, STORE.blobs], 'readwrite', async (tx) => {
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(projectId))), a.expectRev);
    if (!head.points.some((p) => p.id === a.point.id && p.fp === a.point.fp)) throw new HistoryError('noPoint');
    const body = (await req(tx.objectStore(STORE.points).get([projectId, a.point.id]))) as PointBody | undefined;
    if (!body || body.fp !== a.point.fp) throw new HistoryError('noPoint');
    await blobsPresent(tx.objectStore(STORE.blobs), projectId, Object.values(body.assets));
    const work: WorkBody = { v: HISTORY_VERSION, projectId, planId: a.plan.id, fp: body.fp, enc: body.enc, files: body.files, assets: body.assets, meta: body.meta, updatedAt: a.now, lastPage: a.point.page };
    await req(tx.objectStore(STORE.works).put(work));
    const next = addPlan(head, { id: a.plan.id, name: a.plan.name, memo: a.plan.memo, fromPointId: a.point.id }, a.now, a.main);
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

export interface SwitchTarget {
  planId: string;
  fp: string; // 準備したときの works の指紋（トランザクションの中で変わっていないか確かめる）
  project: DocProject; // works と blobs から組み立てた制作物（id・名前・作成日時・保存の印は、中で今の記録に合わせる）
}

// 編集中の案を切り替える（projects・histories・works・blobs を 1 つのトランザクションで）。
// stamp：今の回の保存の印。expectRev・expectEpoch：準備したときの head。どれかが違えば何も書かずに止める。
// current：今の案のいまの作業（保存済みの中身から作ったもの）。works に入れ、切り替え先の works は消す
export async function writeSwitch(a: { projectId: string; stamp: number | undefined; expectRev: number; expectEpoch: number; fromPlanId: string; current: Prepared; target: SwitchTarget; now: number }): Promise<{ head: HistoryHead; project: DocProject }> {
  const { projectId, current, target } = a;
  return inTx([STORE.projects, STORE.histories, STORE.works, STORE.blobs], 'readwrite', async (tx) => {
    const cur = (await req(tx.objectStore(STORE.projects).get(projectId))) as DocProject | undefined;
    if (!cur) throw new HistoryError('deleted');
    if (cur.meta?.updatedAt !== a.stamp) throw new HistoryError('changed');
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    if (r.kind !== 'ok') throw new HistoryError(r.kind === 'none' ? 'headChanged' : 'unreadable');
    const head = r.head;
    if (head.rev !== a.expectRev || head.workEpoch !== a.expectEpoch || head.editingPlanId !== a.fromPlanId) throw new HistoryError('planChanged');
    const to = head.plans.find((p) => p.id === target.planId);
    if (!to) throw new HistoryError('noPlan');
    if (to.archived) throw new HistoryError('archived');
    const works = tx.objectStore(STORE.works);
    const old = (await req(works.get([projectId, target.planId]))) as WorkBody | undefined;
    if (!old) throw new HistoryError('missingWork');
    if (old.fp !== target.fp) throw new HistoryError('workChanged');
    const blobs = tx.objectStore(STORE.blobs);
    // 今の案の素材：ないものを足す。あるものは中身も確かめる（壊れた素材を使い回さない）
    const damaged: AssetHash[] = [];
    for (const [hash, data] of current.blobs) {
      const b = (await req(blobs.get([projectId, hash]))) as AssetBlob | undefined;
      if (b === undefined) await req(blobs.put({ projectId, hash, data, bytes: dataBytes(data) } satisfies AssetBlob));
      else if (b?.data !== data) damaged.push(hash);
    }
    if (damaged.length) throw new HistoryError('damagedBlob', undefined, damagedNames(current.state.assets, damaged));
    // 切り替え先の素材は、準備のときに中身まで確かめてある。ここではなくなっていないかを見る
    await blobsPresent(blobs, projectId, Object.values(old.assets));
    const work: WorkBody = { v: HISTORY_VERSION, projectId, planId: a.fromPlanId, fp: current.fp, enc: 'deflate-json', files: current.packed, assets: current.state.assets, meta: current.state.meta, updatedAt: cur.meta.updatedAt, lastPage: cur.meta.lastPage };
    await req(works.put(work));
    await req(works.delete([projectId, target.planId]));
    const project: DocProject = { ...target.project, id: cur.id, name: cur.name, version: cur.version, meta: { ...target.project.meta, createdAt: cur.meta.createdAt, updatedAt: nextStamp(cur.meta.updatedAt) } };
    await req(tx.objectStore(STORE.projects).put(project));
    const next = switchHead(head, target.planId, a.now);
    await req(tx.objectStore(STORE.histories).put(next));
    return { head: next, project };
  });
}

// UX-04「別案を試す」：いまの作業から別案を作り、その案に切り替える（projects・histories・works・blobs を 1 つのトランザクションで）。
// 中身（ファイル・素材・Map・ページの並び）は今と同じなので、projects の中身は変えず、保存の印だけ進める（ほかのタブの古い保存を止める）。
// 元の案のいまの作業は works に入れる（編集中の案の作業は projects、ほかの案の作業は works、の関係を保つ）。
// expectRev が null：まだ履歴がない（地点のない head をここで作る。ほかのタブが先に作っていたら止める）。
// どれかの確かめで違えば、何も書かずに止める（元の案のまま編集を続けられる）
export async function writeQuickFork(a: { projectId: string; stamp: number | undefined; expectRev: number | null; expectEpoch: number | null; fromPlanId: string | null; current: Prepared; plan: { id: string; name: string }; firstPlanId: string; now: number }): Promise<{ head: HistoryHead; project: DocProject; fromPlanId: string }> {
  const { projectId, current } = a;
  return inTx([STORE.projects, STORE.histories, STORE.works, STORE.blobs], 'readwrite', async (tx) => {
    const cur = (await req(tx.objectStore(STORE.projects).get(projectId))) as DocProject | undefined;
    if (!cur) throw new HistoryError('deleted');
    if (cur.meta?.updatedAt !== a.stamp) throw new HistoryError('changed');
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    let head: HistoryHead;
    if (a.expectRev === null) {
      if (r.kind === 'ok') throw new HistoryError('initialized');
      if (r.kind !== 'none') throw new HistoryError('unreadable');
      head = createEmptyHead(projectId, a.firstPlanId, a.now);
    } else {
      if (r.kind !== 'ok') throw new HistoryError(r.kind === 'none' ? 'headChanged' : 'unreadable');
      head = r.head;
      if (head.rev !== a.expectRev || head.workEpoch !== a.expectEpoch || head.editingPlanId !== a.fromPlanId) throw new HistoryError('planChanged');
    }
    if (head.plans.some((p) => p.id === a.plan.id)) throw new HistoryError('planChanged');
    const fromPlanId = head.editingPlanId;
    const blobs = tx.objectStore(STORE.blobs);
    // いまの作業の素材：ないものだけ足す（同じ hash は 1 つだけ持つ）。あるものは中身も確かめる（壊れた素材を使い回さない）
    const damaged: AssetHash[] = [];
    for (const [hash, data] of current.blobs) {
      const b = (await req(blobs.get([projectId, hash]))) as AssetBlob | undefined;
      if (b === undefined) await req(blobs.put({ projectId, hash, data, bytes: dataBytes(data) } satisfies AssetBlob));
      else if (b?.data !== data) damaged.push(hash);
    }
    if (damaged.length) throw new HistoryError('damagedBlob', undefined, damagedNames(current.state.assets, damaged));
    const work: WorkBody = { v: HISTORY_VERSION, projectId, planId: fromPlanId, fp: current.fp, enc: 'deflate-json', files: current.packed, assets: current.state.assets, meta: current.state.meta, updatedAt: cur.meta.updatedAt, lastPage: cur.meta.lastPage };
    await req(tx.objectStore(STORE.works).put(work));
    const project: DocProject = { ...cur, meta: { ...cur.meta, updatedAt: nextStamp(cur.meta.updatedAt) } };
    await req(tx.objectStore(STORE.projects).put(project));
    const next = addQuickPlan(head, a.plan, current.fp, a.now);
    await req(tx.objectStore(STORE.histories).put(next));
    return { head: next, project, fromPlanId };
  });
}

// 案をしまう・再表示する（head だけ）。最新の head で、しまえるかを確かめる
export async function writePlanArchived(projectId: string, planId: string, archived: boolean, now: number): Promise<HistoryHead> {
  return inTx([STORE.histories], 'readwrite', async (tx) => {
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(projectId))));
    if (!head.plans.some((p) => p.id === planId)) throw new HistoryError('noPlan');
    const why = archived ? archiveBlocked(head, planId) : null;
    if (why) throw new Error(why);
    const next = setArchived(head, planId, archived, now)!;
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

// 案の名前とメモを変える（head だけ）。before：編集を始めたときの値（違えば上書きしない）
export async function writePlanText(projectId: string, planId: string, text: { name: string; memo: string }, before: { name: string; memo: string }): Promise<HistoryHead> {
  return inTx([STORE.histories], 'readwrite', async (tx) => {
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(projectId))));
    const cur = head.plans.find((p) => p.id === planId);
    if (!cur) throw new HistoryError('noPlan');
    if (cur.name !== before.name || cur.memo !== before.memo) throw new HistoryError('planTextChanged', { name: cur.name, memo: cur.memo });
    const next = editPlanText(head, planId, text)!;
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

// --- 段階 6-6：メイン・復元・削除・素材の修復・容量 ---

// メインの案を変える（projects・histories。mainPlanId だけを書く）。
// 採用する中身が、確かめたものと同じかを確かめる：編集中の案は保存の印（stamp）、ほかの案はその作業の日時（workUpdatedAt）
export async function writeMain(a: { projectId: string; planId: string; expectRev: number; stamp?: number; workUpdatedAt?: number }): Promise<HistoryHead> {
  return inTx([STORE.projects, STORE.histories], 'readwrite', async (tx) => {
    const cur = (await req(tx.objectStore(STORE.projects).get(a.projectId))) as DocProject | undefined;
    if (!cur) throw new HistoryError('deleted');
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(a.projectId))), a.expectRev);
    const plan = head.plans.find((p) => p.id === a.planId);
    if (!plan) throw new HistoryError('noPlan');
    if (plan.archived) throw new HistoryError('archived');
    if (a.planId === head.editingPlanId) {
      if (a.stamp !== undefined && cur.meta?.updatedAt !== a.stamp) throw new HistoryError('adoptChanged');
    } else if (a.workUpdatedAt !== undefined && plan.workUpdatedAt !== a.workUpdatedAt) throw new HistoryError('adoptChanged');
    const next = setMain(head, a.planId)!;
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

// 復元のトランザクション 1（histories・points・blobs）：いまの作業を退避の地点として残す。
// 書く直前の head の rev と、編集中の案が、準備したときと同じかを確かめる
export async function writeBackup(a: { projectId: string; expectRev: number; planId: string; prepared: Prepared; info: Omit<PointInfo, 'planId' | 'parentId'>; now: number }): Promise<HistoryHead> {
  const { projectId, prepared } = a;
  const body: PointBody = { v: HISTORY_VERSION, projectId, id: a.info.id, fp: prepared.fp, enc: 'deflate-json', files: prepared.packed, assets: prepared.state.assets, meta: prepared.state.meta };
  return inTx([STORE.histories, STORE.points, STORE.blobs], 'readwrite', async (tx) => {
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(projectId))), a.expectRev);
    if (head.editingPlanId !== a.planId) throw new HistoryError('planChanged');
    const blobs = tx.objectStore(STORE.blobs);
    const damaged: AssetHash[] = [];
    for (const [hash, data] of prepared.blobs) {
      const old = (await req(blobs.get([projectId, hash]))) as AssetBlob | undefined;
      if (old === undefined) await req(blobs.put({ projectId, hash, data, bytes: dataBytes(data) } satisfies AssetBlob));
      else if (old?.data !== data) damaged.push(hash);
    }
    if (damaged.length) throw new HistoryError('damagedBlob', undefined, damagedNames(prepared.state.assets, damaged));
    await req(tx.objectStore(STORE.points).put(body));
    const next = addPoint(head, a.info, a.now);
    await req(tx.objectStore(STORE.histories).put(next));
    return next;
  });
}

// 元になった地点の本体と、それが使う素材のデータを、1 つのトランザクションで読む（段階 6-6.1）。
// sig：読んだ記録のしるし。退避を省くときは、復元のトランザクションの中で同じかを確かめる
// texts：素材の中身（しるしと一緒に、sameTexts で比べる）
async function baseRead(tx: IDBTransaction, projectId: string, pointId: string): Promise<{ raw: unknown; blobs: Map<AssetHash, AssetBlob | undefined>; sig: string; texts: string[] }> {
  const raw = await req(tx.objectStore(STORE.points).get([projectId, pointId]));
  const blobs = new Map<AssetHash, AssetBlob | undefined>();
  const t = tableOf(raw);
  if (t) for (const h of Object.values(t)) if (typeof h === 'string' && !blobs.has(h)) blobs.set(h, (await req(tx.objectStore(STORE.blobs).get([projectId, h]))) as AssetBlob | undefined);
  const texts: string[] = [];
  const sig = `${recordSig(raw)}#${[...blobs.keys()]
    .sort()
    .map((h) => blobSig(blobs.get(h), texts))
    .join(',')}`;
  return { raw, blobs, sig, texts };
}

export async function readBaseProof(projectId: string, pointId: string) {
  return inTx([STORE.points, STORE.blobs], 'readonly', (tx) => baseRead(tx, projectId, pointId));
}

// 復元のトランザクション 2（projects・histories）：確定する場所。
// head の rev がトランザクション 1 のあとの値と同じで、編集中の案が対象の案で、projects の保存の印が手順 2 のときと同じかを確かめる。
// keep：退避を省いたとき、元になった地点（本体と素材のデータ）が、確かめたときと同じであること（違えば、いまの作業が戻れなくなるので止める）。
// 戻す中身は、id・名前・版・作成日時を今の記録に合わせる（制作物の名前は地点に入れていない）
export async function writeRestore(a: { projectId: string; expectRev: number; planId: string; stamp: number | undefined; point: PointInfo; project: DocProject; now: number; keep?: { pointId: string; sig: string; texts: string[] } }): Promise<{ head: HistoryHead; project: DocProject }> {
  return inTx([STORE.projects, STORE.histories, STORE.points, STORE.blobs], 'readwrite', async (tx) => {
    const cur = (await req(tx.objectStore(STORE.projects).get(a.projectId))) as DocProject | undefined;
    if (!cur) throw new HistoryError('deleted');
    if (cur.meta?.updatedAt !== a.stamp) throw new HistoryError('changed');
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(a.projectId))), a.expectRev);
    if (head.editingPlanId !== a.planId) throw new HistoryError('planChanged');
    if (!head.points.some((p) => p.id === a.point.id && p.fp === a.point.fp)) throw new HistoryError('noPoint');
    if (a.keep) {
      const plan = head.plans.find((p) => p.id === a.planId);
      if (plan?.basePointId !== a.keep.pointId) throw new HistoryError('baseChanged');
      const now = await baseRead(tx, a.projectId, a.keep.pointId);
      if (now.sig !== a.keep.sig || !sameTexts(now.texts, a.keep.texts)) throw new HistoryError('baseChanged');
    }
    const project: DocProject = { ...a.project, id: cur.id, name: cur.name, version: cur.version, meta: { ...a.project.meta, createdAt: cur.meta.createdAt, updatedAt: nextStamp(cur.meta.updatedAt) } };
    await req(tx.objectStore(STORE.projects).put(project));
    const next = restoreHead(head, a.planId, a.point.id, a.now);
    await req(tx.objectStore(STORE.histories).put(next));
    return { head: next, project };
  });
}

export type DeleteWhat = { kind: 'point' | 'plan'; id: string };
export interface DeleteImpact {
  what: DeleteWhat;
  rev: number;
  stamp: number | null; // 確認したときの制作物の保存の印
  sig: string; // 確認したときの記録のしるし（地点・案の作業・素材・制作物の素材。削除のときに同じかを確かめる）
  texts: string[]; // 確認したときの素材の中身（候補の画像のデータと制作物の画像。sig と一緒に、文字そのものを比べる）
  blocked: string | null;
  points: PointInfo[]; // 消える地点
  relink: number; // 1 つ前をつなぎ直す地点の数
  freed: AssetHash[]; // 消える素材（ほかで使っていないもの）
  freedBytes: number; // 空く量の目安（素材と地点の中身）
  unknown: boolean; // 読めない・確かめられない地点・作業があるため、素材は消さない
}

// 削除の影響を調べるための記録を読む（読むだけのときも、書くときも、同じ読み方としるしを使う）
async function deleteSnap(tx: IDBTransaction, projectId: string, head: HistoryHead, what: DeleteWhat) {
  const gone = what.kind === 'point' ? head.points.filter((p) => p.id === what.id) : head.points.filter((p) => p.planId === what.id);
  const bodies = ((await req(tx.objectStore(STORE.points).getAll(projectRange(projectId)))) as (PointBody | undefined)[]).filter((b) => b?.projectId === projectId);
  const works = ((await req(tx.objectStore(STORE.works).getAll(projectRange(projectId)))) as (WorkBody | undefined)[]).filter((w) => w?.projectId === projectId);
  const project = (await req(tx.objectStore(STORE.projects).get(projectId))) as DocProject | undefined;
  const byId = new Map(bodies.map((b) => [b!.id, b]));
  const cands: AssetHash[] = [];
  let bodyBytes = 0;
  const addCands = (raw: unknown) => {
    const t = tableOf(raw);
    if (t) for (const h of Object.values(t)) if (typeof h === 'string') cands.push(h);
    const f = (raw as { files?: unknown } | undefined)?.files;
    if (f instanceof Uint8Array) bodyBytes += f.length;
  };
  for (const p of gone) addCands(byId.get(p.id));
  if (what.kind === 'plan') addCands(works.find((x) => x?.planId === what.id));
  const blobs = new Map<AssetHash, AssetBlob | undefined>();
  for (const h of new Set(cands)) blobs.set(h, (await req(tx.objectStore(STORE.blobs).get([projectId, h]))) as AssetBlob | undefined);
  const texts: string[] = [];
  const sig = [
    `rev=${head.rev}`,
    `stamp=${project?.meta?.updatedAt ?? 'none'}`,
    `assets=${assetsSig(project?.assets, texts)}`,
    ...bodies.map((b) => `p:${b!.id}=${recordSig(b)}`).sort(),
    ...works.map((w) => `w:${w!.planId}=${recordSig(w)}`).sort(),
    ...[...blobs.keys()].sort().map((h) => `b:${h}=${blobSig(blobs.get(h), texts)}`),
  ].join('\n');
  return { gone, bodies, works, project, byId, cands, bodyBytes, blobs, sig, texts };
}

// 削除の影響（確認の画面に出す）。
// 残る地点・案の作業の素材は、形だけでなく、展開と指紋まで確かめた表だけを信じる（トランザクションの外で確かめる。
// そのため、削除のトランザクションでは、記録のしるしが確認のときと同じかを比べる）。
// いまの作業（projects）の素材は、保存されている中身から hash を計算する
export async function readDeleteImpact(projectId: string, what: DeleteWhat): Promise<DeleteImpact> {
  const snap = await inTx([STORE.projects, STORE.histories, STORE.points, STORE.works, STORE.blobs], 'readonly', async (tx) => {
    const head = okHead(readHead(await req(tx.objectStore(STORE.histories).get(projectId))));
    return { head, ...(await deleteSnap(tx, projectId, head, what)) };
  });
  const { head } = snap;
  const blocked = what.kind === 'point' ? pointDeleteBlocked(head, what.id) : planDeleteBlocked(head, what.id);
  const goneIds = new Set(snap.gone.map((p) => p.id));
  const tables: (Record<string, unknown> | null)[] = [];
  // 残る地点：本体があり、展開と指紋の確かめに通ったものだけ。通らなければ「分からない」
  for (const p of head.points) {
    if (goneIds.has(p.id)) continue;
    const c = await checkBody(snap.byId.get(p.id), p.fp);
    tables.push(c.ok ? c.state.assets : null);
  }
  // 残る案（編集中の案はいまの作業＝projects）：作業があり、確かめに通ったものだけ。ないときも「分からない」
  for (const pl of head.plans) {
    if (pl.id === head.editingPlanId || (what.kind === 'plan' && pl.id === what.id)) continue;
    const c = await checkWork(snap.works.find((w) => w?.planId === pl.id));
    tables.push(c.ok ? c.state.assets : null);
  }
  // head にない記録（どこからも使われない）も、形が読めれば、念のため使っているものとして数える
  const known = new Set([...head.points.map((p) => `p:${p.id}`), ...head.plans.map((p) => `w:${p.id}`)]);
  for (const b of snap.bodies) if (!known.has(`p:${b!.id}`)) {
    const t = tableOf(b);
    if (t) tables.push(t);
  }
  for (const w of snap.works) if (!known.has(`w:${w!.planId}`)) {
    const t = tableOf(w);
    if (t) tables.push(t);
  }
  const current = snap.project ? Object.values(snap.project.assets ?? {}).filter((d): d is string => typeof d === 'string') : [];
  const currentHashes: AssetHash[] = [];
  for (const d of current) currentHashes.push(await assetHash(d));
  const blobData = new Map<AssetHash, string | undefined>();
  for (const [h, b] of snap.blobs) blobData.set(h, typeof b?.data === 'string' ? b.data : undefined);
  const r = unusedHashes({ candidates: snap.cands, tables, current, currentHashes, blobData });
  const freed = r.unused.filter((h) => snap.blobs.get(h) !== undefined).sort();
  const size = (h: AssetHash) => {
    const b = snap.blobs.get(h);
    return typeof b?.bytes === 'number' ? b.bytes : 0;
  };
  const relink = what.kind === 'point' ? head.points.filter((p) => p.parentId === what.id).length : 0;
  return { what, rev: head.rev, stamp: snap.project?.meta?.updatedAt ?? null, sig: snap.sig, texts: snap.texts, blocked, points: snap.gone, relink, freed, freedBytes: snap.bodyBytes + (r.unknown ? 0 : freed.reduce((a, h) => a + size(h), 0)), unknown: r.unknown };
}

// 地点・案を削除する（1 つのトランザクション）。confirmed：利用者が確かめた影響（readDeleteImpact の結果）。
// トランザクションの中で同じ読み方をして、rev・制作物の保存の印・記録のしるしが確認のときと同じかを比べる。
// 1 つでも違えば（ほかのタブが制作物か履歴を変えた）何も消さない。同じなら、確認で出した地点と素材だけを消す
export async function writeDelete(projectId: string, confirmed: DeleteImpact): Promise<{ head: HistoryHead; impact: DeleteImpact }> {
  const what = confirmed.what;
  return inTx([STORE.projects, STORE.histories, STORE.points, STORE.works, STORE.blobs], 'readwrite', async (tx) => {
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    if (r.kind !== 'ok') throw new HistoryError(r.kind === 'none' ? 'deleteChanged' : 'unreadable');
    if (r.head.rev !== confirmed.rev) throw new HistoryError('deleteChanged');
    const snap = await deleteSnap(tx, projectId, r.head, what);
    if (snap.sig !== confirmed.sig || !sameTexts(snap.texts, confirmed.texts) || (snap.project?.meta?.updatedAt ?? null) !== confirmed.stamp) throw new HistoryError('deleteChanged');
    const blocked = what.kind === 'point' ? pointDeleteBlocked(r.head, what.id) : planDeleteBlocked(r.head, what.id);
    if (blocked) throw new Error(blocked);
    const ids = snap.gone.map((p) => p.id).sort();
    if (ids.join(',') !== confirmed.points.map((p) => p.id).sort().join(',')) throw new HistoryError('deleteChanged');
    const next = what.kind === 'point' ? removePoint(r.head, what.id)! : removePlan(r.head, what.id)!;
    const points = tx.objectStore(STORE.points);
    for (const id of ids) await req(points.delete([projectId, id]));
    if (what.kind === 'plan') await req(tx.objectStore(STORE.works).delete([projectId, what.id]));
    if (!confirmed.unknown) for (const h of confirmed.freed) if (snap.blobs.has(h)) await req(tx.objectStore(STORE.blobs).delete([projectId, h]));
    await req(tx.objectStore(STORE.histories).put(next));
    return { head: next, impact: confirmed };
  });
}

// 壊れた素材のデータを直す（blobs の data・bytes だけ）。data：修復元の中身（hash が blobs のキーと同じことを、呼ぶ側が確かめてある）。
// broken：確認のときに読んだ、壊れた中身（そのあと変わっていたら直さない）
export async function writeRepair(projectId: string, hash: AssetHash, data: string, broken: string): Promise<void> {
  await inTx([STORE.blobs], 'readwrite', async (tx) => {
    const store = tx.objectStore(STORE.blobs);
    const b = (await req(store.get([projectId, hash]))) as AssetBlob | undefined;
    if (!b) throw new HistoryError('missingBlob');
    if (b.data !== broken) throw new HistoryError('repairChanged');
    await req(store.put({ ...b, data, bytes: dataBytes(data) } satisfies AssetBlob));
  });
}

// その素材を使う地点と案（直す前に一覧で見せる）
export async function readBlobUsers(projectId: string, hash: AssetHash): Promise<{ points: string[]; plans: string[]; data: string | undefined }> {
  return inTx([STORE.points, STORE.works, STORE.blobs], 'readonly', async (tx) => {
    const bodies = (await req(tx.objectStore(STORE.points).getAll(projectRange(projectId)))) as PointBody[];
    const works = (await req(tx.objectStore(STORE.works).getAll(projectRange(projectId)))) as WorkBody[];
    const b = (await req(tx.objectStore(STORE.blobs).get([projectId, hash]))) as AssetBlob | undefined;
    const uses = (t: Record<string, unknown> | null) => !!t && Object.values(t).includes(hash);
    return { points: bodies.filter((x) => uses(tableOf(x))).map((x) => x.id), plans: works.filter((x) => uses(tableOf(x))).map((x) => x.planId), data: typeof b?.data === 'string' ? b.data : undefined };
  });
}

export interface HistoryUsage {
  points: number;
  backups: number;
  plans: number;
  archived: number;
  blobs: number; // 素材のデータの数（同じ中身は 1 つ）
  blobBytes: number;
  pointBytes: number; // 地点の中身（縮めたファイル）
  workBytes: number; // 編集中ではない案の作業
}

// 容量の内訳（同じ素材は 1 つとして数える）
export async function readHistoryUsage(projectId: string): Promise<HistoryUsage> {
  return inTx([STORE.histories, STORE.points, STORE.works, STORE.blobs], 'readonly', async (tx) => {
    const r = readHead(await req(tx.objectStore(STORE.histories).get(projectId)));
    const head = r.kind === 'ok' ? r.head : null;
    const bodies = (await req(tx.objectStore(STORE.points).getAll(projectRange(projectId)))) as PointBody[];
    const works = (await req(tx.objectStore(STORE.works).getAll(projectRange(projectId)))) as WorkBody[];
    const blobs = (await req(tx.objectStore(STORE.blobs).getAll(projectRange(projectId)))) as AssetBlob[];
    const len = (x: { files?: unknown } | undefined) => (x?.files instanceof Uint8Array ? x.files.length : 0);
    return {
      points: head?.points.filter((p) => p.kind !== 'backup').length ?? bodies.length,
      backups: head?.points.filter((p) => p.kind === 'backup').length ?? 0,
      plans: head?.plans.length ?? 0,
      archived: head?.plans.filter((p) => p.archived).length ?? 0,
      blobs: blobs.length,
      blobBytes: blobs.reduce((a, b) => a + (typeof b?.bytes === 'number' ? b.bytes : 0), 0),
      pointBytes: bodies.reduce((a, b) => a + len(b), 0),
      workBytes: works.reduce((a, b) => a + len(b), 0),
    };
  });
}
