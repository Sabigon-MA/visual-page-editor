// Files の画面で使う情報と操作。HTML・CSS・JS と素材から読み取るだけで、制作物は何も書き換えない
import { useMemo } from 'react';
import { isBroken, isUnknown, matchesFile, readFiles, type DynamicLoad, type FileData, type FileNode, type FileRef, type Mention } from '../../../doc/files';
import { nodeAt } from '../../../doc/html';
import { isHtml } from '../../../doc/types';
import { useFileView, type FilePrefs } from '../../../store/fileView';
import { useFlowView } from '../../../store/flowView';
import { useMapView } from '../../../store/mapView';
import { docOf, renderFiles, useStudio } from '../../../store/studio';
import { currentScan } from '../assetScan';
import { revealPage } from './flowOps';
import type { MapModel } from './model';
import { select } from './ops';

export interface FilesModel {
  base: MapModel;
  files: Record<string, string>; // 表示に使う中身（エラーの間は最後に正しかった中身）
  data: FileData;
}

const st = () => useStudio.getState();
const fv = () => useFileView.getState();

function build(files: Record<string, string>, assets: Record<string, string>): FileData {
  // 画像の参照は素材トレイと同じ調べを使う（中身が今のファイルと同じときは覚えている結果を使う）
  const scan = files === st().project?.files ? currentScan() ?? undefined : undefined;
  return readFiles(files, Object.keys(assets), docOf, scan);
}

export function useFilesModel(base: MapModel): FilesModel {
  const project = useStudio((s) => s.project)!;
  const errors = useStudio((s) => s.errors);
  const good = useStudio((s) => s.good);
  const files = useMemo(() => renderFiles({ ...useStudio.getState(), project, errors, good }), [project, errors, good]);
  const data = useMemo(() => build(files, project.assets), [files, project.assets]);
  return useMemo(() => ({ base, files, data }), [base, files, data]);
}

// 画面の外（試験）でも同じ情報を作る
export function filesModelOf(base: MapModel): FilesModel {
  const files = renderFiles(st());
  return { base, files, data: build(files, base.project.assets) };
}

export const pageName = (model: FilesModel, file: string) => model.base.byKey.get(file)?.name ?? file;

// 絞り込み・検索のあとに見せるファイル
export function visibleFiles(model: FilesModel, v: Pick<FilePrefs, 'type' | 'filter'>, q: string): FileNode[] {
  return model.data.nodes.filter(
    (n) =>
      (v.type === 'all' || n.type === v.type) &&
      (v.filter === 'all' || (v.filter === 'missing' && isBroken(n)) || (v.filter === 'unknown' && isUnknown(n)) || (v.filter === 'unused' && n.status === 'unused')) &&
      matchesFile(n, q),
  );
}

// 使用箇所（確かな参照・確かではない参照・確定できない読み込み）を ID で探す
export type AnyRef = { type: 'ref'; ref: FileRef } | { type: 'mention'; ref: Mention } | { type: 'dynamic'; ref: DynamicLoad };
export function findRef(model: FilesModel, id: string | null): AnyRef | null {
  if (!id) return null;
  const r = model.data.refs.find((x) => x.id === id);
  if (r) return { type: 'ref', ref: r };
  for (const n of model.data.nodes) {
    const m = n.mentions.find((x) => x.id === id);
    if (m) return { type: 'mention', ref: m };
    const d = n.dynamic.find((x) => x.id === id);
    if (d) return { type: 'dynamic', ref: d };
  }
  return null;
}
// 使用箇所が書いてあるファイルと位置
export const refFile = (a: AnyRef) => (a.type === 'ref' ? a.ref.from : a.ref.file);

// ファイルを選ぶ（前のファイルは「← 戻る」で戻れるように覚える）
export function selectFile(path: string | null, ref: string | null = null) {
  const v = fv();
  if (v.sel === path) {
    if (ref !== v.ref) fv().patch({ ref });
    return;
  }
  const back = v.sel && path ? [...v.back.filter((x) => x !== path), v.sel].slice(-30) : v.back;
  fv().patch({ sel: path, ref, back });
}

export function goBack() {
  const v = fv();
  const prev = v.back[v.back.length - 1];
  if (!prev) return;
  fv().patch({ sel: prev, ref: null, back: v.back.slice(0, -1) });
}

// 使用箇所を選ぶ：下のコード欄に、その行を Code Focus と同じ色で示す
export function showRef(id: string) {
  fv().patch({ ref: id, code: true, codeTab: 'ref' });
}

// Editor でファイルを開く（offset があればその位置。HTML ならその要素を選ぶ）。何も書き換えない
export function openInEditor(file: string, offset?: number) {
  const s = st();
  if (!s.project || s.project.files[file] === undefined) return;
  if (isHtml(file)) {
    s.setPage(file);
    const n = offset !== undefined ? nodeAt(docOf(s.project.files[file]), offset) : null;
    if (n) st().select([n.path]);
  }
  st().openCode(file);
  if (offset !== undefined) st().revealAt(file, offset);
  st().setWorkspace('editor');
}

// 素材トレイで見る（画像）。見つからない画像は、素材トレイの「参照切れ」から直す
// 見つからない画像なら、素材トレイの「見つからない画像」の一覧を開いた状態にする
export function openInTray(asset: string | null) {
  const s = st();
  if (!s.project) return;
  s.setLayout({ trayOpen: true });
  const missing = !!asset && s.project.assets[asset] === undefined;
  st().set({ trayAsset: asset && !missing ? asset : null, ...(missing ? { trayBroken: true } : {}) });
  st().setWorkspace('editor');
}

// Pages・Page Flow でこのページを見る
export function openInPages(page: string) {
  useMapView.getState().patch({ tab: 'pages' });
  select(page);
}
export function openInFlow(page: string) {
  useFlowView.getState().patch({ page, sel: null, detail: page });
  revealPage(page);
  useMapView.getState().patch({ tab: 'flow' });
}

// Components から：関係するファイルを Files で見る
export function openInFiles(path: string) {
  selectFile(path);
  useMapView.getState().patch({ tab: 'files' });
}

