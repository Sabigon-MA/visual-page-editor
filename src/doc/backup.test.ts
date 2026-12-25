// 編集用バックアップ（控えの zip）の読み込み（K-01〜K-03）：形・版・パス・大きさを確かめ、新しい制作物の中身を作る
import { afterEach, describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { BACKUP_LIMITS, readBackup, safeEntryPath } from './backup';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
const png = () => Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0));
const page = (body: string) => `<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body>${body}</body></html>`;
const recovery = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ format: 'pageedit-recovery', version: 1, project: { id: 'p-old', name: '凪の庭' }, exportedAt: '2026-12-24T01:02:03.000Z', pageOrder: ['index.html', 'about.html'], lastPage: 'about.html', map: { v: 1, cards: {} }, ...extra });
const zip = (entries: Record<string, Uint8Array | string>) => zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v])));
const base = (extra: Record<string, Uint8Array | string> = {}) => ({
  'index.html': page('<img src="images/a.png"><a href="about.html">about</a>'),
  'about.html': page('<script src="main.js"></script>'),
  'style.css': 'body{color:red}',
  'main.js': 'window.__ran = true;',
  'images/a.png': png(),
  ...extra,
});

const saved = { ...BACKUP_LIMITS };
afterEach(() => Object.assign(BACKUP_LIMITS, saved));

describe('編集用バックアップを読む', () => {
  it('以前の版（version 1）の控えをそのまま読める。ページの並び・最後のページ・Map を戻す', () => {
    const r = readBackup(zip(base({ '_pageedit-recovery/recovery.json': recovery() })));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.content;
    expect(c.name).toBe('凪の庭');
    expect(Object.keys(c.files).sort()).toEqual(['about.html', 'index.html', 'main.js', 'style.css']);
    expect(c.assets['images/a.png']).toBe(`data:image/png;base64,${PNG}`);
    expect(c.meta.pageOrder).toEqual(['index.html', 'about.html']);
    expect(c.meta.lastPage).toBe('about.html');
    expect(c.meta.map).toEqual({ v: 1, cards: {} });
    expect(c.meta.retiredAssets).toBeUndefined();
    expect(c.missing).toEqual([]);
    // 復旧情報のフォルダーは制作物に入れない。JavaScript は文字として読むだけ
    expect(Object.keys(c.files).some((f) => f.startsWith('_pageedit-recovery'))).toBe(false);
    expect((globalThis as { __ran?: boolean }).__ran).toBeUndefined();
  });

  it('作成日時と、素材の改名前の名前（任意の項目）を戻す', () => {
    const r = readBackup(zip(base({ '_pageedit-recovery/recovery.json': recovery({ createdAt: 12345, retiredAssets: { 'images/old.png': 'images/a.png', bad: 3 } }) })));
    expect(r.ok && r.content.meta.createdAt).toBe(12345);
    expect(r.ok && r.content.meta.retiredAssets).toEqual({ 'images/old.png': 'images/a.png' });
  });

  it('サイト自身が _pageedit-recovery を使っていて、番号付きのフォルダーになった控えも読める', () => {
    const r = readBackup(
      zip(
        base({
          '_pageedit-recovery/recovery.json': '{"site":"own file"}',
          '_pageedit-recovery-2/recovery.json': recovery(),
        }),
      ),
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.content.recoveryDir).toBe('_pageedit-recovery-2');
    expect(r.content.files['_pageedit-recovery/recovery.json']).toBe('{"site":"own file"}');
  });

  it('ページで使っているのに入っていない素材（書き出しで除いたもの）を知らせる。推測で置き換えない', () => {
    const files = base({ '_pageedit-recovery/recovery.json': recovery() }) as Record<string, Uint8Array | string>;
    delete files['images/a.png'];
    const r = readBackup(zip(files));
    expect(r.ok && r.content.missing).toEqual(['images/a.png']);
    expect(r.ok && r.content.assets).toEqual({});
  });

  it('ふつうのサイトの zip は読まない', () => {
    const r = readBackup(zip(base()));
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toContain('ふつうのサイトの zip は読み込めません');
  });

  it('新しい版の控え・形の違う復旧情報・ページの無い控えは読まない', () => {
    expect(readBackup(zip(base({ '_pageedit-recovery/recovery.json': recovery({ version: 2 }) }))).ok).toBe(false);
    expect(readBackup(zip(base({ '_pageedit-recovery/recovery.json': '{"format":"other"}' }))).ok).toBe(false);
    expect(readBackup(zip(base({ '_pageedit-recovery/recovery.json': '{壊れた' }))).ok).toBe(false);
    expect(readBackup(zip({ 'style.css': 'a{}', '_pageedit-recovery/recovery.json': recovery() })).ok).toBe(false);
  });

  it('壊れた zip・zip でないファイルは読まない', () => {
    const good = zip(base({ '_pageedit-recovery/recovery.json': recovery() }));
    expect(readBackup(good.slice(0, good.length - 30)).ok).toBe(false);
    expect(readBackup(strToU8('これは zip ではありません')).ok).toBe(false);
  });

  it('外へ出るパス・絶対パス・ドライブ名・バックスラッシュのファイルがあれば読まない', () => {
    for (const bad of ['../evil.html', 'a/../../evil.html', '/abs.html', 'C:/win.html', 'a\\b.html', 'a//b.html']) {
      const r = readBackup(zip(base({ [bad]: 'x', '_pageedit-recovery/recovery.json': recovery() })));
      expect(r.ok, bad).toBe(false);
    }
    expect(safeEntryPath('css/style.css')).toBe(true);
    expect(safeEntryPath('./a.html')).toBe(false);
  });

  it('ファイルが多すぎる・展開すると大きすぎる zip は読まない', () => {
    BACKUP_LIMITS.files = 3;
    expect(readBackup(zip(base({ '_pageedit-recovery/recovery.json': recovery() }))).ok).toBe(false);
    Object.assign(BACKUP_LIMITS, saved);
    BACKUP_LIMITS.total = 100;
    const r = readBackup(zip(base({ '_pageedit-recovery/recovery.json': recovery() })));
    expect(!r.ok && r.reason).toContain('大きすぎます');
  });

  it('文字として読めないファイルは消さずに素材として残し、知らせる', () => {
    const r = readBackup(zip(base({ 'fonts/a.woff2': new Uint8Array([0xff, 0xfe, 0x00, 0x80]), '_pageedit-recovery/recovery.json': recovery() })));
    expect(r.ok && r.content.binary).toEqual(['fonts/a.woff2']);
    expect(r.ok && r.content.assets['fonts/a.woff2']).toMatch(/^data:application\/octet-stream;base64,/);
  });
});
