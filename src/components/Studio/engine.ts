// 新しい PageEdit（設計書 v1.1）と、以前のエディターのどちらを使うか。選んだ方をブラウザに覚えておく。
// 何も選んでいないとき（初めて開いたときを含む）は新しい PageEdit。「以前のエディターに戻る」を選んだ人だけ以前のエディターを開く
import { create } from 'zustand';
import { loadPrefs, savePrefs } from '../../store/docStorage';

export const studioByDefault = () => loadPrefs().enabled !== false;

export const useEngine = create<{ studio: boolean }>()(() => ({ studio: studioByDefault() }));

export function switchEngine(studio: boolean) {
  savePrefs({ enabled: studio });
  useEngine.setState({ studio });
}

// 以前のエディターを、選んだことを覚えずに開く（デスクトップ版で旧 .vpe を開いたとき）。次に起動したときは、いつものエディターに戻る
export function openOldEditorOnce() {
  useEngine.setState({ studio: false });
}

// 新しい PageEdit の作業を守る処理（StudioRoot が登録する）。
// デスクトップ版のウィンドウを閉じる前・以前のエディターへ移る前に呼び、続けてよければ true を返す。
// 以前のエディターへ移るときは、作業を守れたあとで open（ファイルを開く）を呼び、開けたときだけ編集画面を閉じる
export type StudioGuardPurpose = 'quit' | 'switch';
type Guard = (purpose: StudioGuardPurpose, open?: () => Promise<boolean>) => Promise<boolean>;
let guard: Guard | null = null;
export function setStudioGuard(g: Guard): () => void {
  guard = g;
  return () => {
    if (guard === g) guard = null;
  };
}
export async function protectStudio(purpose: StudioGuardPurpose, open?: () => Promise<boolean>): Promise<boolean> {
  if (guard) return guard(purpose, open);
  return open ? open() : true;
}

// 新しい PageEdit のウィンドウのタイトル（StudioRoot が登録する。デスクトップ版で使う）
type TitleSource = { get: () => string; subscribe: (fn: () => void) => () => void };
let titleSource: TitleSource | null = null;
const titleListeners = new Set<() => void>();
export function setStudioTitle(src: TitleSource): () => void {
  titleSource = src;
  const off = src.subscribe(() => titleListeners.forEach((fn) => fn()));
  titleListeners.forEach((fn) => fn());
  return () => {
    off();
    if (titleSource === src) titleSource = null;
    titleListeners.forEach((fn) => fn());
  };
}
export const studioTitle = (): string | null => titleSource?.get() ?? null;
export function onStudioTitle(fn: () => void): () => void {
  titleListeners.add(fn);
  return () => void titleListeners.delete(fn);
}
