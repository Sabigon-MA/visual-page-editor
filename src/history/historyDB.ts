// Design History の IndexedDB の読み書き（histories・points・blobs）。
// 準備（圧縮・hash・指紋）は呼ぶ側がトランザクションの外で済ませる。ここでは読み・確かめ・書きだけを行う。
// 確かめで違いが見つかったら中止し、何も書かない
import type { DocProject } from '../doc/types';
import { inTx, projectRange, req, STORE } from '../store/docStorage';
import { assetHash } from './hash';
import { addPoint, createHead, editPointText, readHead, type HeadRead } from './head';
import { checkBody, dataBytes, type BodyCheck, type Prepared } from './snapshot';
import { HISTORY_VERSION, type AssetBlob, type AssetHash, type HistoryHead, type PointBody, type PointInfo } from './types';

const MESSAGES = {
  deleted: 'この制作物は、ほかのタブ（または画面）で削除されています。地点は保存していません',
  changed: 'ほかのタブ（または画面）でこの制作物が保存されたため、地点を保存しませんでした（古い状態を地点にしないため）。今の編集内容はこの画面に残っています。控えを書き出してから、制作物を開き直してください',
  initialized: 'ほかのタブ（または画面）で、この制作物の履歴が先に作られました。最新の履歴を読み直したので、もう一度「地点を保存」を押してください',
  headChanged: 'ほかのタブ（または画面）で履歴が変わりました。最新の履歴を読み直したので、もう一度保存してください',
  unreadable: '履歴が読めない状態のため、書き換えていません',
  noPoint: 'この保存地点が見つかりません（ほかの画面で変わった可能性があります）',
  textChanged: 'ほかのタブ（または画面）で、この地点の名前かメモが変わったため、変えていません。入力した内容はそのまま残っています。下に出ている最新の内容を確かめ、必要なら入力を直してから、もう一度「変える」を押してください',
  damagedBlob: '以前の保存地点に入っている画像のデータが壊れているため、この地点は保存していません。今の編集内容と、ほかの保存地点はそのままです。',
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
