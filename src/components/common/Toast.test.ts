import { beforeEach, describe, expect, it } from 'vitest';
import { toast, useToast } from './Toast';

// UX-03 仕上げ：お知らせの種類（できた・注意・案内）は、出す側で決める（文の言葉では見分けない）
describe('お知らせの種類', () => {
  const shown = () => useToast.getState().toast;
  beforeEach(() => useToast.getState().hide());

  it('toast.ok・toast.warn・toast.info で、種類が決まる（文の言葉に関係なく）', () => {
    toast.ok('index.html に変えました（リンクも書き換えました）');
    expect(shown()?.kind).toBe('ok');
    toast.warn('保存できませんでした');
    expect(shown()?.kind).toBe('warn');
    // 「ません」で終わる文でも、出す側が案内とすれば案内
    toast.info('このページには変わった所がありません');
    expect(shown()?.kind).toBe('info');
  });

  it('ボタン（元に戻す など）も一緒に出せる', () => {
    const action = { label: '元に戻す', run: () => {} };
    toast.ok('選んだものを削除しました', action);
    expect(shown()?.message).toBe('選んだものを削除しました');
    expect(shown()?.action).toBe(action);
  });

  it('種類を付けない toast(...)（以前のエディター）は、種類を持たない', () => {
    toast('保存しました');
    expect(shown()?.kind).toBeUndefined();
  });

  it('新しい編集基盤のお知らせは、すべて種類を付けて出している', () => {
    const files = import.meta.glob('../Studio/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    const bare: string[] = [];
    for (const [file, src] of Object.entries(files)) {
      if (file.endsWith('.test.ts')) continue;
      src.split('\n').forEach((line, i) => {
        if (/(^|[^\w.])toast\(/.test(line)) bare.push(`${file}:${i + 1}`);
      });
    }
    expect(Object.keys(files).length).toBeGreaterThan(50);
    expect(bare).toEqual([]);
  });
});
