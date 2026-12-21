// CSS のプロパティの分類と日本語名（Style Trace の表示・検索に使う。ST-03 / ST-14）

export type PropCategory = 'layout' | 'size' | 'position' | 'spacing' | 'text' | 'appearance' | 'border' | 'effect' | 'animation' | 'other';

export const CATEGORY_LABEL: Record<PropCategory, string> = {
  layout: 'レイアウト',
  size: 'サイズ',
  position: '位置',
  spacing: '余白',
  text: 'テキスト・フォント',
  appearance: '色・背景',
  border: '境界線・角丸',
  effect: 'エフェクト',
  animation: 'アニメーション',
  other: 'その他',
};

export const CATEGORY_ORDER: PropCategory[] = ['text', 'appearance', 'spacing', 'size', 'layout', 'position', 'border', 'effect', 'animation', 'other'];

interface PropInfo {
  label: string;
  cat: PropCategory;
}

const P = (cat: PropCategory, entries: Record<string, string>) => Object.fromEntries(Object.entries(entries).map(([k, label]) => [k, { label, cat }]));

export const PROPS: Record<string, PropInfo> = {
  ...P('layout', {
    display: '表示のしかた', 'flex-direction': '並べる向き', 'flex-wrap': '折り返し', 'justify-content': '並びの寄せ方（主軸）', 'align-items': '並びの揃え方（交差軸）',
    'align-content': '行の揃え方', 'align-self': '自分の揃え方', gap: '間隔', 'row-gap': '行の間隔', 'column-gap': '列の間隔', flex: '伸び縮み', 'flex-grow': '伸びる割合',
    'flex-shrink': '縮む割合', 'flex-basis': '基準の大きさ', order: '並び順', 'grid-template-columns': '列の分け方', 'grid-template-rows': '行の分け方', 'grid-column': '列の位置',
    'grid-row': '行の位置', 'place-items': '中身の配置', float: '回り込み', overflow: 'はみ出し', 'overflow-x': '横のはみ出し', 'overflow-y': '縦のはみ出し',
  }),
  ...P('size', {
    width: '幅', height: '高さ', 'min-width': '最小の幅', 'max-width': '最大の幅', 'min-height': '最小の高さ', 'max-height': '最大の高さ', 'aspect-ratio': '縦横比', 'box-sizing': '大きさの数え方',
  }),
  ...P('position', { position: '配置の基準', top: '上から', right: '右から', bottom: '下から', left: '左から', inset: '上下左右から', 'z-index': '重なり順' }),
  ...P('spacing', {
    margin: '外側の余白', 'margin-top': '外側の余白（上）', 'margin-right': '外側の余白（右）', 'margin-bottom': '外側の余白（下）', 'margin-left': '外側の余白（左）', 'margin-inline': '外側の余白（左右）', 'margin-block': '外側の余白（上下）',
    padding: '内側の余白', 'padding-top': '内側の余白（上）', 'padding-right': '内側の余白（右）', 'padding-bottom': '内側の余白（下）', 'padding-left': '内側の余白（左）', 'padding-inline': '内側の余白（左右）', 'padding-block': '内側の余白（上下）',
  }),
  ...P('text', {
    color: '文字色', 'font-family': 'フォント', 'font-size': '文字サイズ', 'font-weight': '太さ', 'font-style': '斜体', 'line-height': '行間', 'letter-spacing': '字間', 'text-align': '文字揃え',
    'text-decoration': '下線など', 'text-transform': '大文字・小文字', 'white-space': '改行のしかた', 'word-break': '単語の折り返し', 'text-shadow': '文字の影', font: 'フォント（まとめて）', 'text-indent': '字下げ',
  }),
  ...P('appearance', {
    background: '背景（まとめて）', 'background-color': '背景色', 'background-image': '背景画像', 'background-size': '背景画像の大きさ', 'background-position': '背景画像の位置', 'background-repeat': '背景画像の繰り返し',
    opacity: '不透明度', visibility: '見える・見えない', cursor: 'マウスの形', 'object-fit': '画像の収め方', 'object-position': '画像の見せる位置', 'list-style': 'リストの印',
  }),
  ...P('border', {
    border: '枠線', 'border-top': '枠線（上）', 'border-right': '枠線（右）', 'border-bottom': '枠線（下）', 'border-left': '枠線（左）', 'border-color': '枠線の色', 'border-width': '枠線の太さ', 'border-style': '枠線の種類',
    'border-radius': '角丸', outline: '外枠', 'outline-offset': '外枠の間隔',
  }),
  ...P('effect', { 'box-shadow': '影', filter: 'フィルター', 'backdrop-filter': '背景のぼかし', transform: '変形', 'mix-blend-mode': '重ね方' }),
  ...P('animation', { transition: '変化のしかた', animation: 'アニメーション', 'transition-duration': '変化の時間', 'animation-name': 'アニメーションの名前' }),
};

export function propInfo(prop: string): PropInfo {
  if (PROPS[prop]) return PROPS[prop];
  if (prop.startsWith('--')) return { label: '変数', cat: 'other' };
  const prefix = Object.keys(PROPS).find((k) => prop.startsWith(`${k}-`));
  return prefix ? { label: PROPS[prefix].label, cat: PROPS[prefix].cat } : { label: prop, cat: 'other' };
}

// 日本語名・CSS 名のどちらでも探せる
export function matchesQuery(prop: string, q: string): boolean {
  const s = q.trim().toLowerCase();
  if (!s) return true;
  return prop.includes(s) || propInfo(prop).label.includes(q.trim()) || CATEGORY_LABEL[propInfo(prop).cat].includes(q.trim());
}

// 追加するときの候補（よく使うもの）
export const COMMON_PROPS = [
  'color', 'font-size', 'font-weight', 'font-family', 'line-height', 'letter-spacing', 'text-align', 'background-color', 'background-image', 'margin', 'padding', 'width', 'height', 'max-width',
  'display', 'flex-direction', 'justify-content', 'align-items', 'gap', 'grid-template-columns', 'border', 'border-radius', 'box-shadow', 'opacity', 'position', 'top', 'left', 'z-index', 'transform', 'transition', 'object-fit', 'object-position',
];

// 数値と単位に分ける（'56px' → [56, 'px']）。数値でなければ null
export function splitNumber(v: string): [number, string] | null {
  const m = /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(v.trim());
  return m ? [parseFloat(m[1]), m[2]] : null;
}

export const UNITS = ['px', 'rem', 'em', '%', 'vw', 'vh'];

export const isColorProp = (p: string) => /(^|-)color$/.test(p) || p === 'background' || p.startsWith('--');
