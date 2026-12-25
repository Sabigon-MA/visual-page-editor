// 素材の参照の調べ（今のファイルと、元に戻す／やり直すの履歴の各時点）。結果は覚えておき、変わったときだけ調べ直す
import { assetStatus, inHistory, scanRefs, type AssetStatus, type RefScan } from '../../doc/assetRefs';
import { useStudio } from '../../store/studio';

const st = () => useStudio.getState();

let cache: { files: Record<string, string>; assets: Record<string, string>; scan: RefScan } | null = null;
export function currentScan(): RefScan | null {
  const p = st().project;
  if (!p) return null;
  if (cache && cache.files === p.files && cache.assets === p.assets) return cache.scan;
  const scan = scanRefs(p.files, Object.keys(p.assets));
  cache = { files: p.files, assets: p.assets, scan };
  return scan;
}

// 履歴の各時点のファイルは変わらないので、時点ごとに1回だけ調べる（素材が増減したら調べ直す）
const historyCache = new WeakMap<Record<string, string>, { keys: string; scan: RefScan }>();
export function historyScans(): RefScan[] {
  const s = st();
  const p = s.project;
  if (!p) return [];
  const keys = Object.keys(p.assets).sort().join('\n');
  return [...s.past, ...s.future].map(({ files }) => {
    const hit = historyCache.get(files);
    if (hit && hit.keys === keys) return hit.scan;
    const scan = scanRefs(files, Object.keys(p.assets));
    historyCache.set(files, { keys, scan });
    return scan;
  });
}

export const retiredOf = () => st().project?.meta.retiredAssets ?? {};

export function statusOf(asset: string, scan: RefScan): AssetStatus {
  return assetStatus(asset, scan, historyScans(), retiredOf());
}

export function usedInHistory(asset: string): boolean {
  return inHistory(asset, historyScans());
}
