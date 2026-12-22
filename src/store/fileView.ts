// Files の表示の状態（選んだファイル・たどってきた順・絞り込み・たたんだフォルダ・コード欄）。
// ユーザー設定（StudioPrefs.map[制作物].files）に覚える。制作物と編集の履歴には入れない（見るだけの画面なので何も書き換えない）
import { create } from 'zustand';
import type { FileType } from '../doc/files';
import { loadPrefs, savePrefs } from './docStorage';

export type FileFilter = 'all' | 'missing' | 'unknown' | 'unused';

export interface FilePrefs {
  sel: string | null; // 選んだファイル（パス）
  back: string[]; // 前に見ていたファイル（新しいものが後ろ。「← 戻る」で戻る）
  ref: string | null; // 選んだ使用箇所（FileRef.id・Mention.id・DynamicLoad.id）
  type: FileType | 'all';
  filter: FileFilter;
  closed: string[]; // たたんだフォルダ
  code: boolean;
  codeTab: 'file' | 'ref'; // このファイル／使用箇所の行
}

interface FileViewState extends FilePrefs {
  projectId: string | null;
  load(projectId: string): void;
  patch(p: Partial<FilePrefs>): void;
}

const DEFAULTS: FilePrefs = { sel: null, back: [], ref: null, type: 'all', filter: 'all', closed: [], code: false, codeTab: 'file' };
const TYPES = ['all', 'html', 'css', 'js', 'image', 'other'];
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

function read(projectId: string): Partial<FilePrefs> {
  const v = loadPrefs().map?.[projectId]?.files as Record<string, unknown> | undefined;
  if (!v || typeof v !== 'object') return {};
  const out: Partial<FilePrefs> = {};
  for (const k of ['sel', 'ref'] as const) if (typeof v[k] === 'string') out[k] = v[k] as string;
  out.back = strings(v.back).slice(-30);
  out.closed = strings(v.closed);
  if (TYPES.includes(v.type as string)) out.type = v.type as FileType | 'all';
  if (['all', 'missing', 'unknown', 'unused'].includes(v.filter as string)) out.filter = v.filter as FileFilter;
  if (typeof v.code === 'boolean') out.code = v.code;
  if (v.codeTab === 'file' || v.codeTab === 'ref') out.codeTab = v.codeTab;
  return out;
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useFileView.getState();
    if (!s.projectId) return;
    const all = loadPrefs().map ?? {};
    const files: FilePrefs = { sel: s.sel, back: s.back, ref: s.ref, type: s.type, filter: s.filter, closed: s.closed, code: s.code, codeTab: s.codeTab };
    all[s.projectId] = { ...all[s.projectId], files };
    savePrefs({ map: all });
  }, 400);
}

export const useFileView = create<FileViewState>()((set, get) => ({
  ...DEFAULTS,
  projectId: null,
  load(projectId) {
    if (get().projectId === projectId) return;
    set({ ...DEFAULTS, ...read(projectId), projectId });
  },
  patch(p) {
    set(p);
    persist();
  },
}));
