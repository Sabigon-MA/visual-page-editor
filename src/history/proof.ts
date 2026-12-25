// 記録の「しるし」（段階 6-6.1）。確かめたとき（トランザクションの外で指紋や hash を計算したとき）と、
// 書き込むトランザクションの中とで、同じ記録かを比べるために使う。
// トランザクションの中では、待つ処理（crypto の hash）を使えないので、同期で計算できる形にする。
// 素材の表・指紋・情報はそのまま文字にして比べ、ファイルのバイト列と素材の中身は 2 種類の 32 ビットの値で比べる
import { stableStringify } from './snapshot';

function mixBytes(u: Uint8Array): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < u.length; i++) {
    a = Math.imul(a ^ u[i], 0x01000193);
    b = (Math.imul(b, 33) + u[i]) | 0;
  }
  return `${u.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

function mixText(s: string): string {
  let a = 0x811c9dc5;
  let b = 5381;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = (Math.imul(b, 33) + c) | 0;
  }
  return `${s.length}:${(a >>> 0).toString(36)}:${(b >>> 0).toString(36)}`;
}

// 地点の本体・案の作業（works）の記録
export function recordSig(raw: unknown): string {
  if (!raw || typeof raw !== 'object') return 'none';
  const r = raw as Record<string, unknown>;
  const { files, ...rest } = r;
  return `${stableStringify(rest)}|${files instanceof Uint8Array ? mixBytes(files) : stableStringify(files ?? null)}`;
}

// texts を渡したときは、素材の中身（data URL）をそのまま texts に入れ、しるしには長さだけを書く。
// 比べるときは sameTexts で中身の文字そのものを比べる（32 ビットの値より確かで、50MB の素材でも 1 文字ずつ計算しなくてよい。段階 6-7・DH-14）
const text = (s: string, texts?: string[]) => (texts ? (texts.push(s), `t${s.length}`) : mixText(s));

// 素材のデータ（blobs）の記録
export function blobSig(raw: unknown, texts?: string[]): string {
  if (!raw || typeof raw !== 'object') return 'none';
  const b = raw as { hash?: unknown; data?: unknown; bytes?: unknown };
  return `${String(b.hash)}|${typeof b.data === 'string' ? text(b.data, texts) : 'nodata'}|${String(b.bytes)}`;
}

// 制作物（projects）の素材の中身
export function assetsSig(assets: unknown, texts?: string[]): string {
  if (!assets || typeof assets !== 'object') return 'none';
  const a = assets as Record<string, unknown>;
  return Object.keys(a)
    .sort()
    .map((k) => `${JSON.stringify(k)}=${typeof a[k] === 'string' ? text(a[k] as string, texts) : 'x'}`)
    .join(',');
}

// texts どうしが、同じ順で同じ文字か（しるしが同じなら、入れた順も同じ）
export function sameTexts(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}
