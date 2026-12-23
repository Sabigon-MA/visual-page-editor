// 新しい編集基盤の制作物を、ブラウザの中（IndexedDB）に保存する。制作物はいくつでも持てる。
// ホームの活動履歴と、前回の作業状態（パネルの配置など）は localStorage に置く。
// DB の版 2 で、Design History の histories・points・works・blobs を足した（projects の記録の形は変えない）。
import type { DocProject } from '../doc/types';
import { conflictError, type SaveContext } from './saveQueue';

const DB = 'pageedit';
export const DB_VERSION = 2;
export const STORE = { projects: 'projects', histories: 'histories', points: 'points', works: 'works', blobs: 'blobs' } as const;
export type StoreName = (typeof STORE)[keyof typeof STORE];
const ALL: StoreName[] = Object.values(STORE);

// DB の版を上げる（版ごとに分ける。今あるストアとデータには触れない）
export function upgradeDb(db: IDBDatabase, oldVersion: number) {
  const has = (n: string) => db.objectStoreNames.contains(n);
  if (oldVersion < 1 && !has(STORE.projects)) db.createObjectStore(STORE.projects, { keyPath: 'id' });
  if (oldVersion < 2) {
    if (!has(STORE.histories)) db.createObjectStore(STORE.histories, { keyPath: 'projectId' });
    if (!has(STORE.points)) db.createObjectStore(STORE.points, { keyPath: ['projectId', 'id'] });
    if (!has(STORE.works)) db.createObjectStore(STORE.works, { keyPath: ['projectId', 'planId'] });
    if (!has(STORE.blobs)) db.createObjectStore(STORE.blobs, { keyPath: ['projectId', 'hash'] });
  }
}

// ほかのタブが古い版で DB を開いたままのため、版を上げられないとき（画面で知らせる）
type BlockedListener = (blocked: boolean) => void;
const blockedListeners = new Set<BlockedListener>();
let blockedNow = false;
export function onStorageBlocked(fn: BlockedListener): () => void {
  blockedListeners.add(fn);
  if (blockedNow) fn(true);
  return () => void blockedListeners.delete(fn);
}
function setBlocked(b: boolean) {
  if (blockedNow === b) return;
  blockedNow = b;
  for (const fn of blockedListeners) fn(b);
}

// 接続は 1 つを使い回す。ほかのタブが新しい版に上げようとしたら（versionchange）、すぐ閉じて譲る
let conn: Promise<IDBDatabase> | null = null;
function open(): Promise<IDBDatabase> {
  if (conn) return conn;
  const p = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB, DB_VERSION);
    req.onupgradeneeded = (e) => upgradeDb(req.result, e.oldVersion);
    req.onblocked = () => setBlocked(true);
    req.onsuccess = () => {
      setBlocked(false);
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        if (conn === p) conn = null;
      };
      db.onclose = () => {
        if (conn === p) conn = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      setBlocked(false);
      reject(req.error);
    };
  });
  conn = p;
  p.catch(() => {
    if (conn === p) conn = null; // 開けなかったら、次は開き直す
  });
  return p;
}

// IDBRequest を待つ（トランザクションの中で使う。待つ間に IndexedDB 以外の処理をはさまない）
export function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

// 1 つのトランザクションで読み書きする。fn が失敗したら中止し、何も書かない。
// 結果を返すのは、トランザクションが確定（oncomplete）してから
export async function inTx<T>(stores: StoreName[], mode: IDBTransactionMode, fn: (tx: IDBTransaction) => Promise<T>): Promise<T> {
  const db = await open();
  const tx = db.transaction(stores, mode);
  const done = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('保存できませんでした'));
    tx.onabort = () => reject(tx.error ?? new Error('保存が中止されました'));
  });
  let out: T;
  try {
    out = await fn(tx);
  } catch (e) {
    try {
      tx.abort();
    } catch {
      // もう終わっている
    }
    await done.catch(() => undefined);
    throw e;
  }
  await done;
  return out;
}

