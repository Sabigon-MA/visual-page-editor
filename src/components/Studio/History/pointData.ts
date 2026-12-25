// 保存地点の中身を、表示のために読む（読み取り専用。保存には使わない）。
// 素材のデータは hash ごとに 1 つだけ覚え、表示用の URL も hash ごとに 1 つだけ作る（地点が多くても同じ画像は 1 つ分）。
// 制作物を閉じた・移ったら resetPointData で捨てる
import { useEffect, useState } from 'react';
import { decodeDataUrl } from '../../../doc/assetCheck';
import type { DocProject } from '../../../doc/types';
import { loadBlobs, loadPointBody, loadWork } from '../../../history/historyDB';
import { viewProject } from '../../../history/snapshot';
import type { AssetHash, PlanInfo, PointInfo, PointState } from '../../../history/types';
import type { BodyCheck } from '../../../history/snapshot';

export type PointView =
  | { ok: true; project: DocProject; state: PointState; missing: string[]; damaged: string[] }
  | { ok: false; reason: string };

let owner: string | null = null;
const blobs = new Map<AssetHash, string>();
const views = new Map<string, Promise<PointView>>();
const urls = new Map<AssetHash, string | null>();

function own(projectId: string) {
  if (owner !== projectId) resetPointData();
  owner = projectId;
}

export function resetPointData() {
  for (const u of urls.values()) if (u) URL.revokeObjectURL(u);
  urls.clear();
  for (const k of [...scoped.keys()]) releaseHistoryScope(k);
  blobs.clear();
  loading.clear();
  views.clear();
  owner = null;
}

// 覚えている中身を読み直させる（削除・素材の修復のあと）。hash：直した素材（表示用の URL も作り直す）
export function resetViews(hash?: AssetHash) {
  views.clear();
  if (!hash) return;
  blobs.delete(hash);
  loading.delete(hash);
  const u = urls.get(hash);
  if (u) URL.revokeObjectURL(u);
  urls.delete(hash);
  for (const m of scoped.values()) {
    const x = m.get(hash);
    if (x) URL.revokeObjectURL(x);
    m.delete(hash);
  }
}

// 読み込み中の素材（hash ごとに 1 つ）。縮小表示が一度にたくさん読み始めても、同じ画像を重ねて読まない（重ねて読むと、地点の数だけ画像のデータの写しができ、メモリが足りなくなる）
type BlobState = 'ok' | 'missing' | 'damaged';
const loading = new Map<AssetHash, Promise<BlobState>>();

function fetchBlobs(projectId: string, hashes: AssetHash[]): Promise<BlobState>[] {
  const need = [...new Set(hashes)].filter((h) => !blobs.has(h) && !loading.has(h));
  if (need.length) {
    const batch = loadBlobs(projectId, need).then((r) => {
      // 制作物が変わったら覚えない（resetPointData で捨てたあとに入れない）
      if (owner === projectId) for (const [h, d] of r.data) if (!blobs.has(h)) blobs.set(h, d);
      return r;
    });
    for (const h of need) {
      const p: Promise<BlobState> = batch.then((r) => (r.data.has(h) ? 'ok' : r.damaged.includes(h) ? 'damaged' : 'missing'));
      loading.set(h, p);
      // 読み終わったら外す（失敗・壊れた画像は覚えないので、次に開いたときに読み直す）
      void p.catch(() => 'missing' as const).then(() => loading.get(h) === p && loading.delete(h));
    }
  }
  return hashes.map((h) => (blobs.has(h) ? Promise.resolve<BlobState>('ok') : loading.get(h)!));
}

async function read(projectId: string, info: PointInfo | PlanInfo): Promise<PointView> {
  const body: BodyCheck = 'planId' in info ? await loadPointBody(projectId, info) : await loadWork(projectId, info.id);
  if (!body.ok) return { ok: false, reason: body.reason };
  const want = [...new Set(Object.values(body.state.assets))];
  const states = await Promise.all(fetchBlobs(projectId, want));
  if (owner !== projectId) return { ok: false, reason: '制作物が変わりました' };
  const { project, missing } = viewProject({ id: projectId, name: '' }, body.state, blobs);
  const bad = new Set(want.filter((_, i) => states[i] === 'damaged'));
  const damaged = Object.entries(body.state.assets).filter(([, h]) => bad.has(h)).map(([n]) => n);
  return { ok: true, project, state: body.state, missing: missing.filter((m) => !damaged.includes(m)), damaged };
}

