// 画面の言葉を 1 か所にまとめる（UX-03）。同じ意味のものは、どの画面でも同じ言葉にする
// label：画面に出す名前／tip：説明カードの文（「名前：説明（ショートカット）」の形。Guide/TipLayer が読み分ける）
import { shapeById, shapeOf } from '../../doc/shapes';
import { FREE_CLASS } from '../../doc/free';
import { classList, type HNode } from '../../doc/html';

export interface Word {
  label: string;
  tip: string;
}

// よく使う言葉（文の中でも使う）
export const TERM = {
  add: '部品を足す',
  pages: 'ページ',
  layers: '中身の一覧',
  files: 'ファイル',
  theme: 'サイトの色',
  tray: '画像置き場',
  code: 'コード',
  free: '自由に置く',
  freeSection: '自由に置けるセクション',
  autoSection: '自動で並ぶセクション',
  editor: 'ページを作る',
  map: 'サイト全体',
  history: '別案と履歴',
  record: '今の状態を記録',
  test: '動きを試す',
  exportSite: 'サイトを書き出す',
  siteZip: '完成サイトのZIP',
  backupZip: '続きを編集するためのZIP',
  backup: 'バックアップ',
  alt: '画像の説明',
  cssDetail: 'CSSの設定をすべて見る（コードを書く人向け）',
} as const;

// 上の帯
export const TOP: Record<'editor' | 'map' | 'history' | 'record' | 'guide' | 'test' | 'export' | 'undo' | 'redo' | 'home', Word> = {
  editor: { label: TERM.editor, tip: `${TERM.editor}：文字や画像を置いて、ページの見た目を整えます` },
  map: { label: TERM.map, tip: `${TERM.map}：ページの一覧・ページどうしのつながり・共通の部品・ファイルを見渡します` },
  history: { label: TERM.history, tip: `${TERM.history}：記録した状態を見たり戻したり、別のデザイン案を作って比べたりします` },
  record: { label: TERM.record, tip: `${TERM.record}：名前を付けて、今の状態を残します。あとでこの状態と比べたり、戻したりできます（自動保存とは別です）` },
  guide: { label: '？ 使い方', tip: '使い方：やりたいことから、操作のしかたを探せます。チュートリアルと「画面の見方」もここから開きます' },
  test: { label: TERM.test, tip: `${TERM.test}：完成したサイトと同じ状態で、リンクやボタンを押して確かめます（F5）` },
  export: { label: TERM.exportSite, tip: `${TERM.exportSite}：${TERM.siteZip}をパソコンにダウンロードします。インターネットへの公開は、このZIPを公開サービスに置いて行います` },
  undo: { label: '元に戻す', tip: '元に戻す：1つ前の状態に戻します（Ctrl + Z）' },
  redo: { label: 'やり直す', tip: 'やり直す：戻しすぎたときに、1つ先へ進めます（Ctrl + Y）' },
  home: { label: 'ホーム', tip: 'ホーム：制作物の一覧へ戻ります。設定もホームにあります' },
};

// 制作物の名前のメニュー
export const PROJECT_MENU = {
  home: 'ホームへ戻る',
  rename: '名前を変える',
  siteZip: { label: `${TERM.siteZip}をダウンロード`, tip: `${TERM.siteZip}：公開に使う HTML・CSS・画像を 1 つにまとめます。続きの編集には使えません` },
  backupZip: { label: `${TERM.backupZip}を保存…`, tip: `${TERM.backupZip}（${TERM.backup}）：ホームの「${TERM.backup}から開く」で読み込むと、続きを編集できます` },
};

