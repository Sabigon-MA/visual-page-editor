// Components の表示の状態（並べ方・選んだ部品・見ている使用箇所・絞り込み・コード欄）。
// ユーザー設定（StudioPrefs.map[制作物].comp）に覚える。制作物と編集の履歴には入れない（見るだけの画面なので何も書き換えない）
import { create } from 'zustand';
import type { CompType } from '../doc/components';
import { loadPrefs, savePrefs } from './docStorage';

export type CompMode = 'grid' | 'list' | 'page';
export type CompUseFilter = 'all' | 'used' | 'one' | 'unused' | 'unknown';

export interface CompPrefs {
  mode: CompMode;
  back: 'grid' | 'list'; // ページで見る前の並べ方（戻るときに使う）
  sel: string | null; // 選んだ部品（CompItem.key）
  use: string | null; // 見ている使用箇所（CompUse.id）
  parts: boolean; // 部品候補を出す
  styles: boolean; // 共通スタイルを出す
  type: CompType | 'all';
  filter: CompUseFilter;
  page: string | null; // 使用ページで絞り込む（そのページで使う部品だけ）
  code: boolean;
  codeTab: 'html' | 'css';
  css: number; // コード欄で見ている CSS のルール（関連する CSS の何番目か）
}

interface CompViewState extends CompPrefs {
  projectId: string | null;
  load(projectId: string): void;
  patch(p: Partial<CompPrefs>): void;
}

const DEFAULTS: CompPrefs = { mode: 'grid', back: 'grid', sel: null, use: null, parts: true, styles: true, type: 'all', filter: 'all', page: null, code: false, codeTab: 'html', css: 0 };
const TYPES = ['all', 'header', 'nav', 'footer', 'aside', 'button', 'card', 'list', 'form', 'media', 'block', 'style'];

function read(projectId: string): Partial<CompPrefs> {
  const v = loadPrefs().map?.[projectId]?.comp as Record<string, unknown> | undefined;
  if (!v || typeof v !== 'object') return {};
  const out: Partial<CompPrefs> = {};
  if (v.mode === 'grid' || v.mode === 'list' || v.mode === 'page') out.mode = v.mode;
  if (v.back === 'grid' || v.back === 'list') out.back = v.back;
  for (const k of ['sel', 'use', 'page'] as const) if (typeof v[k] === 'string') out[k] = v[k] as string;
  for (const k of ['parts', 'styles', 'code'] as const) if (typeof v[k] === 'boolean') out[k] = v[k] as boolean;
  if (TYPES.includes(v.type as string)) out.type = v.type as CompType | 'all';
  if (['all', 'used', 'one', 'unused', 'unknown'].includes(v.filter as string)) out.filter = v.filter as CompUseFilter;
  if (v.codeTab === 'html' || v.codeTab === 'css') out.codeTab = v.codeTab;
  if (typeof v.css === 'number' && Number.isInteger(v.css) && v.css >= 0) out.css = v.css;
  return out;
}

let timer: ReturnType<typeof setTimeout> | null = null;
function persist() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => {
    const s = useCompView.getState();
    if (!s.projectId) return;
    const all = loadPrefs().map ?? {};
    const comp: CompPrefs = { mode: s.mode, back: s.back, sel: s.sel, use: s.use, parts: s.parts, styles: s.styles, type: s.type, filter: s.filter, page: s.page, code: s.code, codeTab: s.codeTab, css: s.css };
    all[s.projectId] = { ...all[s.projectId], comp };
    savePrefs({ map: all });
  }, 400);
}

export const useCompView = create<CompViewState>()((set, get) => ({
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