export function pointView(projectId: string, info: PointInfo): Promise<PointView> {
  own(projectId);
  const key = `${info.id}\n${info.fp}`;
  let p = views.get(key);
  if (!p) {
    p = read(projectId, info).catch((e: unknown) => ({ ok: false as const, reason: `地点を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）` }));
    views.set(key, p);
    // 失敗したものは覚えない（もう一度開いたら読み直す）
    void p.then((v) => {
      if (!v.ok && views.get(key) === p) views.delete(key);
    });
  }
  return p;
}

// 編集中ではない案のいまの作業（works）を、表示のために読む。案の作業が変わると workUpdatedAt が変わるので、読み直す
export function workView(projectId: string, plan: PlanInfo): Promise<PointView> {
  own(projectId);
  const key = `work:${plan.id}\n${plan.workUpdatedAt}`;
  let p = views.get(key);
  if (!p) {
    p = read(projectId, plan).catch((e: unknown) => ({ ok: false as const, reason: `案の作業を読み込めませんでした（${e instanceof Error ? e.message : String(e)}）` }));
    views.set(key, p);
    void p.then((v) => {
      if (!v.ok && views.get(key) === p) views.delete(key);
    });
  }
  return p;
}

// plan が null のあいだは読まない（縮小表示が画面に近づくまで）
export function useWorkView(projectId: string, plan: PlanInfo | null): PointView | null {
  const [v, setV] = useState<{ key: string; view: PointView } | null>(null);
  const key = plan ? `${plan.id}\n${plan.workUpdatedAt}` : '';
  useEffect(() => {
    if (!plan) return;
    let live = true;
    void workView(projectId, plan).then((view) => live && setV({ key, view }));
    return () => {
      live = false;
    };
  }, [projectId, key]); // plan の中身は key で見分ける
  return v && v.key === key ? v.view : null;
}

// seq：変えると読み直す（壊れた画像を直したあとなど）
export function usePointView(projectId: string, info: PointInfo | null, seq = 0): PointView | null {
  const [v, setV] = useState<{ key: string; view: PointView } | null>(null);
  const key = info ? `${info.id}\n${info.fp}\n${seq}` : '';
  useEffect(() => {
    if (!info) return;
    let live = true;
    void pointView(projectId, info).then((view) => live && setV({ key, view }));
    return () => {
      live = false;
    };
  }, [projectId, key]); // info の中身は key で見分ける
  return v && v.key === key ? v.view : null;
}

function makeUrl(h: AssetHash): string | null {
  const data = blobs.get(h);
  const bytes = data ? decodeDataUrl(data) : null;
  return bytes ? URL.createObjectURL(new Blob([bytes as BlobPart], { type: /^data:([^;,]+)/.exec(data!)?.[1] ?? 'application/octet-stream' })) : null;
}

// 地点の素材の表示用 URL（hash ごとに 1 つ。縮小表示で使い、制作物を閉じるまで残す）
export function pointAssetUrl(state: PointState): (path: string) => string | null {
  return (path: string) => {
    const h = state.assets[path];
    if (!h) return null;
    if (!urls.has(h)) urls.set(h, makeUrl(h));
    return urls.get(h)!;
  };
}

// 確認・比較の画面ごとの表示用 URL（hist:制作物ID:…）。画面を閉じたら releaseHistoryScope で解放する（6-17）
const scoped = new Map<string, Map<AssetHash, string | null>>();
export function scopedAssetUrl(state: PointState, scope: string): (path: string) => string | null {
  return (path: string) => {
    const h = state.assets[path];
    if (!h) return null;
    let m = scoped.get(scope);
    if (!m) scoped.set(scope, (m = new Map()));
    if (!m.has(h)) m.set(h, makeUrl(h));
    return m.get(h)!;
  };
}

export function releaseHistoryScope(scope: string) {
  const m = scoped.get(scope);
  if (!m) return;
  for (const u of m.values()) if (u) URL.revokeObjectURL(u);
  scoped.delete(scope);
}

// 作った表示用 URL の数（scope：確認・比較の画面の分だけ。'*'：画面の分すべて。なし：縮小表示の分）
export function liveHistoryUrls(scope?: string): number {
  if (scope === undefined) return [...urls.values()].filter(Boolean).length;
  let n = 0;
  for (const [k, m] of scoped) if (scope === '*' || k === scope) n += [...m.values()].filter(Boolean).length;
  return n;
}
