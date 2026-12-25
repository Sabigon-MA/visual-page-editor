// 素材と中身の指紋に使う SHA-256（ブラウザーの crypto.subtle。依存は足さない）。
// 同じ data URL は覚えておき、計算し直さない（制作物を閉じたら clearHashCache で捨てる）
import type { AssetHash } from './types';

// History を使えるか（https・localhost・デスクトップ版では使える。http のほかの場所では使えない）
export function hashAvailable(): boolean {
  return typeof crypto !== 'undefined' && !!crypto.subtle && typeof crypto.subtle.digest === 'function';
}

export async function sha256Hex(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const cache = new Map<string, AssetHash>();

export async function assetHash(dataUrl: string): Promise<AssetHash> {
  const hit = cache.get(dataUrl);
  if (hit) return hit;
  const h = `sha256-${await sha256Hex(dataUrl)}`;
  cache.set(dataUrl, h);
  return h;
}

export function clearHashCache() {
  cache.clear();
}
