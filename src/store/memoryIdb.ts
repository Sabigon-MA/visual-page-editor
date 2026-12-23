// テスト用：メモリーの中だけで動く小さな IndexedDB（保存の処理をそのまま試すため。アプリ本体では使わない）。
// このアプリが使う範囲だけを持つ：open（版上げ）・トランザクション（確定と中止）・get・getKey・getAll・put・delete・count・範囲指定。
// トランザクションは 1 つずつ順に動かし、中止したら書いた内容をすべて捨てる。待つ処理が終わって次の順番が来たら自動で確定する
type Key = string | number | Key[];
type Rows = Map<string, { key: Key; value: unknown }>;

function cmp(a: Key, b: Key): number {
  const rank = (k: Key) => (typeof k === 'number' ? 1 : typeof k === 'string' ? 2 : 3);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      const c = cmp(a[i], b[i]);
      if (c) return c;
    }
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

class Range {
  constructor(
    readonly lower: Key,
    readonly upper: Key,
  ) {}
  includes(k: Key) {
    return cmp(this.lower, k) <= 0 && cmp(k, this.upper) <= 0;
  }
  static bound(lower: Key, upper: Key) {
    return new Range(lower, upper);
  }
  static only(k: Key) {
    return new Range(k, k);
  }
}

const id = (k: Key) => JSON.stringify(k);

class Request<T = unknown> {
  result!: T;
  error: unknown = null;
  onsuccess: (() => void) | null = null;
  onerror: (() => void) | null = null;
}

interface StoreDef {
  keyPath: string | string[];
  rows: Rows;
}

class Tx {
  oncomplete: (() => void) | null = null;
  onerror: (() => void) | null = null;
  onabort: (() => void) | null = null;
  error: unknown = null;
  private pending = 0;
  private finished = false;
  private staged = new Map<string, Rows>();
  constructor(
    private db: MemoryDatabase,
    private names: string[],
    private mode: string,
    private release: () => void,
    private start: Promise<void>,
  ) {
    this.later();
  }
  objectStore(name: string) {
    if (!this.names.includes(name)) throw new Error(`NotFoundError: ${name}`);
    return new Store(this, name);
  }
  rows(name: string, write: boolean): Rows {
    if (this.staged.has(name)) return this.staged.get(name)!;
    const base = this.db.stores.get(name)!.rows;
    if (!write) return base;
    if (this.mode !== 'readwrite') throw new Error('ReadOnlyError');
    const copy = new Map(base);
    this.staged.set(name, copy);
    return copy;
  }
  keyOf(name: string, value: Record<string, unknown>): Key {
    const kp = this.db.stores.get(name)!.keyPath;
    return Array.isArray(kp) ? kp.map((k) => value[k] as Key) : (value[kp] as Key);
  }
  run<T>(fn: () => T): Request<T> {
    if (this.finished) throw new Error('TransactionInactiveError');
    const r = new Request<T>();
    this.pending++;
    // 前のトランザクションが終わってから、呼ぶ側が onsuccess を付けたあとで結果を返す（本物と同じく、あとで）
    void this.start.then(() => setTimeout(() => {
      this.pending--;
      if (this.finished) return;
      try {
        r.result = fn();
        r.onsuccess?.();
      } catch (e) {
        r.error = e;
        r.onerror?.();
        this.abort(e);
        return;
      }
      this.later();
    }, 0));
    return r;
  }
  private later() {
    void this.start.then(() => setTimeout(() => {
      if (!this.finished && this.pending === 0) this.commit();
    }, 0));
  }
  private commit() {
    if (this.db.failNextCommit) {
      const e = this.db.failNextCommit;
      this.db.failNextCommit = null;
      this.abort(e);
      return;
    }
    this.finished = true;
    for (const [name, rows] of this.staged) this.db.stores.get(name)!.rows = rows;
    this.release();
    this.oncomplete?.();
  }
  abort(e?: unknown) {
    if (this.finished) throw new Error('InvalidStateError');
    this.finished = true;
    this.error = e ?? null;
    this.staged.clear();
    this.release();
    this.onabort?.();
  }
}

class Store {
  constructor(
    private tx: Tx,
    private name: string,
  ) {}
  private match(q: Key | Range) {
    const rows = this.tx.rows(this.name, false);
    if (q instanceof Range) return [...rows.values()].filter((r) => q.includes(r.key));
    const r = rows.get(id(q));
    return r ? [r] : [];
  }
  get(k: Key) {
    return this.tx.run(() => structuredClone(this.match(k)[0]?.value));
  }
  getKey(k: Key) {
    return this.tx.run(() => this.match(k)[0]?.key);
  }
  getAll() {
    return this.tx.run(() => [...this.tx.rows(this.name, false).values()].sort((a, b) => cmp(a.key, b.key)).map((r) => structuredClone(r.value)));
  }
  count(q?: Key | Range) {
    return this.tx.run(() => (q === undefined ? this.tx.rows(this.name, false).size : this.match(q).length));
  }
  put(value: Record<string, unknown>) {
    return this.tx.run(() => {
      const key = this.tx.keyOf(this.name, value);
      this.tx.rows(this.name, true).set(id(key), { key, value: structuredClone(value) });
      return key;
    });
  }
  delete(q: Key | Range) {
    return this.tx.run(() => {
      const rows = this.tx.rows(this.name, true);
      for (const r of this.match(q)) rows.delete(id(r.key));
      return undefined;
    });
  }
}

export class MemoryDatabase {
  version = 0;
  stores = new Map<string, StoreDef>();
  failNextCommit: unknown = null; // 次のトランザクションの確定を失敗させる（容量の不足などの再現）
  private queue: Promise<void> = Promise.resolve();
  onversionchange: (() => void) | null = null;
  onclose: (() => void) | null = null;
  objectStoreNames = { contains: (n: string) => this.stores.has(n) };
  createObjectStore(name: string, o: { keyPath: string | string[] }) {
    this.stores.set(name, { keyPath: o.keyPath, rows: new Map() });
  }
  transaction(names: string | string[], mode = 'readonly') {
    const list = Array.isArray(names) ? names : [names];
    // 1 つずつ順に動かす。前のトランザクションが終わるまで、要求の処理を始めない
    let release!: () => void;
    const prev = this.queue;
    const own = new Promise<void>((r) => (release = r));
    this.queue = Promise.all([prev, own]).then(() => undefined); // 先に中止しても、前のものより先には進ませない
    return new Tx(this, list, mode, release, prev);
  }
  close() {}
  // テストで中身を直接書き換える（壊れたデータの再現）
  raw(name: string) {
    return this.stores.get(name)!.rows;
  }
}

// globalThis.indexedDB と IDBKeyRange を、メモリーの DB に置き換える
export function installMemoryIdb(): MemoryDatabase {
  const db = new MemoryDatabase();
  const g = globalThis as Record<string, unknown>;
  g.IDBKeyRange = Range;
  g.indexedDB = {
    open(_name: string, version: number) {
      const r = new Request<MemoryDatabase>() as Request<MemoryDatabase> & { onupgradeneeded: ((e: { oldVersion: number }) => void) | null; onblocked: (() => void) | null };
      r.onupgradeneeded = null;
      r.onblocked = null;
      setTimeout(() => {
        r.result = db;
        if (db.version < version) {
          const old = db.version;
          db.version = version;
          r.onupgradeneeded?.({ oldVersion: old });
        }
        r.onsuccess?.();
      }, 0);
      return r;
    },
  };
  return db;
}
