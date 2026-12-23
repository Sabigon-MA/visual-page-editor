// Pages・Page Flow の最初の表示位置。全体が読める倍率で入るなら全体を見せ、入らなければ読める倍率でトップページの周りを見せる。
// 表示位置を変えるだけで、カードの配置は変えない（「全体」を押せばいつでも全体を見られる）
export interface ViewBox {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface ViewPos {
  x: number;
  y: number;
  z: number;
}

// 最初の表示。readable は文字が読める最小の倍率、fit は全体が入る表示（画面ごとの合わせ方）
export function startView(b: ViewBox, top: ViewBox | null, W: number, readable: number, fit: ViewPos): ViewPos {
  if (!top || fit.z >= readable) return fit;
  const z = readable;
  // 横：トップページを真ん中に。ただし全体の左端より左の何もない所は見せない
  let x = W / 2 - (top.x + top.w / 2) * z;
  x = Math.min(x, 16 - b.x * z);
  if (b.w * z > W - 32) x = Math.max(x, W - 16 - (b.x + b.w) * z);
  // 縦：トップページが上の方に来るように。全体の上端より上の何もない所は見せない
  const y = Math.min(24 - (top.y - 40) * z, 16 - b.y * z);
  return { x, y, z };
}

// Components の縮小表示の倍率。zw・zh は、部品の幅・高さを枠に入れる倍率。
// 全体を入れると片方がとても細くなる（横長・縦長）ときは、短い辺を枠に合わせて一部分だけを見せる（拡大しすぎない）
export function thumbFit(zw: number, zh: number): { z: number; part: 'left' | 'top' | null } {
  const MAX = 0.75;
  if (zw < zh * 0.45) return { z: Math.min(zh, MAX, zw * 4), part: 'left' };
  if (zh < zw * 0.45) return { z: Math.min(zw, MAX, zh * 4), part: 'top' };
  return { z: Math.min(zw, zh, MAX), part: null };
}
