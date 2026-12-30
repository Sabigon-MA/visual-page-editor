// 上部固定ツールバー（UX-02.3-02）の決めごと。画面に依らない計算だけを置く（テストしやすいように）
// - 何を選んでいるかで、まん中の「選んだものの操作」の種類を決める
// - 揃える・等間隔・重なりは、いつも同じ場所に出して、使えないときは灰色にして理由を出す
// - 入りきらない操作は、後ろの方（pr が大きいもの）から「その他」へ回す。ツールバーの高さは変えない

export type BarKind = 'none' | 'page' | 'element' | 'free' | 'area' | 'multi' | 'multiFree' | 'edit' | 'crop';

export interface SelInfo {
  count: number; // 選んでいる要素の数
  editing: boolean; // 文字を編集中
  cropping: boolean; // 画像の切り抜き中
  body: boolean; // ページ全体（body）を 1 つだけ選んでいる
  area: boolean; // 自由配置のエリアを 1 つだけ選んでいる
  allFree: boolean; // 選んだものが、どれも同じ自由配置のエリアの中の要素
}

export function barKind(s: SelInfo): BarKind {
  if (s.cropping) return 'crop';
  if (s.editing) return 'edit';
  if (!s.count) return 'none';
  if (s.count > 1) return s.allFree ? 'multiFree' : 'multi';
  if (s.body) return 'page';
  if (s.area) return 'area';
  return s.allFree ? 'free' : 'element';
}

export interface ArrangeState {
  align: string | null; // null：使える。文字：使えない理由
  dist: string | null;
  z: string | null;
  detail: string | null;
}

export const REASON = {
  editing: '文字の書き換えを終えると使えます',
  cropping: '切り抜きを終えると使えます',
  none: 'ページの中のものを選ぶと使えます',
  free: '自由に置けるセクションの中のもので使えます',
  three: '3 つ以上選ぶと使えます（Shift + クリックで足す）',
};

// 揃える・等間隔・重なり・詳細：使えるか、使えないならその理由
export function arrangeState(kind: BarKind, count: number): ArrangeState {
  const busy = kind === 'edit' ? REASON.editing : kind === 'crop' ? REASON.cropping : null;
  const none = kind === 'none' ? REASON.none : null;
  const free = kind === 'free' || kind === 'multiFree' ? null : REASON.free;
  const base = busy ?? none ?? free;
  return {
    align: base,
    dist: base ?? (count < 3 ? REASON.three : null),
    z: base,
    detail: busy,
  };
}

// 選ぶものを替えたり、文字の編集・切り抜きを始めたりしても、ここで決めた操作の場所は変えない（いつも出す。使えないときは灰色）
// 複製・コピー・貼り付け・削除が使えないときの理由
export function editState(kind: BarKind, hasClip: boolean): { dup: string | null; copy: string | null; paste: string | null; del: string | null } {
  const busy = kind === 'edit' ? REASON.editing : kind === 'crop' ? REASON.cropping : null;
  const none = kind === 'none' || kind === 'page' ? (kind === 'page' ? 'ページ全体は複製・削除できません' : REASON.none) : null;
  return {
    dup: busy ?? none,
    copy: busy ?? none,
    paste: busy ?? (hasClip ? null : 'まだ何もコピーしていません'),
    del: busy ?? none,
  };
}

export interface FitItem {
  key: string;
  w: number; // 幅（px。前後のすき間を含む）
  pr: number; // 0：いつも出す。大きいほど先に「その他」へ回す
}

// 入りきらない操作を決める。avail は使える幅、moreW は「その他」ボタンの幅
// 同じ pr の中では後ろのものから回す。回したものの key を返す（並びは元の順）
export function fitItems(items: FitItem[], avail: number, moreW: number): string[] {
  const total = (list: FitItem[]) => list.reduce((a, x) => a + x.w, 0);
  if (total(items) <= avail) return [];
  const order = items
    .map((x, i) => ({ ...x, i }))
    .filter((x) => x.pr > 0)
    .sort((a, b) => b.pr - a.pr || b.i - a.i);
  const out = new Set<string>();
  let left = items;
  for (const x of order) {
    if (total(left) + moreW <= avail) break;
    out.add(x.key);
    left = left.filter((y) => y.key !== x.key);
  }
  return items.filter((x) => out.has(x.key)).map((x) => x.key);
}

// 文字サイズの候補（PowerPoint と同じように、よく使う大きさ）
export const FONT_SIZES = [10, 12, 14, 16, 18, 20, 24, 28, 32, 40, 48, 56, 64, 72];

// 入力された文字サイズ（px）。数字だけなら px。範囲外・読めないときは null
export function parseFontSize(v: string): number | null {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(px)?\s*$/i.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 1 && n <= 400 ? Math.round(n * 10) / 10 : null;
}

// 計算済みの色（rgb(…)）→ #rrggbb。読めないときは null
export function hexOf(color: string): string | null {
  const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(color);
  if (m) return `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}`;
  return /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null;
}
