// 保存した制作物を消さないよう、ブラウザに頼む（navigator.storage.persist）。断られても・使えなくても止めない
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSIST_TEXT, requestPersist, resetPersist, usePersist } from './persist';

beforeEach(() => resetPersist());

describe('保存の保護の依頼', () => {
  it('まだ頼んでいなければ 1 回だけ頼む（何度呼んでも重ねない）', async () => {
    const persist = vi.fn(async () => true);
    const storage = { persisted: async () => false, persist };
    await Promise.all([requestPersist(storage), requestPersist(storage)]);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(usePersist.getState().state).toBe('granted');
  });

  it('すでに許されていれば頼み直さない', async () => {
    const persist = vi.fn(async () => true);
    expect(await requestPersist({ persisted: async () => true, persist })).toBe('granted');
    expect(persist).not.toHaveBeenCalled();
  });

  it('断られた・使えない・失敗したときも、理由の状態を返すだけで止めない', async () => {
    expect(await requestPersist({ persisted: async () => false, persist: async () => false })).toBe('denied');
    resetPersist();
    expect(await requestPersist({})).toBe('unsupported');
    resetPersist();
    expect(await requestPersist(undefined)).toBe('unsupported');
    resetPersist();
    expect(await requestPersist({ persist: async () => Promise.reject(new Error('x')) })).toBe('unsupported');
  });

  it('許されたときも「絶対に消えない」とは言わない', () => {
    expect(PERSIST_TEXT.granted).toContain('消えることはあります');
    expect(PERSIST_TEXT.granted).not.toContain('絶対');
  });
});
