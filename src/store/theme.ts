// 画面の明るさ（UX-07）：PageEdit の画面だけを暗くする。作っているページ・書き出すファイルの色は変えない。
// 選んだ明るさは、このブラウザに覚える（制作物には入らない）。色は src/theme.css。
// 開いたときに一瞬白くならないよう、index.html の短いスクリプトも同じ決まりで data-theme を付ける（KEY と決まりをそろえる）
import { create } from 'zustand';

export type ThemeMode = 'light' | 'dark' | 'auto';
export const THEME_KEY = 'pageedit-theme';
export const THEMES: { v: ThemeMode; label: string; tip: string }[] = [
  { v: 'light', label: '明るい', tip: '明るい：いつも明るい画面にします' },
  { v: 'dark', label: '暗い', tip: '暗い：いつも暗い画面にします' },
  { v: 'auto', label: 'パソコンに合わせる', tip: 'パソコンに合わせる：パソコンやスマホの設定が暗いときだけ、暗い画面にします' },
];
export const asMode = (v: unknown): ThemeMode => (v === 'dark' || v === 'auto' ? v : 'light');
export const isDark = (mode: ThemeMode, system: boolean) => mode === 'dark' || (mode === 'auto' && system);

const query = () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null);
const saved = (): ThemeMode => {
  try {
    return asMode(localStorage.getItem(THEME_KEY));
  } catch {
    return 'light';
  }
};

export const useTheme = create<{ mode: ThemeMode; dark: boolean }>()(() => {
  const mode = saved();
  return { mode, dark: isDark(mode, !!query()?.matches) };
});

function show(mode: ThemeMode) {
  useTheme.setState({ mode, dark: isDark(mode, !!query()?.matches) });
}
export function setTheme(mode: ThemeMode) {
  try {
    localStorage.setItem(THEME_KEY, mode);
  } catch {
    /* 覚えられなくても、この画面の間は使える */
  }
  show(mode);
}

const paint = (dark: boolean) => {
  if (dark) document.documentElement.dataset.theme = 'dark';
  else delete document.documentElement.dataset.theme;
};
export const clearTheme = () => paint(false);

// 新しい PageEdit の画面が出ている間だけ効かせる（以前のエディター・「見た目の調整」は、明るいまま）
export function mountTheme(): () => void {
  paint(useTheme.getState().dark);
  const off = useTheme.subscribe((s) => paint(s.dark));
  const q = query();
  const system = () => show(useTheme.getState().mode);
  // ほかのタブで変えたとき
  const other = (e: StorageEvent) => {
    if (e.key === THEME_KEY) show(asMode(e.newValue));
  };
  q?.addEventListener('change', system);
  window.addEventListener('storage', other);
  return () => {
    off();
    q?.removeEventListener('change', system);
    window.removeEventListener('storage', other);
    paint(false);
  };
}
