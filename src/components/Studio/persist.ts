// ブラウザに、保存した制作物を容量の整理で消さないよう頼む（navigator.storage.persist）。
// 断られた・使えないブラウザでも、編集と保存はそのまま続ける。そのときは編集用バックアップを勧める。
// 頼めても、ブラウザのデータを消す操作などで消えることはあるので、「絶対に消えない」とは言わない
import { create } from 'zustand';

export type PersistState = 'unknown' | 'granted' | 'denied' | 'unsupported';

export const usePersist = create<{ state: PersistState }>()(() => ({ state: 'unknown' }));

type StorageLike = { persisted?: () => Promise<boolean>; persist?: () => Promise<boolean> };

let asked: Promise<PersistState> | null = null;

// 1 回の起動で 1 回だけ頼む（何度呼んでも重ねない）
export function requestPersist(storage: StorageLike | undefined = typeof navigator === 'undefined' ? undefined : (navigator.storage as StorageLike | undefined)): Promise<PersistState> {
  if (asked) return asked;
  asked = (async (): Promise<PersistState> => {
    if (!storage?.persist) return 'unsupported';
    try {
      if (storage.persisted && (await storage.persisted())) return 'granted';
      return (await storage.persist()) ? 'granted' : 'denied';
    } catch {
      return 'unsupported';
    }
  })().then((state) => {
    usePersist.setState({ state });
    return state;
  });
  return asked;
}

// テスト用：頼んだことを忘れる
export function resetPersist() {
  asked = null;
  usePersist.setState({ state: 'unknown' });
}

export const PERSIST_TEXT: Record<PersistState, string> = {
  unknown: '',
  granted: 'このブラウザに、保存した制作物を容量の整理で消さないよう頼んであります。ただし、ブラウザのデータを消す操作などで消えることはあります。大切な制作物は、編集用バックアップ（ZIP）も書き出しておいてください。',
  denied: 'このブラウザは、容量が足りなくなったときに、保存した制作物を消すことがあります。大切な制作物は、制作物の名前のメニューの「編集用バックアップ（ZIP）」で手元に残してください。',
  unsupported: 'このブラウザでは、保存した制作物を消さないよう頼めません。容量が足りなくなったときに消えることがあるので、大切な制作物は「編集用バックアップ（ZIP）」で手元に残してください。',
};
