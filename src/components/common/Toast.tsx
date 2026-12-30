import { useEffect } from 'react';
import { create } from 'zustand';
import styles from './Toast.module.css';

// 操作の結果を画面の下に短く知らせる（保存した・書き出した・削除した など）。
// action を付けると、知らせの中にボタン（元に戻す など）を出す
export interface ToastAction {
  label: string;
  run(): void;
  // まだ使えるか（使えなくなったら、ボタンを消して知らせの文だけ残す）
  alive?(): boolean;
}

// 知らせの種類（UX-03）：できたこと（✓）・注意（!）・案内（i）。注意や案内に、成功と同じ緑のチェックを付けない
export type ToastKind = 'ok' | 'warn' | 'info';

interface ToastState {
  toast: { id: number; message: string; action?: ToastAction; kind?: ToastKind } | null;
  show(message: string, action?: ToastAction, kind?: ToastKind): void;
  hide(): void;
  // 使えなくなったボタンを消す（状態が変わったときに呼ぶ）
  checkAction(): void;
}

let seq = 0;
export const useToast = create<ToastState>()((set, get) => ({
  toast: null,
  show: (message, action, kind) => set({ toast: { id: ++seq, message, action, kind } }),
  hide: () => set({ toast: null }),
  checkAction: () => {
    const t = get().toast;
    if (t?.action?.alive && !t.action.alive()) set({ toast: { ...t, action: undefined } });
  },
}));

// 知らせを出す。種類は出す側で決める（UX-03 仕上げ。文の言葉では見分けない）：
// toast.ok（できた）・toast.warn（注意：できなかった・止めた・気をつけること）・toast.info（案内：使い方・決まり）。
// 種類を付けない toast(...) は、以前のエディターの書き方（新しい編集基盤では「案内」の印）
const say = (kind?: ToastKind) => (message: string, action?: ToastAction) => useToast.getState().show(message, action, kind);
export const toast = Object.assign(say(), { ok: say('ok'), warn: say('warn'), info: say('info') });

const MARK: Record<ToastKind, string> = { ok: '✓', warn: '!', info: 'i' };

// kinds：知らせの種類で印を変える（新しい編集基盤。以前のエディターはこれまでどおり ✓）
export function Toast({ kinds = false }: { kinds?: boolean } = {}) {
  const t = useToast((s) => s.toast);
  const hide = useToast((s) => s.hide);
  useEffect(() => {
    if (!t) return;
    // ボタンがあれば押す時間をとって長めに出す
    const timer = setTimeout(hide, t.action ? 6000 : 2600);
    return () => clearTimeout(timer);
  }, [t, hide]);
  if (!t) return null;
  const kind = t.kind ?? 'info';
  return (
    <div key={t.id} className={styles.toast} role="status" aria-live="polite">
      {kinds ? (
        <span className={styles.mark} data-kind={kind} aria-hidden>
          {MARK[kind]}
        </span>
      ) : (
        <span className={styles.check} aria-hidden>✓</span>
      )}
      <span className={styles.message}>{t.message}</span>
      {t.action && (
        <button
          className={styles.action}
          onClick={() => {
            hide();
            t.action!.run();
          }}
        >
          {t.action.label}
        </button>
      )}
    </div>
  );
}
