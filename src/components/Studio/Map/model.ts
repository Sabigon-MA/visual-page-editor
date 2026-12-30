// Map の画面で使う情報をまとめる：ページ（実際の HTML）・構想・リンク（HTML から読み取る）・表示用の配置
import { useMemo } from 'react';
import { arrange, fillMissing, mapNodes, pruneMap, readLinks, readMap, type MapData, type MapNode, type MapRead, type PageLink } from '../../../doc/map';
import { pageLabel, type DocProject } from '../../../doc/types';
import { docOf, useStudio, type MapViewPos } from '../../../store/studio';
import { toast } from '../../common/Toast';

export interface MapModel {
  project: DocProject;
  read: MapRead;
  readOnly: boolean;
  links: PageLink[];
  nodes: MapNode[];
  byKey: Map<string, MapNode>;
  map: MapData; // 表示に使う配置（保存してある配置に、新しいページの置き場所を足したもの）
  outCount: Map<string, number>;
  inCount: Map<string, number>;
  broken: Map<string, PageLink[]>; // ページごとのリンク切れ
}

export function useMapModel(): MapModel {
  const project = useStudio((s) => s.project)!;
  const files = project.files;
  const rawMap = project.meta.map;
  const order = project.meta.pageOrder;
  const read = useMemo(() => readMap(rawMap), [rawMap]);
  const links = useMemo(() => readLinks(files, docOf), [files]);
  const nodes = useMemo(() => mapNodes(project, read.data, (f) => pageLabel(project, f)), [files, order, read]);
  const map = useMemo(() => layoutOf(nodes, links, read), [nodes, links, read]);
  const counts = useMemo(() => countLinks(links), [links]);
  return assemble(project, read, links, nodes, map, counts);
}

// 画面を使わずに同じ情報を作る（試験や、画面の外の処理で使う）
export function mapModelOf(project: DocProject): MapModel {
  const read = readMap(project.meta.map);
  const links = readLinks(project.files, docOf);
  const nodes = mapNodes(project, read.data, (f) => pageLabel(project, f));
  return assemble(project, read, links, nodes, layoutOf(nodes, links, read), countLinks(links));
}

function layoutOf(nodes: MapNode[], links: PageLink[], read: MapRead): MapData {
  const keys = new Set(nodes.map((n) => n.key));
  // まだ保存していない・読めないときは、画面の中だけで並べる（開いただけでは制作物を変えない）
  if (read.kind !== 'ok') return arrange(nodes, links, read.data);
  return fillMissing(nodes, links, pruneMap(read.data, keys));
}

function countLinks(links: PageLink[]) {
  const outCount = new Map<string, number>();
  const inCount = new Map<string, number>();
  const broken = new Map<string, PageLink[]>();
  for (const l of links) {
    if (l.broken) broken.set(l.from, [...(broken.get(l.from) ?? []), l]);
    else {
      outCount.set(l.from, (outCount.get(l.from) ?? 0) + 1);
      inCount.set(l.to, (inCount.get(l.to) ?? 0) + 1);
    }
  }
  return { outCount, inCount, broken };
}

function assemble(project: DocProject, read: MapRead, links: PageLink[], nodes: MapNode[], map: MapData, counts: ReturnType<typeof countLinks>): MapModel {
  return {
    project, read, readOnly: read.kind === 'future' || read.kind === 'broken', links, nodes,
    byKey: new Map(nodes.map((n) => [n.key, n])), map, ...counts,
  };
}

// Map の作業情報を変える（1 回の元に戻すになる）。表示用の配置をもとにするので、初めての変更で全体の配置が保存される
export function commitMap(m: MapModel, fn: (map: MapData) => MapData, label: string, opts: { key?: string; view?: MapViewPos } = {}) {
  if (m.readOnly) {
    toast.warn(m.read.kind === 'future' ? 'この「サイト全体」の情報は新しい版の PageEdit で作られたため、変更できません（表示だけにしています）' : '保存してある「サイト全体」の情報が読めないため、変更できません。上の案内から作り直せます');
    return false;
  }
  useStudio.getState().applyMap(fn(m.map), { label, ...opts });
  return true;
}

export const isMemoKey = (k: string) => k.startsWith('m:');
export const isGroupKey = (k: string) => k.startsWith('g:');
export const memoKey = (id: string) => `m:${id}`;
export const groupKey = (id: string) => `g:${id}`;
