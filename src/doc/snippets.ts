// 「要素追加」で足せる部品。普通の HTML（と、必要なら CSS）で書く。
// クラス名は、同じページにすでにあれば番号を付けずにそのまま使う（共通のスタイルを使い回す）。

export interface Snippet {
  id: string;
  name: string;
  group: 'text' | 'layout' | 'media' | 'form' | 'section';
  hint: string;
  html: string;
  css?: string; // スタイルシートにまだなければ足す（クラスのルールがあれば足さない）
  pick?: 'image'; // 足すときに画像ファイルを選ぶ（html は使わない）
}

export const SNIPPETS: Snippet[] = [
  { id: 'h2', name: '見出し', group: 'text', hint: 'h2', html: '<h2>見出し</h2>' },
  { id: 'h3', name: '小見出し', group: 'text', hint: 'h3', html: '<h3>小見出し</h3>' },
  { id: 'p', name: '文章', group: 'text', hint: 'p', html: '<p>ここに文章を入力します。</p>' },
  { id: 'a', name: 'リンク', group: 'text', hint: 'a', html: '<a href="#">リンク</a>' },
  {
    id: 'button', name: 'ボタン', group: 'text', hint: 'a.button', html: '<a class="button" href="#">ボタン</a>',
    css: '.button {\n  display: inline-block;\n  padding: 12px 24px;\n  border-radius: 999px;\n  background: #3b4cca;\n  color: #fff;\n  text-decoration: none;\n}',
  },
  { id: 'ul', name: 'リスト', group: 'text', hint: 'ul', html: '<ul>\n  <li>項目1</li>\n  <li>項目2</li>\n  <li>項目3</li>\n</ul>' },
  { id: 'hr', name: '区切り線', group: 'text', hint: 'hr', html: '<hr>' },
  { id: 'img', name: '画像', group: 'media', hint: 'img', html: '', pick: 'image' },
  { id: 'div', name: 'ボックス', group: 'layout', hint: 'div', html: '<div class="box">\n  <p>ボックスの中身</p>\n</div>', css: '.box {\n  padding: 24px;\n  border-radius: 12px;\n  background: #f3f4f8;\n}' },
  {
    id: 'row', name: '横に並べる', group: 'layout', hint: 'Flex', html: '<div class="row">\n  <div class="box">1つ目</div>\n  <div class="box">2つ目</div>\n</div>',
    css: '.row {\n  display: flex;\n  gap: 16px;\n  align-items: flex-start;\n}\n\n.box {\n  padding: 24px;\n  border-radius: 12px;\n  background: #f3f4f8;\n}',
  },
  {
    id: 'grid', name: 'グリッド（3列）', group: 'layout', hint: 'Grid', html: '<div class="grid">\n  <div class="box">1</div>\n  <div class="box">2</div>\n  <div class="box">3</div>\n</div>',
    css: '.grid {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 16px;\n}\n\n.box {\n  padding: 24px;\n  border-radius: 12px;\n  background: #f3f4f8;\n}\n\n@media (max-width: 767px) {\n  .grid {\n    grid-template-columns: 1fr;\n  }\n}',
  },
  // 自由配置のエリア（UX-02）。足すときは、エリアのクラスと CSS を作る（html は使わない）
  { id: 'free-section', name: 'セクション（自由に置く）', group: 'section', hint: '好きな場所に置ける', html: '' },
  {
    id: 'section', name: 'セクション（自動で並ぶ）', group: 'section', hint: 'section', html: '<section class="section">\n  <h2>セクションの見出し</h2>\n  <p>セクションの説明文です。</p>\n</section>',
    css: '.section {\n  max-width: 1080px;\n  margin: 0 auto;\n  padding: 64px 24px;\n}',
  },
  {
    id: 'cards', name: 'カード3枚', group: 'section', hint: 'section', html: '<section class="section">\n  <h2>特長</h2>\n  <div class="grid">\n    <article class="card">\n      <h3>特長1</h3>\n      <p>説明文が入ります。</p>\n    </article>\n    <article class="card">\n      <h3>特長2</h3>\n      <p>説明文が入ります。</p>\n    </article>\n    <article class="card">\n      <h3>特長3</h3>\n      <p>説明文が入ります。</p>\n    </article>\n  </div>\n</section>',
    css: '.section {\n  max-width: 1080px;\n  margin: 0 auto;\n  padding: 64px 24px;\n}\n\n.grid {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 16px;\n}\n\n.card {\n  padding: 24px;\n  border-radius: 12px;\n  background: #f3f4f8;\n}\n\n@media (max-width: 767px) {\n  .grid {\n    grid-template-columns: 1fr;\n  }\n}',
  },
  { id: 'input', name: '入力欄', group: 'form', hint: 'input', html: '<label>お名前\n  <input type="text" name="name">\n</label>' },
  { id: 'textarea', name: '入力欄（複数行）', group: 'form', hint: 'textarea', html: '<label>お問い合わせ内容\n  <textarea name="message" rows="4"></textarea>\n</label>' },
];

export const SNIPPET_GROUPS: { id: Snippet['group']; name: string }[] = [
  { id: 'text', name: '文字' },
  { id: 'media', name: '画像' },
  { id: 'layout', name: 'レイアウト' },
  { id: 'section', name: 'セクション' },
  { id: 'form', name: 'フォーム' },
];

// 追加する CSS のうち、まだスタイルシートにないルールだけを返す
export function missingCss(sheetCss: string, css: string): string {
  const blocks = css.split(/\n\n(?=[.@#a-z])/i);
  return blocks
    .filter((b) => {
      const head = b.slice(0, b.indexOf('{')).trim();
      const esc = head.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return !new RegExp(`(^|[}\\s])${esc}\\s*\\{`).test(sheetCss);
    })
    .join('\n\n');
}
