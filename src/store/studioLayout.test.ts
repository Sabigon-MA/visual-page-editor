import { describe, expect, it } from 'vitest';
import { codeLayout, MIN_CANVAS, PANEL } from './studio';

// キャンバスの幅（画面の幅から、帯・パネル・すき間・コードを引いた残り）
function canvasWidth(body: number, left: boolean, right: boolean, l: ReturnType<typeof codeLayout>): number {
  const side = PANEL.pad + PANEL.rail + PANEL.gap + (left ? PANEL.left + PANEL.gap : 0);
  if (l.mode === 'tab') return body - side - PANEL.gap - l.width;
  return body - side - PANEL.gap - l.width - PANEL.gap - (right ? PANEL.right : PANEL.folded);
}

describe('パネルの幅（UX-03）', () => {
  it('1366px で左右のパネルを開いても、キャンバスに 732px 以上残る（コードを閉じているとき）', () => {
    const canvas = 1366 - PANEL.pad - PANEL.rail - PANEL.gap - PANEL.left - PANEL.gap - PANEL.gap - PANEL.right;
    expect(canvas).toBeGreaterThanOrEqual(732);
  });
});

describe('画面の広さに合わせたコードの置き方', () => {
  it('1280px で左のパネル・コード右固定・Style Trace を同時に出しても、キャンバスが狭くなりすぎない', () => {
    const l = codeLayout({ codeMode: 'right', codeWidth: 520, leftPanel: 'layers', rightOpen: true }, 1280);
    expect(l.mode).toBe('tab');
    expect(l.auto).toBe(true);
    expect(canvasWidth(1280, true, true, l)).toBeGreaterThanOrEqual(MIN_CANVAS);
  });

  it('左のパネルを閉じれば右固定のまま。幅はキャンバスを残す分だけ縮める', () => {
    const l = codeLayout({ codeMode: 'right', codeWidth: 700, leftPanel: null, rightOpen: true }, 1280);
    expect(l.mode).toBe('right');
    expect(l.width).toBeLessThan(700);
    expect(canvasWidth(1280, false, true, l)).toBe(MIN_CANVAS);
  });

  it('広い画面では設定どおり', () => {
    expect(codeLayout({ codeMode: 'right', codeWidth: 520, leftPanel: 'layers', rightOpen: true }, 1920)).toEqual({ mode: 'right', width: 520, auto: false });
    expect(codeLayout({ codeMode: 'float', codeWidth: 520, leftPanel: 'layers', rightOpen: true }, 900).mode).toBe('float');
  });

  it('タブのときも、右のパネルがキャンバスを押しつぶさない', () => {
    const l = codeLayout({ codeMode: 'tab', codeWidth: 900, leftPanel: 'layers', rightOpen: true }, 1280);
    expect(canvasWidth(1280, true, true, l)).toBeGreaterThanOrEqual(MIN_CANVAS);
  });
});
