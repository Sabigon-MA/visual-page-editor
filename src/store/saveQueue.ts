// 制作物の保存の順番と状態を管理する（UF-16・DH-14・DH-19・T-15）。
// - 編集のたびに変更番号を進め、「保存済み」は最新の変更番号を保存できたときだけにする
// - 保存は1件ずつ。保存中に編集されたら、終わってから最新の状態をもう一度保存する
// - 制作物を開くたびに別の「回」（session）とし、前の回の保存の結果が今の表示に混ざらないようにする
// - 失敗したら、上限つきで少し間をあけて自動で再試行する。容量不足など、繰り返しても直らない失敗は自動では繰り返さない
import type { DocProject } from '../doc/types';

export type SaveStatus = 'saved' | 'pending' | 'saving' | 'error';
// conflict：ほかのタブ（画面）が先に保存・削除していたため止めた（古い内容で上書きしない。自動では繰り返さない）
export type SaveErrorKind = 'quota' | 'invalid' | 'conflict' | 'other';

export interface SaveError {
  kind: SaveErrorKind;
  message: string; // 画面に出す説明（平易な言葉）
  detail: string; // 元のエラーの文
}

export interface SaveState {
  status: SaveStatus;
  error: SaveError | null;
  retrying: boolean; // 自動の再試行を待っている
}

// 回ごとの保存の印。stamp：最後に読み込んだ・保存した記録の meta.updatedAt（保存先が変わっていないかを確かめる）
export interface SaveContext {
  stamp: number | undefined;
}

export interface SaveQueueOptions {
  put(p: DocProject, ctx?: SaveContext): Promise<void>;
  debounceMs?: number;
  retryDelays?: number[]; // 自動の再試行の間隔（回数の上限でもある）
  onChange?(session: number, state: SaveState): void;
}

interface Session {
  id: number;
  projectId: string;
  rev: number; // 編集の番号
  savedRev: number; // 保存できた番号
  latest: DocProject;
  inflight: Promise<void> | null;
  timer: ReturnType<typeof setTimeout> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retries: number;
  error: SaveError | null;
  closed: boolean;
  ctx?: SaveContext;
}

const CONFLICT_MESSAGE = {
  changed: 'ほかのタブ（または画面）でこの制作物が保存されたため、古い内容で上書きしないよう保存を止めました。今の編集内容はこの画面に残っています。バックアップ（続きを編集するためのZIP）を保存してから、制作物を開き直してください',
  planSwitched: 'ほかのタブ（または画面）で、この制作物の編集中の案が切り替わったため、古い内容で上書きしないよう保存を止めました。今の編集内容はこの画面に残っています。バックアップ（続きを編集するためのZIP）を保存してから、最新を開き直してください',
  deleted: 'この制作物は、ほかのタブ（または画面）で削除されています。復活させないよう保存を止めました。今の編集内容を残すときは、バックアップ（続きを編集するためのZIP）を保存してください',
};

export function conflictError(why: keyof typeof CONFLICT_MESSAGE): Error {
  const e = new Error(CONFLICT_MESSAGE[why]);
  e.name = 'SaveConflictError';
  return e;
}

// 保存のエラーを、利用者に伝わる言葉に分ける
export function classifySaveError(e: unknown): SaveError {
  const detail = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || /quota|容量/i.test(detail)) {
    return { kind: 'quota', message: '保存先（このブラウザ）の容量が足りないため保存できません。使っていない制作物や大きな画像を削除するか、バックアップを ZIP で書き出してください', detail };
  }
  if (name === 'SaveConflictError') return { kind: 'conflict', message: (e as Error).message, detail };
  if (name === 'InvalidProjectError') return { kind: 'invalid', message: (e as Error).message, detail };
  return { kind: 'other', message: '保存できませんでした。しばらくしてから再試行してください', detail };
}

// 保存する前に、壊れたデータがないかを確かめる（壊れた素材を保存して「保存済み」と出さないため）
// 保存を止めるほどの問題（ページなどのファイルの中身が読めない）があるか。
// 壊れた素材は保存を止めない（ほかの正常な編集まで保存できなくなるため）。brokenAssets で見つけて知らせる
export function validateProject(p: DocProject): string | null {
  for (const [f, t] of Object.entries(p.files)) if (typeof t !== 'string') return `ファイル「${f}」の中身が読めません`;
  return null;
}

export class SaveQueue {
  private sessions = new Map<number, Session>();
  private chains = new Map<string, Promise<void>>(); // 同じ制作物への書き込みは、回をまたいでも順番どおりに
  private nextId = 1;
  private readonly debounceMs: number;
  private readonly retryDelays: number[];

  constructor(private readonly opts: SaveQueueOptions) {
    this.debounceMs = opts.debounceMs ?? 700;
    this.retryDelays = opts.retryDelays ?? [2000, 5000, 15000];
  }

  // 制作物を開いた：新しい回を始める（保存済みの状態から）
  // ctx：保存先が変わっていないかを確かめる印（put にそのまま渡す）
  open(p: DocProject, ctx?: SaveContext): number {
    const id = this.nextId++;
    this.sessions.set(id, { id, projectId: p.id, rev: 0, savedRev: 0, latest: p, inflight: null, timer: null, retryTimer: null, retries: 0, error: null, closed: false, ctx });
    this.emit(id);
    return id;
  }

