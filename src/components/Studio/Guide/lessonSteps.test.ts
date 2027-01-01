import { describe, expect, it } from 'vitest';
import { LAYOUT_FILE } from '../../../doc/freeGrid';
import { lessonProject } from '../../../doc/templates';
import { findHowTo, HOWTO } from './howto';
import { STEPS, type Look, type StepId } from './lessonSteps';

const p0 = lessonProject();
const now = (files: Record<string, string> = {}, over: Partial<Look> = {}): Look => ({ project: { ...p0, files: { ...p0.files, ...files } }, page: 'index.html', busy: false, preview: false, ...over });
const base = { ...now(), tried: false };
const done = (id: StepId, n: Look, b = base) => STEPS.find((s) => s.id === id)!.done(n, b);
const html = p0.files['index.html'];

describe('チュートリアル', () => {
  it('はじめたばかりでは、どの手順もできていない', () => {
    for (const s of STEPS) expect(s.done(now(), base), s.id).toBe(false);
  });
  it('それぞれの操作で、その手順ができたことになる', () => {
    const named = html.replace('お店の名前</h1>', '喫茶 みなも</h1>');
    expect(done('word', now({ 'index.html': named }))).toBe(true);
    expect(done('word', now({ 'index.html': named }, { busy: true }))).toBe(false); // 入力の途中では進まない
    expect(done('move', now({ [LAYOUT_FILE]: `${p0.files[LAYOUT_FILE]}\n/* 動いた */` }))).toBe(true);
    expect(done('look', now({ 'css/style.css': `${p0.files['css/style.css']}\nh1 { color: red; }` }))).toBe(true);
    expect(done('look', now({ [LAYOUT_FILE]: 'x' }))).toBe(false); // 動かしただけでは、見た目を選んだことにならない
    const withBtn = (h: string) => now({ 'index.html': html.replace('</h1>', `</h1><a href="${h}">お問い合わせ</a>`) });
    expect(done('button', withBtn('#'))).toBe(true);
    expect(done('press', withBtn('#'))).toBe(false);
    expect(done('press', withBtn('#top'))).toBe(true);
    expect(done('try', now(), { ...base, tried: true })).toBe(true);
    expect(done('try', now({}, { preview: true }), { ...base, tried: true })).toBe(false); // 編集に戻るまで待つ
  });
});
describe('使い方', () => {
  it('言葉で探せる。空なら全部、なければ空', () => {
    expect(findHowTo('')).toBe(HOWTO);
    expect(findHowTo('ＺＩＰ 公開').flatMap((c) => c.items.map((x) => x.q))).toContain('インターネットに公開したい');
    expect(findHowTo('あいうえお')).toEqual([]);
  });
});