// 左の帯
export const RAIL_WORD: Record<'add' | 'pages' | 'layers' | 'files' | 'theme' | 'tray' | 'code', Word> = {
  add: { label: TERM.add, tip: `${TERM.add}：文字・画像・セクションなどを選んで、ページに足します` },
  pages: { label: TERM.pages, tip: `${TERM.pages}：ページを切り替えたり、増やしたり、名前を変えたりします` },
  layers: { label: TERM.layers, tip: `${TERM.layers}：ページに置いたものを、上から順に見られます。小さくて選びにくいものも、ここから選べます` },
  files: { label: TERM.files, tip: `${TERM.files}：サイトを作っている HTML・CSS などのファイルです。押すと、そのファイルのコードを開きます（コードを書く人向け）` },
  theme: { label: TERM.theme, tip: `${TERM.theme}：ここの色を変えると、同じ色を使っている所がまとめて変わります` },
  tray: { label: TERM.tray, tip: `${TERM.tray}：このサイトで使う画像の一覧です。ここからページへドラッグして置けます` },
  code: { label: TERM.code, tip: `${TERM.code}：ページのもとになっている HTML と CSS を見て、直接書き換えられます（Ctrl + E）` },
};

// 左のパネルの、見出しの下のひとこと
export const PANEL_LEAD: Record<'pages' | 'layers' | 'files' | 'theme', string> = {
  pages: '押すと、そのページに切り替わります。',
  layers: 'ページに置いたものが、上から順に並んでいます。押すと選べます。',
  files: 'サイトを作っているファイルです。押すと、コードで開きます。',
  theme: '四角を押すと、色を変えられます。同じ色を使っている所が、まとめて変わります。',
};

// 部品：名前とひとことの説明（HTML の名前は出さない）
export const PART: Record<string, { name: string; desc: string }> = {
  h2: { name: '見出し', desc: '大きな題名' },
  h3: { name: '小見出し', desc: '小さな題名' },
  p: { name: '文章', desc: 'ふつうの文章' },
  a: { name: 'リンク', desc: '押すと移動する文字' },
  button: { name: 'ボタン', desc: '押すと開く' },
  md: { name: 'マークダウン', desc: '記号でまとめて書く' },
  ul: { name: '箇条書き', desc: '「・」の付く一覧' },
  hr: { name: '区切り線', desc: '話題を分ける線' },
  img: { name: '画像', desc: '写真やイラスト' },
  shape: { name: '四角形', desc: '色の付いた面' },
  div: { name: 'ボックス', desc: '中身をまとめる' },
  row: { name: '横に2つ', desc: '2つを横に並べる' },
  grid: { name: '横に3つ', desc: '3つを横に並べる' },
  'free-section': { name: TERM.free, desc: '好きな所に置ける' },
  section: { name: '自動で並ぶ', desc: '上から順に並ぶ' },
  cards: { name: 'カード3枚', desc: '見出しとカード' },
  input: { name: '入力欄', desc: '名前などの入力' },
  textarea: { name: '長い入力欄', desc: '問い合わせ文など' },
};
export const PART_GROUP: Record<string, { name: string; desc: string }> = {
  text: { name: '文字', desc: '' },
  media: { name: '画像', desc: '' },
  layout: { name: '並べる・まとめる', desc: '' },
  section: { name: 'セクション', desc: 'ページを上下に分ける、大きなまとまり' },
  form: { name: '入力フォーム', desc: '' },
};
export const partOf = (id: string, fallback: { name: string; hint: string }) => PART[id] ?? { name: fallback.name, desc: fallback.hint };

// 置くもの（押してから、ページの置きたい場所をクリックする）
export const PLACE_NAME: Record<string, string> = { text: '文章', heading: '見出し', image: '画像', button: 'ボタン', shape: '図形' };
export const placeName = (tool: string, shape: string) => (tool === 'shape' ? shapeById(shape).name : PLACE_NAME[tool]);

