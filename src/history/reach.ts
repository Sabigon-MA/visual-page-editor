// 素材の到達の調べ（段階 6-6）：地点・案を消すとき、どの素材のデータ（blobs）を消してよいか。画面にも IndexedDB にも依存しない。
// 残る地点・案の作業（works）・いまの作業（projects）のどれかが使う素材は消さない。
// どれか 1 つでも読めない（壊れている・新しい版）ときは、使っているかどうかが分からないので、1 つも消さない
import { HISTORY_VERSION, type AssetHash } from './types';

export interface ReachInput {
  candidates: AssetHash[]; // 消す地点・案が使っていた素材
  tables: (Record<string, unknown> | null)[]; // 残る地点・works の素材の表（名前 → hash）。null：読めない
  current: string[]; // いまの作業の素材の中身（data URL）
  currentHashes: AssetHash[]; // いまの作業の素材の hash（準備のときに計算したもの）
  blobData: Map<AssetHash, string | undefined>; // 候補の blobs の中身
}

export function unusedHashes(x: ReachInput): { unused: AssetHash[]; unknown: boolean } {
  if (x.tables.some((t) => t === null || typeof t !== 'object')) return { unused: [], unknown: true };
  const used = new Set<string>(x.currentHashes);
  for (const t of x.tables) for (const h of Object.values(t!)) {
    if (typeof h !== 'string') return { unused: [], unknown: true };
    used.add(h);
  }
  const cur = new Set(x.current);
  const unused: AssetHash[] = [];
  for (const h of new Set(x.candidates)) {
    if (used.has(h)) continue;
    const d = x.blobData.get(h);
    if (d !== undefined && cur.has(d)) continue; // いまの作業が同じ中身を使っている
    unused.push(h);
  }
  return { unused, unknown: false };
}

// 地点・works の記録の素材の表（形が読めなければ null）
export function tableOf(raw: unknown): Record<string, unknown> | null {
  const r = raw as { assets?: unknown; v?: unknown } | undefined;
  if (!r || typeof r !== 'object' || typeof r.v !== 'number' || r.v > HISTORY_VERSION) return null;
  const a = r.assets;
  return a && typeof a === 'object' && !Array.isArray(a) ? (a as Record<string, unknown>) : null;
}
