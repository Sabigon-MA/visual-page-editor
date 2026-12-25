// 制作物（DocProject）と、保存地点の形（StoredState）の変換。画面にも IndexedDB にも依存しない。
// - ファイルは JSON にして fflate で縮める
// - 素材は「名前 → 中身の hash」にする（中身は blobs に 1 つだけ）
// - meta からは、制作物の日時と最後に見たページを外す（それ以外は、この版が知らない項目も残す）
import { deflateSync, inflateSync, strFromU8, strToU8 } from 'fflate';
import type { DocProject } from '../doc/types';
import { pageList } from '../doc/types';
import { assetHash, sha256Hex } from './hash';
import { HISTORY_VERSION, type AssetHash, type PointBody, type PointInfo, type PointState, type SnapMeta } from './types';

// 地点に入れない meta の項目（J-15。制作物の名前も入れない）
export const EXCLUDED_META = ['createdAt', 'updatedAt', 'lastPage'] as const;

export function snapMeta(meta: DocProject['meta']): SnapMeta {
  const out: SnapMeta = {};
  for (const [k, v] of Object.entries(meta)) if (!(EXCLUDED_META as readonly string[]).includes(k) && v !== undefined) out[k] = v;
  return out;
}

// キーの順に並べた JSON（同じ中身なら、どの順で作っても同じ文字になる）
export function stableStringify(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? 'null' : stableStringify(x))).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${stableStringify(o[k])}`)
    .join(',')}}`;
}

export function packFiles(files: Record<string, string>): Uint8Array {
  return deflateSync(strToU8(stableStringify(files)), { level: 6 });
}

// 壊れていたら null
export function unpackFiles(data: unknown): Record<string, string> | null {
  if (!(data instanceof Uint8Array)) return null;
  try {
    const v = JSON.parse(strFromU8(inflateSync(data))) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
    for (const t of Object.values(v)) if (typeof t !== 'string') return null;
    return v as Record<string, string>;
  } catch {
    return null;
  }
}

// 中身の指紋：ファイル・素材の対応・meta が 1 つでも違えば違う値
export async function fingerprint(s: PointState): Promise<string> {
  return `sha256-${await sha256Hex(stableStringify({ files: s.files, assets: s.assets, meta: s.meta }))}`;
}

// data URL のおおよその大きさ（バイト）
export function dataBytes(dataUrl: string): number {
  const i = dataUrl.indexOf(',');
  const body = i < 0 ? dataUrl : dataUrl.slice(i + 1);
  return /;base64/.test(dataUrl.slice(0, Math.max(0, i))) ? Math.floor((body.length * 3) / 4) : body.length;
}

export interface Prepared {
  state: PointState;
  packed: Uint8Array;
  fp: string;
  blobs: Map<AssetHash, string>; // hash → data URL
  size: PointInfo['size'];
}

// 保存地点に入れる中身を作る（トランザクションの外で行う準備。p は呼んだ時点の写し）
export async function prepareSnapshot(src: DocProject): Promise<Prepared> {
  // 待つ処理（hash）の前に、ファイル・素材・meta を写し取る。途中で何かが変わっても、1 つの時点の中身だけで地点を作る
  const p: DocProject = { ...src, files: { ...src.files }, assets: { ...src.assets }, meta: structuredClone(src.meta) };
  const assets: Record<string, AssetHash> = {};
  const blobs = new Map<AssetHash, string>();
  let assetBytes = 0;
  for (const name of Object.keys(p.assets).sort()) {
    const data = p.assets[name];
    if (typeof data !== 'string') continue; // 文字でない素材は残せない（今の保存でも扱えない形）
    const h = await assetHash(data);
    assets[name] = h;
    if (!blobs.has(h)) {
      blobs.set(h, data);
      assetBytes += dataBytes(data);
    }
  }
  const state: PointState = { files: { ...p.files }, assets, meta: snapMeta(p.meta) };
  const packed = packFiles(state.files);
  const fp = await fingerprint(state);
  return { state, packed, fp, blobs, size: { text: packed.length, pages: pageList(p).length, assets: Object.keys(assets).length, assetBytes } };
}

export type BodyCheck = { ok: true; state: PointState } | { ok: false; reason: string };

// 読み出した地点の本体を確かめる（形・展開・指紋）。expectFp：head に記録した指紋
export async function checkBody(raw: unknown, expectFp: string): Promise<BodyCheck> {
  const b = raw as Partial<PointBody> | undefined;
  if (!b || typeof b !== 'object') return { ok: false, reason: '地点の中身が見つかりません' };
  if (typeof b.v !== 'number' || b.v > HISTORY_VERSION) return { ok: false, reason: '新しい版の PageEdit で保存した地点のため、読めません' };
  if (b.enc !== 'deflate-json') return { ok: false, reason: '地点の中身の形式が読めません' };
  const files = unpackFiles(b.files);
  if (!files) return { ok: false, reason: '地点のファイルが壊れています' };
  const assets = b.assets && typeof b.assets === 'object' ? (b.assets as Record<string, unknown>) : null;
  if (!assets || Object.values(assets).some((h) => typeof h !== 'string')) return { ok: false, reason: '地点の素材の対応表が壊れています' };
  const meta = b.meta && typeof b.meta === 'object' && !Array.isArray(b.meta) ? (b.meta as SnapMeta) : null;
  if (!meta) return { ok: false, reason: '地点の情報が壊れています' };
  const state: PointState = { files, assets: assets as Record<string, AssetHash>, meta };
  const fp = await fingerprint(state);
  if (fp !== expectFp || b.fp !== expectFp) return { ok: false, reason: '地点の中身が、保存したときと一致しません（壊れている可能性があります）' };
  return { ok: true, state };
}

// 地点の中身と素材のデータから、表示用の制作物を作る（読み取り専用。保存には使わない）
// data：hash → data URL。見つからない hash の素材は入れず、missing に名前を返す
export function viewProject(base: Pick<DocProject, 'id' | 'name'>, s: PointState, data: Map<AssetHash, string>): { project: DocProject; missing: string[] } {
  const assets: Record<string, string> = {};
  const missing: string[] = [];
  for (const [name, h] of Object.entries(s.assets)) {
    const d = data.get(h);
    if (d === undefined) missing.push(name);
    else assets[name] = d;
  }
  const meta = { ...s.meta, createdAt: 0, updatedAt: 0 } as DocProject['meta'];
  return { project: { version: 2, id: base.id, name: base.name, files: s.files, assets, meta }, missing };
}
