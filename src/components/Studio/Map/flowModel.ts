// Page Flow の画面で使う情報：HTML から読み取ったリンク（1 つずつ）と、構想への仮接続（Map の中だけ）
import { useMemo } from 'react';
import { readFlow, type LinkItem } from '../../../doc/links';
import type { MapTentative } from '../../../doc/map';
import { pageList } from '../../../doc/types';
import { docOf, renderFiles, useStudio } from '../../../store/studio';
import type { FlowFilter } from '../../../store/flowView';
import type { MapModel } from './model';

export interface FlowTent {
  t: MapTentative;
  item: LinkItem | null; // 仮接続のリンク元（見つからなければ null）
}

export interface FlowModel {
  base: MapModel;
  files: Record<string, string>; // 表示に使う中身（エラーの間は最後に正しかった中身）
  items: LinkItem[];
  byId: Map<string, LinkItem>;
  byFile: Map<string, LinkItem[]>;
  incoming: Map<string, LinkItem[]>; // 行き先のページ → リンク
  tents: FlowTent[];
  tentOf: Map<string, MapTentative>; // リンク（id）→ 仮接続
  lostTents: FlowTent[]; // リンク元が見つからない仮接続（消さずに残し、要確認に出す）
  counts: Record<FlowFilter, number>;
  errorFiles: Set<string>; // コードにエラーがあるページ（書き換えない）
}

export function useFlowModel(base: MapModel): FlowModel {
  const project = useStudio((s) => s.project)!;
  const errors = useStudio((s) => s.errors);
  const good = useStudio((s) => s.good);
  const files = useMemo(() => renderFiles({ ...useStudio.getState(), project, errors, good }), [project, errors, good]);
  const pages = useMemo(() => pageList(project), [project.files, project.meta.pageOrder]);
  const items = useMemo(() => readFlow(files, docOf, project.assets, pages), [files, pages, project.assets]);
  return useMemo(() => flowOf(base, files, items, errors), [base, files, items, errors]);
}

// 画面を使わずに同じ情報を作る（試験で使う）
export function flowModelOf(base: MapModel): FlowModel {
  const st = useStudio.getState();
  const files = renderFiles(st);
  return flowOf(base, files, readFlow(files, docOf, base.project.assets, pageList(base.project)), st.errors);
}

function flowOf(base: MapModel, files: Record<string, string>, items: LinkItem[], errors: Record<string, unknown>): FlowModel {
  const byId = new Map(items.map((l) => [l.id, l]));
  const byFile = new Map<string, LinkItem[]>();
  const incoming = new Map<string, LinkItem[]>();
  for (const l of items) {
    byFile.set(l.file, [...(byFile.get(l.file) ?? []), l]);
    if (l.to && l.kind === 'page' && l.to !== l.file) incoming.set(l.to, [...(incoming.get(l.to) ?? []), l]);
  }
  // リンク元は「同じページに同じ文字のリンクが 1 つだけ」のときだけ決める。
  // 同じ文字が複数あると、何番目かがずれて別のリンクと取り違えるおそれがあるため、決めずに要確認へ回す（消さない）
  const tents: FlowTent[] = base.map.tentative.map((t) => {
    if (!t.src) return { t, item: null };
    const same = (byFile.get(t.from) ?? []).filter((l) => l.text === t.src!.text);
    return { t, item: same.length === 1 && t.src.nth === 0 ? same[0] : null };
  });
  const tentOf = new Map<string, MapTentative>();
  for (const x of tents) if (x.item && !tentOf.has(x.item.id)) tentOf.set(x.item.id, x.t);
  // 手がかり（src）のある仮接続で、リンク元が見つからない・1 つに決められないもの
  const lostTents = tents.filter((x) => x.t.src && !x.item);
  const counts: Record<FlowFilter, number> = { all: items.length, ok: 0, none: 0, broken: 0, check: 0 };
  for (const l of items) counts[l.status]++;
  counts.check += lostTents.length;
  return { base, files, items, byId, byFile, incoming, tents, tentOf, lostTents, counts, errorFiles: new Set(Object.keys(errors)) };
}