// 制作物ごとの範囲（points・works・blobs のキーは [制作物ID, …]）
export const projectRange = (id: string) => IDBKeyRange.bound([id], [id, []]);

export async function listProjects(): Promise<DocProject[]> {
  const all = await inTx([STORE.projects], 'readonly', (tx) => req(tx.objectStore(STORE.projects).getAll() as IDBRequest<DocProject[]>));
  return all.sort((a, b) => b.meta.updatedAt - a.meta.updatedAt);
}

export function getProject(id: string): Promise<DocProject | undefined> {
  return inTx([STORE.projects], 'readonly', (tx) => req(tx.objectStore(STORE.projects).get(id) as IDBRequest<DocProject | undefined>));
}

// 前の保存の印（meta.updatedAt）より必ず大きい値（同じミリ秒の保存でも同じ値にならない）
export const nextStamp = (prev: number | undefined) => Math.max(Date.now(), (prev ?? 0) + 1);

// 保存する。ctx（編集画面の自動保存）があれば、読み込んだとき・前に保存したときから、ほかのタブが保存・削除していないかを
// 同じトランザクションの中で確かめてから書く。変わっていたら書かずに止める（古い内容で上書きしない・削除した制作物を復活させない）。
// ctx がないとき（新しく作る・複製）は、そのまま書く
export async function putProject(p: DocProject, ctx?: SaveContext): Promise<void> {
  if (!ctx) {
    await inTx([STORE.projects], 'readwrite', (tx) => req(tx.objectStore(STORE.projects).put(p)));
    return;
  }
  const stamp = await inTx([STORE.projects], 'readwrite', async (tx) => {
    const store = tx.objectStore(STORE.projects);
    const cur = (await req(store.get(p.id))) as DocProject | undefined;
    if (!cur) throw conflictError('deleted');
    if (cur.meta?.updatedAt !== ctx.stamp) throw conflictError('changed');
    const next = nextStamp(cur.meta.updatedAt);
    await req(store.put({ ...p, meta: { ...p.meta, updatedAt: Math.max(next, p.meta.updatedAt) } }));
    return Math.max(next, p.meta.updatedAt);
  });
  ctx.stamp = stamp;
}

// 名前だけを変える（読み直しと書き込みを 1 つのトランザクションで。ほかの保存の内容を消さない）
export async function renameProject(id: string, name: string): Promise<void> {
  await inTx([STORE.projects], 'readwrite', async (tx) => {
    const store = tx.objectStore(STORE.projects);
    const cur = (await req(store.get(id))) as DocProject | undefined;
    if (!cur) throw new Error('制作物が見つかりません（削除された可能性があります）');
    await req(store.put({ ...cur, name, meta: { ...cur.meta, updatedAt: nextStamp(cur.meta.updatedAt) } }));
  });
}

// 削除の確認画面を開いたときの状態（制作物の保存の印と、履歴の有無）。
// 履歴は head がなくても、地点・制作案・素材が 1 つでも残っていれば「あり」とする
export interface DeleteState {
  exists: boolean;
  stamp: number | null; // projects の meta.updatedAt
  history: boolean;
  sig: string; // 照らし合わせ用（制作物の印・head の版・各ストアの件数）
}

// 確認のあいだに、ほかのタブで制作物か履歴が変わった
export class DeleteChangedError extends Error {
  constructor(readonly latest: DeleteState) {
    super('確認しているあいだに、ほかのタブ（または画面）でこの制作物か履歴が変わったため、削除していません');
    this.name = 'DeleteChangedError';
  }
}

async function deleteStateIn(tx: IDBTransaction, id: string): Promise<DeleteState> {
  const cur = (await req(tx.objectStore(STORE.projects).get(id))) as DocProject | undefined;
  const head = (await req(tx.objectStore(STORE.histories).get(id))) as { rev?: unknown } | undefined;
  const counts: number[] = [];
  for (const s of [STORE.points, STORE.works, STORE.blobs]) counts.push((await req(tx.objectStore(s).count(projectRange(id)))) as number);
  const stamp = cur ? (cur.meta?.updatedAt ?? null) : null;
  const history = head !== undefined || counts.some((n) => n > 0);
  return { exists: !!cur, stamp, history, sig: JSON.stringify([!!cur, stamp, head === undefined ? null : (head.rev ?? '?'), counts]) };
}