// 「押したら、どうする？」（UX-04）
export const PRESS = {
  title: '押したら、どうする？',
  menu: '押したときの動きを決める',
  kinds: {
    page: { name: 'ページを開く', desc: 'このサイトの、ほかのページへ', tip: 'このサイトのページを、絵で見て選びます。まだないページは、ここで作れます' },
    place: { name: 'このページの中で移動', desc: '下のセクションや、いちばん上へ', tip: '同じページの、選んだ場所まで動きます' },
    web: { name: 'ほかのサイトを開く', desc: 'SNS・地図・予約サイトなど', tip: 'アドレスを入れると、そのサイトを新しいタブで開きます' },
    mail: { name: 'メールを書く', desc: '宛先を入れたメールの画面が開く', tip: '押した人のメールアプリが、宛先の入った状態で開きます' },
    tel: { name: '電話をかける', desc: 'スマホで押すと、電話がかけられる', tip: 'スマホで押すと、その番号に電話をかける画面が開きます' },
  },
} as const;

// 案内の文
export const GUIDE = {
  pickHint: '置きたい場所をクリックしてください',
  pickCancel: 'やめる（Esc）',
  noFree: `このページには、${TERM.freeSection}がありません。左の「${TERM.add}」の「${TERM.free}」でセクションを足すと、好きな場所に置けます`,
  noFreeShort: `${TERM.freeSection}がないので、選んでいるものの後ろに足しました`,
  phoneFree: 'スマホの幅では、自由に置いたものは自動で縦に並びます。好きな場所に置くときは、上の「見る画面」を PC にしてください',
  emptyTitle: '変えたいものをクリック',
  emptyBody: '文字・画像・ボタンを選ぶと、できることがここに出ます。右クリックでも選べます。',
  notShown: '選んだものは、いまの画面には表示されていません。上の「見る画面」を替えると表示されることがあります。',
  freeOnly: `位置を揃えられるのは、「${TERM.free}」セクションの中のものどうしです。`,
  autoPos: `このものは「自動で並ぶ」場所にあるため、位置は上から順に決まります。好きな位置に置くときは、「${TERM.free}」セクションに移してください。`,
  phoneOnly: 'スマホだけに効く：ここで変えた見た目は、スマホの幅にだけ使われます。PC の見た目は変わりません',
  tabletOnly: 'タブレットだけに効く：ここで変えた見た目は、タブレットとスマホの幅に使われます。PC の見た目は変わりません',
};

// 要素の名前：タグやクラスではなく、見た目で分かる名前にする
const NAME: Record<string, string> = {
  body: 'ページ全体', main: '本文', header: 'ヘッダー', footer: 'フッター', nav: 'メニュー', section: 'セクション', article: 'カード', aside: '補足', div: 'ボックス', span: '文字の一部',
  h1: '大見出し', h2: '見出し', h3: '小見出し', h4: '小見出し', h5: '小見出し', h6: '小見出し', p: '文章', a: 'リンク', button: 'ボタン', img: '画像', ul: '箇条書き', ol: '番号付きの一覧', li: '一覧の項目',
  form: 'フォーム', input: '入力欄', textarea: '長い入力欄', select: '選ぶ欄', label: '項目名', hr: '区切り線', figure: '図', strong: '強調', em: '強調', small: '小さい文字', br: '改行',
};
export function friendly(n: HNode | null | undefined): string {
  if (!n) return '';
  const cls = classList(n);
  if (cls.includes(FREE_CLASS)) return `セクション（${TERM.free}）`;
  if (n.tag === 'a' && cls.some((c) => /btn|button/i.test(c) || c.startsWith('pe-'))) return 'ボタン';
  const shape = shapeOf(n);
  if (shape) return shape.name;
  if (n.attrs['data-md'] !== undefined) return '文章のまとまり';
  return NAME[n.tag] ?? n.tag;
}
// 中の文字の先頭（名前の下に添える）
export function excerpt(n: HNode | null | undefined, len = 16): string {
  if (!n) return '';
  const t = n.tag === 'img' ? n.attrs.alt ?? '' : n.children.length ? '' : n.text.trim();
  return t.length > len ? `${t.slice(0, len)}…` : t;
}

