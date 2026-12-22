// 新しい編集基盤の制作物を、ブラウザの中（IndexedDB）に保存する。制作物はいくつでも持てる。
// ホームの活動履歴と、前回の作業状態（パネルの配置など）は localStorage に置く。
import type { DocProject } from '../doc/types';

const DB = 'pageedit';
const STORE = 'projects';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(req.result);
        tx.onerror = () => reject(tx.error ?? req.error);
        tx.onabort = () => reject(tx.error ?? new Error('保存が中止されました'));
      }),
  );
}

export async function listProjects(): Promise<DocProject[]> {
  const all = await run<DocProject[]>('readonly', (s) => s.getAll() as IDBRequest<DocProject[]>);
  return all.sort((a, b) => b.meta.updatedAt - a.meta.updatedAt);
}

export function getProject(id: string): Promise<DocProject | undefined> {
  return run<DocProject | undefined>('readonly', (s) => s.get(id) as IDBRequest<DocProject | undefined>);
}

export async function putProject(p: DocProject): Promise<void> {
  await run('readwrite', (s) => s.put(p));
}

export async function deleteProject(id: string): Promise<void> {
  await run('readwrite', (s) => s.delete(id));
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