// 削除の確認の前に読む（読めないときは失敗にする。履歴なしと決めつけない）
export function readDeleteState(id: string): Promise<DeleteState> {
  return inTx(ALL, 'readonly', (tx) => deleteStateIn(tx, id));
}

// 制作物と、その履歴（保存地点・制作案・素材）を 1 つのトランザクションで消す（孤立した履歴を残さない）。
// expect：確認画面を開いたときの状態。同じトランザクションで最新と比べ、違えば何も消さずに止める（DeleteChangedError）
export async function deleteProject(id: string, expect?: DeleteState): Promise<void> {
  await inTx(ALL, 'readwrite', async (tx) => {
    if (expect) {
      const now = await deleteStateIn(tx, id);
      if (now.sig !== expect.sig) throw new DeleteChangedError(now);
    }
    await req(tx.objectStore(STORE.projects).delete(id));
    await req(tx.objectStore(STORE.histories).delete(id));
    for (const s of [STORE.points, STORE.works, STORE.blobs]) await req(tx.objectStore(s).delete(projectRange(id)));
  });
}

// 保存地点があるか（ホームの複製の確認に使う）
export async function hasHistory(id: string): Promise<boolean> {
  const k = await inTx([STORE.histories], 'readonly', (tx) => req(tx.objectStore(STORE.histories).getKey(id)));
  return k !== undefined;
}

// --- 活動履歴（ホームの「最近の作業」への入口） ---

export type ActivityKind = 'create' | 'open' | 'export' | 'delete' | 'rename' | 'duplicate';
export interface Activity {
  t: number;
  kind: ActivityKind;
  projectId: string;
  name: string;
  detail?: string;
}

const ACT_KEY = 'pageedit-activity';

export function loadActivity(): Activity[] {
  try {
    return JSON.parse(localStorage.getItem(ACT_KEY) ?? '[]') as Activity[];
  } catch {
    return [];
  }
}

export function logActivity(a: Omit<Activity, 't'>) {
  try {
    const list = loadActivity();
    // 同じ制作物を続けて開いただけなら、1つにまとめる
    if (list[0] && list[0].kind === a.kind && list[0].projectId === a.projectId && a.kind === 'open') list.shift();
    list.unshift({ ...a, t: Date.now() });
    localStorage.setItem(ACT_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // 保存できない環境では記録しない
  }
}

// --- 前回の作業状態（UF-21） ---

const PREF_KEY = 'pageedit-studio';

export interface StudioPrefs {
  enabled?: boolean; // 新しい編集基盤を使う
  lastProject?: string;
  layout?: Record<string, unknown>;
  workspace?: Record<string, { page?: string; activeFile?: string; openFiles?: string[]; cursor?: { file: string; offset: number } | null }>;
  // Map の表示の状態（制作物ごと）：開いていたタブ・選択・表示位置と倍率・たたんだグループ・パネル。編集の履歴と制作物には入れない
  map?: Record<string, Record<string, unknown>>;
  // History の表示の状態（並べ方など。DH-U02：画面の大きさごとには分けず 1 つだけ覚える）。保存地点には入れない
  history?: Record<string, unknown>;
}

export function loadPrefs(): StudioPrefs {
  try {
    return JSON.parse(localStorage.getItem(PREF_KEY) ?? '{}') as StudioPrefs;
  } catch {
    return {};
  }
}

export function savePrefs(patch: Partial<StudioPrefs>) {
  try {
    localStorage.setItem(PREF_KEY, JSON.stringify({ ...loadPrefs(), ...patch }));
  } catch {
    // 保存できない環境では覚えない
  }
}
