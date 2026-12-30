// @vitest-environment jsdom
// 「バックアップから開く」：必ず新しい制作物として保存し、元の ID を使わない。読めない・保存できないときは何も残さない
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import type { DocProject } from '../../doc/types';

const db = vi.hoisted(() => ({ puts: [] as DocProject[], fail: false, gate: null as null | Promise<void> }));
vi.mock('../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../store/docStorage')>()),
  putProject: vi.fn(async (p: DocProject) => {
    if (db.gate) await db.gate;
    if (db.fail) throw Object.assign(new Error('quota'), { name: 'QuotaExceededError' });
    db.puts.push(p);
  }),
  logActivity: vi.fn(),
}));
const answers = vi.hoisted(() => ({ name: '' as string | null, titles: [] as string[], messages: [] as string[] }));
vi.mock('../Dialog/confirm', () => ({
  choiceDialog: vi.fn(async () => 'cancel'),
  confirmDialog: vi.fn(async (o: { title: string; message?: string }) => {
    answers.titles.push(o.title);
    answers.messages.push(o.message ?? '');
    return true;
  }),
  promptDialog: vi.fn(async (o: { title: string; message?: string }) => {
    answers.titles.push(o.title);
    answers.messages.push(o.message ?? '');
    return answers.name;
  }),
}));

const { useStudio } = await import('../../store/studio');
const { openBackup } = await import('./backupImport');

const st = () => useStudio.getState();
const recovery = JSON.stringify({ format: 'pageedit-recovery', version: 1, project: { id: 'p-original', name: '元の名前' }, pageOrder: ['index.html'], createdAt: 77, retiredAssets: { 'old.png': 'a.png' } });
const file = (entries: Record<string, string>, name = 'b.zip') => {
  const z = zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, strToU8(v)])));
  return new File([z as BlobPart], name, { type: 'application/zip' });
};
const good = () => file({ 'index.html': '<!DOCTYPE html><html><body><h1>戻した</h1></body></html>', '_pageedit-recovery/recovery.json': recovery });

beforeEach(() => {
  st().closeEditor();
  db.puts = [];
  db.fail = false;
  db.gate = null;
  answers.name = '戻した制作物';
  answers.titles = [];
  answers.messages = [];
});

describe('バックアップから開く', () => {
  it('新しい ID の制作物として保存してから開く。入らないものを先に知らせる', async () => {
    expect(await openBackup(good())).toBe(true);
    expect(db.puts).toHaveLength(1);
    const p = db.puts[0];
    expect(p.id).not.toBe('p-original');
    expect(p.name).toBe('戻した制作物');
    expect(p.meta.createdAt).toBe(77);
    expect(p.meta.retiredAssets).toEqual({ 'old.png': 'a.png' });
    expect(st().project?.id).toBe(p.id);
    expect(st().screen).toBe('editor');
    expect(answers.messages[0]).toContain('記録（別案と履歴の過去の記録）');
    expect(answers.messages[0]).toContain('ほかの制作案');
    expect(answers.messages[0]).toContain('いまある制作物は変わりません');
  });

  it('同じバックアップを 2 回開くと、別々の制作物になる（上書きしない）', async () => {
    await openBackup(good());
    st().closeEditor();
    await openBackup(good());
    expect(db.puts).toHaveLength(2);
    expect(db.puts[0].id).not.toBe(db.puts[1].id);
  });

  it('「やめる」なら何も保存しない', async () => {
    answers.name = null;
    expect(await openBackup(good())).toBe(false);
    expect(db.puts).toHaveLength(0);
    expect(st().project).toBeNull();
  });

  it('ふつうのサイトの zip は、理由を出して何も保存しない', async () => {
    expect(await openBackup(file({ 'index.html': '<html></html>' }))).toBe(false);
    expect(answers.titles).toEqual(['このファイルは開けません']);
    expect(db.puts).toHaveLength(0);
  });

  it('保存できなければ開かず、制作物を残さない', async () => {
    db.fail = true;
    expect(await openBackup(good())).toBe(false);
    expect(answers.titles.at(-1)).toBe('保存できなかったため、開いていません');
    expect(st().project).toBeNull();
  });

  // 段階 8-5：保存を待っているあいだに、別の制作物を開いて編集を始めたら、その編集画面を切り替えない（MG-05）
  it('保存を待っているあいだに別の制作物を開いて編集したら、勝手に切り替えない。バックアップは一覧に残す', async () => {
    let open!: () => void;
    db.gate = new Promise<void>((r) => (open = r));
    const p = openBackup(good());
    await new Promise((r) => setTimeout(r, 20));
    const other: DocProject = { version: 2, id: 'other', name: '別の制作物', files: { 'index.html': '<!DOCTYPE html><html><body><h1>別</h1></body></html>' }, assets: {}, meta: { createdAt: 1, updatedAt: 1 } };
    st().openProject(other);
    st().applyFiles({ 'index.html': '<!DOCTYPE html><html><body><h1>編集中</h1></body></html>' });
    expect(st().past).toHaveLength(1);
    open();
    expect(await p).toBe(false);
    expect(st().project?.id).toBe('other');
    expect(st().project?.files['index.html']).toContain('編集中');
    expect(st().past).toHaveLength(1);
    expect(db.puts.filter((x) => x.id !== 'other')).toHaveLength(1);
  });
});