  // 編集した：少し待ってから保存する
  change(id: number, p: DocProject) {
    const s = this.sessions.get(id);
    if (!s || s.closed) return;
    s.rev++;
    s.latest = p;
    this.clearTimer(s);
    // 容量不足・壊れたデータのときは、直るまで自動では保存し直さない（編集の内容は覚えておく）
    if (!(s.error && s.error.kind !== 'other')) s.timer = setTimeout(() => void this.run(s), this.debounceMs);
    this.emit(id);
  }

  state(id: number): SaveState {
    const s = this.sessions.get(id);
    if (!s) return { status: 'saved', error: null, retrying: false };
    const status: SaveStatus = s.inflight ? 'saving' : s.error ? 'error' : s.savedRev < s.rev ? 'pending' : 'saved';
    return { status, error: s.error, retrying: !!s.retryTimer };
  }

  // 回の保存の印（地点を保存するときに、保存先が変わっていないかを確かめる）
  context(id: number): SaveContext | undefined {
    return this.sessions.get(id)?.ctx;
  }

  // 保存していない変更があるか
  dirty(id: number): boolean {
    const s = this.sessions.get(id);
    return !!s && s.savedRev < s.rev;
  }

  // 今すぐ保存し、最新の変更まで保存できたかを返す（ホームへ戻る前・手で保存するとき）
  async flush(id: number): Promise<boolean> {
    const s = this.sessions.get(id);
    if (!s) return true;
    this.clearTimer(s);
    if (s.retryTimer) {
      clearTimeout(s.retryTimer);
      s.retryTimer = null;
    }
    s.retries = 0;
    // 保存中に編集が増えても、最新の番号まで保存し終えるまで続ける（編集が続いて終わらないときの上限つき）
    for (let guard = 0; guard < 50; guard++) {
      if (s.retryTimer) {
        clearTimeout(s.retryTimer);
        s.retryTimer = null;
      }
      if (s.inflight) {
        await s.inflight;
        continue;
      }
      if (s.savedRev >= s.rev) return true;
      s.error = null;
      await this.run(s, true);
      if (s.error) return false;
    }
    return s.savedRev >= s.rev;
  }

  // 保存を止める（ほかのタブで案が切り替わったと分かったときなど）。自動では保存し直さない。編集の内容は覚えておく
  stop(id: number, e: Error) {
    const s = this.sessions.get(id);
    if (!s || s.closed) return;
    this.clearTimer(s);
    if (s.retryTimer) clearTimeout(s.retryTimer);
    s.retryTimer = null;
    s.error = classifySaveError(e);
    this.emit(id);
  }

  // 回を終える（保存せずに離れた・保存を終えて離れた）。待っている保存と再試行はやめる。書き込み中のものは最後まで行う
  close(id: number) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.closed = true;
    this.clearTimer(s);
    if (s.retryTimer) clearTimeout(s.retryTimer);
    s.retryTimer = null;
    this.sessions.delete(id);
  }

  // 同じ制作物への書き込みを順番に行う（ホームでの名前の変更・複製・削除もここを通す）
  serialize<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.chains.get(projectId) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    const done = next.then(() => undefined, () => undefined);
    this.chains.set(projectId, done);
    void done.then(() => {
      if (this.chains.get(projectId) === done) this.chains.delete(projectId);
    });
    return next;
  }

  // 同じ制作物への書き込みが全部終わるのを待つ（開き直す前に、前の回の書き込みを待つ）
  async settled(projectId: string): Promise<void> {
    await this.chains.get(projectId);
  }

  private clearTimer(s: Session) {
    if (s.timer) clearTimeout(s.timer);
    s.timer = null;
  }

  private run(s: Session, manual = false): Promise<void> {
    if (s.inflight) return s.inflight;
    if (s.savedRev >= s.rev) return Promise.resolve();
    s.timer = null;
    s.inflight = (async () => {
      while (s.savedRev < s.rev) {
        const rev = s.rev;
        const p = s.latest;
        const invalid = validateProject(p);
        try {
          if (invalid) {
            const e = new Error(invalid);
            e.name = 'InvalidProjectError';
            throw e;
          }
          await this.serialize(s.projectId, () => this.opts.put(p, s.ctx));
          s.savedRev = Math.max(s.savedRev, rev);
          s.error = null;
          s.retries = 0;
        } catch (e) {
          s.error = classifySaveError(e);
          if (!manual && !s.closed) this.scheduleRetry(s);
          break;
        }
        if (s.closed) break;
      }
    })().finally(() => {
      s.inflight = null;
      this.emit(s.id);
    });
    this.emit(s.id);
    return s.inflight;
  }

  // 自動の再試行（上限つき）。容量不足・壊れたデータは、繰り返しても直らないので自動では繰り返さない
  private scheduleRetry(s: Session) {
    if (!s.error || s.error.kind !== 'other' || s.retries >= this.retryDelays.length) return;
    const delay = this.retryDelays[s.retries++];
    s.retryTimer = setTimeout(() => {
      s.retryTimer = null;
      if (s.closed) return;
      s.error = null;
      void this.run(s);
    }, delay);
  }

  private emit(id: number) {
    this.opts.onChange?.(id, this.state(id));
  }
}
