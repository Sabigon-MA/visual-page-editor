import { expect, it } from 'vitest';

// Windows は大文字と小文字を区別しない。Foo.tsx と foo.ts があると、import { } from './Foo' がどちらを指すか分からなくなり、起動しなくなる
it('大文字・小文字だけが違う名前のファイルがない', () => {
  const files = Object.keys(import.meta.glob('./**/*.{ts,tsx}'));
  const seen = new Map<string, string>();
  const clash: string[] = [];
  for (const f of files) {
    const k = f.replace(/\.tsx?$/, '').toLowerCase();
    if (seen.has(k)) clash.push(`${seen.get(k)} / ${f}`);
    seen.set(k, f);
  }
  expect(files.length).toBeGreaterThan(100);
  expect(clash).toEqual([]);
});
