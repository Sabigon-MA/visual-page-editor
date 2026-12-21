// キャンバスの iframe の中（表示中のページの DOM）を、ほかの部品（Style Trace・コード・ステータスバー）から参照する
import { create } from 'zustand';
import { parseCss } from '../../doc/css';
import { traceElement, type SheetSource, type Trace } from '../../doc/trace';
import type { StyleState } from '../../doc/css';
import type { FocusResult } from './codeFocus';
import { renderFiles, sheetOf, useStudio } from '../../store/studio';

interface FrameState {
  doc: Document | null;
  focus: FocusResult | null; // Code Focus の対象
  sheets: string[]; // ページが読み込む CSS（順番どおり）
  tick: number; // 表示が新しくなった
}

export const useFrame = create<FrameState>()(() => ({ doc: null, focus: null, sheets: [], tick: 0 }));

export function frameElement(path: string): Element | null {
  return useFrame.getState().doc?.querySelector(`[data-pe="${path}"]`) ?? null;
}

export function sheetSources(): SheetSource[] {
  const s = useStudio.getState();
  const files = renderFiles(s);
  return useFrame.getState().sheets.map((f) => ({ file: f, sheet: files[f] !== undefined ? sheetOf(files[f]) : parseCss('') }));
}

// 選んでいる要素のスタイルを調べる（表示中の DOM が必要）
export function traceOf(path: string, state: StyleState = 'default'): { el: Element; trace: Trace } | null {
  const el = frameElement(path);
  if (!el) return null;
  return { el, trace: traceElement(el, sheetSources(), state) };
}
