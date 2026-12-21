import { decodeDataUrl } from './assetCheck';

// 素材（data URL）を、表示用の blob: URL にする。同じ中身なら同じ URL を使い回す。
// URL は「控えの単位」（scope）ごとに分けて持つ。ホームの縮小表示は制作物ごと（home:制作物ID）、
// 編集画面とプレビューは開いている制作物（edit:制作物ID）。同じ素材の名前でも、制作物が違えば互いに影響しない。
// 使わなくなった URL は解放する（中身が変わった・素材がなくなった・画面を移った）。
type Cache = Map<string, { data: string; url: string }>;
const scopes = new Map<string, Cache>();

export const homeScope = (projectId: string) => `home:${projectId}`;
export const editScope = (projectId: string) => `edit:${projectId}`;

// 壊れている・空のデータは null（表示できない画像として扱い、画面を止めない）
function toBlob(dataUrl: string): Blob | null {
  const bytes = decodeDataUrl(dataUrl);
  if (!bytes) return null;
  const mime = /^data:([^;,]+)/.exec(dataUrl)?.[1] ?? 'application/octet-stream';
  return new Blob([bytes as BlobPart], { type: mime });
}

export function assetUrlFor(assets: Record<string, string>, scope: string) {
  let cache = scopes.get(scope);
  if (!cache) scopes.set(scope, (cache = new Map()));
  // この単位で、今の素材にない・中身が変わった分の URL を解放する
  for (const [path, hit] of cache) {
    if (assets[path] === hit.data) continue;
    URL.revokeObjectURL(hit.url);
    cache.delete(path);
  }
  const own = cache;
  return (path: string): string | null => {
    const data = assets[path];
    if (!data) return null;
    const hit = own.get(path);
    if (hit && hit.data === data) return hit.url;
    if (hit) URL.revokeObjectURL(hit.url);
    const blob = toBlob(data);
    if (!blob) {
      own.delete(path);
      return null;
    }
    const url = URL.createObjectURL(blob);
    own.set(path, { data, url });
    return url;
  };
}

// 単位ごとまとめて解放する。which：単位の名前、または名前を選ぶ条件
export function releaseAssetUrls(which: string | ((scope: string) => boolean)) {
  for (const [scope, cache] of scopes) {
    if (typeof which === 'string' ? scope !== which : !which(scope)) continue;
    for (const { url } of cache.values()) URL.revokeObjectURL(url);
    scopes.delete(scope);
  }
}

// 今持っている URL の数（確かめる用）
export function liveAssetUrls(scope?: string): number {
  let n = 0;
  for (const [s, cache] of scopes) if (scope === undefined || s === scope) n += cache.size;
  return n;
}