// CSS の値を言葉にする
const VALUE: Record<string, Record<string, string>> = {
  'text-align': { left: '左', start: '左', center: '中央', right: '右', end: '右', justify: '両端' },
  'font-weight': { '100': 'とても細い（100）', '200': 'かなり細い（200）', '300': '細い（300）', '400': 'ふつう（400）', '500': '少し太い（500）', '600': 'やや太い（600）', '700': '太い（700）', '800': 'かなり太い（800）', '900': 'いちばん太い（900）' },
  display: { block: '縦に積む', flex: '横に並べる', grid: '格子に並べる', 'inline-block': '文字のように並べる（幅あり）', inline: '文字の中に入れる', none: '見せない' },
  'flex-direction': { row: '左から右へ', column: '上から下へ', 'row-reverse': '右から左へ', 'column-reverse': '下から上へ' },
  'justify-content': { 'flex-start': '始めに寄せる', center: '中央に寄せる', 'flex-end': '終わりに寄せる', 'space-between': '両端まで広げる', 'space-around': '均等に広げる' },
  'align-items': { stretch: '高さを揃える', 'flex-start': '上に揃える', center: '中央に揃える', 'flex-end': '下に揃える', baseline: '文字の下に揃える' },
  'flex-wrap': { nowrap: '折り返さない', wrap: '折り返す' },
  position: { static: 'ふつう', relative: '少しずらす', absolute: '自由な位置', fixed: '画面に固定', sticky: 'スクロールで止まる' },
  'object-fit': { fill: '引き伸ばす', contain: '全体を見せる', cover: '枠いっぱい', none: '元の大きさ', 'scale-down': 'はみ出すときだけ縮める' },
  'font-style': { normal: 'ふつう', italic: '斜め' },
  'text-decoration': { none: 'なし', underline: '下線', 'line-through': '取り消し線' },
  'letter-spacing': { normal: 'ふつう' },
};
const COLOR_NAME: Record<string, string> = { '--ink': '文字', '--text': '文字', '--paper': '背景', '--bg': '背景', '--accent': '目立たせる色', '--main': 'メイン', '--sub': 'サブ', '--line': '線', '--card': 'カード' };
export const colorName = (v: string) => COLOR_NAME[v] ?? v.replace(/^--/, '');
export function sayValue(prop: string, v: string): string {
  if (VALUE[prop]?.[v]) return VALUE[prop][v];
  if (/^rgba\(\d+, \d+, \d+, 0\)$/.test(v) || v === 'transparent') return 'なし（透明）';
  const m = /^var\((--[\w-]+)\)$/.exec(v);
  if (m) return `${TERM.theme}：${colorName(m[1])}`;
  if (v === 'none') return 'なし';
  if (v === 'auto') return '自動';
  return v;
}

// いつの見た目（ボタン・リンク・入力欄）
export const STATE_WORD: Record<string, string> = { default: 'ふだん', hover: 'マウスを乗せたとき', focus: 'キーで選んだとき', active: '押している間', disabled: '使えないとき' };
export const CAT_DESC: Record<string, string> = {
  text: '文字の形・大きさ・並び', appearance: '文字の色と、後ろの色', spacing: '幅・高さと、まわりのすき間', layout: '中身の並べ方', position: '置く位置', border: 'まわりの線と、角の丸み', effect: '影やぼかし', animation: '動き',
};

// 保存の状態（上の帯）
export const SAVE_WORD = {
  saved: { label: '✓ 自動保存済み', tip: '自動保存：変えるたびに、このブラウザに自動で保存しています。急いで保存したいときは Ctrl + S' },
  pending: { label: '保存を待っています…', tip: '自動保存：少しすると自動で保存します。すぐに保存するときは Ctrl + S' },
  saving: { label: '保存中…', tip: '自動保存：いま保存しています。閉じずにお待ちください' },
};
