// 素材（data URL）が壊れていないかを調べる。書き出したときに抜け落ちたり 0 バイトになったりするものを見つける。
// 中身を画像として読み直すことはしない（重いため）。data URL の形と、文字の並びだけを調べる。
// 同じ素材の同じ中身は一度だけ調べ、結果を覚えておく（保存のたびに全部を調べ直さない）。

export type AssetProblem = 'format' | 'base64' | 'empty' | 'encoding';

export const PROBLEM_LABEL: Record<AssetProblem, string> = {
  format: '画像のデータの形が正しくありません',
  base64: '画像のデータ（Base64）に使えない文字や欠けがあります',
  empty: '画像のデータが空です（0 バイト）',
  encoding: '画像のデータの文字の書き方（URL エンコード）が正しくありません',
};

const HEAD = /^data:([^,]*),/;
const B64 = /^[A-Za-z0-9+/]*$/;
const SPACE = /[\t\n\f\r ]/;
const SPACES = /[\t\n\f\r ]/g;

// Base64 の部分を、ブラウザと同じ決まり（空白は無視・末尾の = は省略可）で整える。使えないときは null
function normalBase64(body: string): string | null {
  let s = SPACE.test(body) ? body.replace(SPACES, '') : body;
  if (s.length % 4 === 0) s = s.replace(/={1,2}$/, '');
  if (s.length % 4 === 1 || !B64.test(s)) return null;
  return s;
}

// 素材のデータを調べる。問題がなければ null
export function checkDataUrl(d: unknown): AssetProblem | null {
  if (typeof d !== 'string') return 'format';
  const m = HEAD.exec(d);
  if (!m) return 'format';
  const body = d.slice(m[0].length);
  if (/;base64$/i.test(m[1])) {
    const s = normalBase64(body);
    if (s === null) return 'base64';
    return Math.floor((s.length * 3) / 4) === 0 ? 'empty' : null;
  }
  try {
    return decodeURIComponent(body).length === 0 ? 'empty' : null;
  } catch {
    return 'encoding';
  }
}

// 素材のデータをファイルの中身（バイト列）にする。壊れている・空のときは null（0 バイトのファイルは作らない）
export function decodeDataUrl(d: unknown): Uint8Array | null {
  if (checkDataUrl(d) !== null) return null;
  const s = d as string;
  const comma = s.indexOf(',');
  const body = s.slice(comma + 1);
  if (/;base64$/i.test(s.slice(0, comma))) {
    const bin = atob(normalBase64(body)!);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

// 調べた結果を素材ごとに覚えておく（中身が同じ文字列なら調べ直さない）
const memo = new Map<string, { data: unknown; problem: AssetProblem | null }>();

// 壊れている素材と、その理由
export function brokenAssets(assets: Record<string, unknown>): Record<string, AssetProblem> {
  const out: Record<string, AssetProblem> = {};
  for (const [a, d] of Object.entries(assets)) {
    let m = memo.get(a);
    if (!m || m.data !== d) {
      m = { data: d, problem: checkDataUrl(d) };
      memo.set(a, m);
    }
    if (m.problem) out[a] = m.problem;
  }
  // 覚えている数が増えすぎたら、今ない素材の分を忘れる
  if (memo.size > Object.keys(assets).length * 2 + 50) for (const a of memo.keys()) if (!(a in assets)) memo.delete(a);
  return out;
}
