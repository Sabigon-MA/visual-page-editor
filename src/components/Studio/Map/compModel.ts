// Components の画面で使う情報と操作。HTML・CSS から読み取るだけで、制作物は何も書き換えない
import { useMemo } from 'react';
import { readComponents, matchesComp, type CompData, type CompItem, type CompUse, type CssRef } from '../../../doc/components';
import { pageList } from '../../../doc/types';
import { useCompView, type CompPrefs } from '../../../store/compView';
import { docOf, renderFiles, sheetOf, useStudio } from '../../../store/studio';
import type { MapModel } from './model';
import { useMapView } from '../../../store/mapView';

export interface CompModel {
  base: MapModel;
  files: Record<string, string>; // 表示に使う中身（エラーの間は最後に正しかった中身）
  data: CompData;
}

const st = () => useStudio.getState();
const cv = () => useCompView.getState();

export function useCompModel(base: MapModel): CompModel {
  const project = useStudio((s) => s.project)!;
  const errors = useStudio((s) => s.errors);
  const good = useStudio((s) => s.good);
  const files = useMemo(() => renderFiles({ ...useStudio.getState(), project, errors, good }), [project, errors, good]);
  const pages = useMemo(() => pageList(project), [project.files, project.meta.pageOrder]);
  const data = useMemo(() => readComponents(files, pages, docOf, sheetOf), [files, pages]);
  return useMemo(() => ({ base, files, data }), [base, files, data]);
}

// 画面の外（試験）でも同じ情報を作る
export function compModelOf(base: MapModel): CompModel {
  const files = renderFiles(st());
  return { base, files, data: readComponents(files, pageList(base.project), docOf, sheetOf) };
}

export const pageName = (model: CompModel, file: string) => model.base.byKey.get(file)?.name ?? file;

// 絞り込み・検索のあとに見せる部品
export function visibleComps(model: CompModel, v: Pick<CompPrefs, 'parts' | 'styles' | 'type' | 'filter'> & { page?: string | null }, q: string): CompItem[] {
  // 使用ページの絞り込み（そのページがなくなっていたら絞り込まない）
  const page = v.page && model.files[v.page] !== undefined ? v.page : null;
  return model.data.items.filter(
    (c) =>
      (c.kind === 'part' ? v.parts : v.styles) &&
      (!page || c.uses.some((u) => u.file === page)) &&
      (v.type === 'all' || c.type === v.type) &&
      (v.filter === 'all' ||
        (v.filter === 'used' && c.status === 'used') ||
        (v.filter === 'one' && c.uses.length === 1) ||
        (v.filter === 'unused' && c.status === 'unused') ||
        (v.filter === 'unknown' && (c.status === 'unknown' || c.unknown > 0))) &&
      matchesComp(c, q),
  );
}

// 見ている使用箇所（なければ最初の使用箇所）
export function currentUse(c: CompItem | null, useId: string | null): CompUse | null {
  if (!c || !c.uses.length) return null;
  return c.uses.find((u) => u.id === useId) ?? c.uses[0];
}

// 部品を選ぶ（使用箇所は最初のものに戻す）
export function selectComp(key: string | null) {
  if (cv().sel === key) return;
  cv().patch({ sel: key, use: null, css: 0 });
}

// 使用箇所をページの上で見る
export function showUse(c: CompItem, u: CompUse) {
  const v = cv();
  cv().patch({ sel: c.key, use: u.id, mode: 'page', back: v.mode === 'page' ? v.back : v.mode });
}

// 前・次の使用箇所へ（ページをまたぐ）
export function stepUse(c: CompItem, d: 1 | -1) {
  const u = currentUse(c, cv().use);
  if (!u) return;
  const i = c.uses.indexOf(u);
  const next = c.uses[(i + d + c.uses.length) % c.uses.length];
  cv().patch({ use: next.id });
}

// 一覧（グリッド・リスト）に戻る
export function backToList() {
  cv().patch({ mode: cv().back });
}

// Editor でこの使用箇所の要素を選んで開く。style なら右のパネルの Style Trace を見せる（何も書き換えない）
export function openUseInEditor(u: CompUse, style = false) {
  const s = st();
  if (!s.project || s.project.files[u.file] === undefined) return;
  s.setPage(u.file);
  st().select([u.path]);
  if (style) st().showRight('style');
  else {
    st().openCode(u.file);
    st().revealAt(u.file, u.start);
  }
  st().setWorkspace('editor');
}

// Editor で CSS のルールを開く
export function openCssInEditor(r: CssRef) {
  const s = st();
  if (!s.project || s.project.files[r.file] === undefined) return;
  st().openCode(r.file);
  st().revealAt(r.file, r.start);
  st().setWorkspace('editor');
}

// Pages で、この部品を使うページを選んだ状態にする（見るだけ。Map の配置は変えない）
export function showPagesOf(c: CompItem) {
  const pages = c.pages.filter((p) => c.uses.some((u) => u.file === p));
  if (!pages.length) return;
  const mv = useMapView.getState();
  mv.patch({ tab: 'pages' });
  mv.select(pages);
  useMapView.setState({ reveal: { key: pages[0], seq: (mv.reveal?.seq ?? 0) + 1 } });
}
