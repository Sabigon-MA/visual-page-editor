// ドラッグ中の自動スクロールの速さ。画面の端に近づくほど速く、端から離れたら 0。
// 速さは画面の上の距離（px）で決めるため、倍率が変わっても操作の感じは同じ
export const EDGE_ZONE = 64; // 端からこの距離に入ると動き始める（px）
export const MAX_SPEED = 900; // いちばん速いとき（px／秒）。行き過ぎないよう、これより速くしない

// 1 方向の速さ（px／秒）。pos がポインター、lo・hi が画面の端。端の外に出たら最高速
export function edgeSpeed(pos: number, lo: number, hi: number, zone = EDGE_ZONE, max = MAX_SPEED): number {
  const near = (d: number) => {
    if (d >= zone) return 0;
    const t = Math.min(1, (zone - d) / zone); // 0（入ったばかり）〜1（端）
    return max * t * t; // 入ったばかりはゆっくり、端ほど速く
  };
  const a = near(pos - lo);
  const b = near(hi - pos);
  return a > 0 ? a : b > 0 ? -b : 0;
}

// 表示位置の動き（px）。ポインターが上・左の端なら画面の中身を下・右へ動かす（＝上・左を見る）
export function scrollStep(px: number, py: number, r: { left: number; top: number; right: number; bottom: number }, dt: number): { dx: number; dy: number } {
  const s = Math.min(dt, 50) / 1000; // 処理が遅れた 1 回で大きく飛ばない
  return { dx: edgeSpeed(px, r.left, r.right) * s, dy: edgeSpeed(py, r.top, r.bottom) * s };
}
