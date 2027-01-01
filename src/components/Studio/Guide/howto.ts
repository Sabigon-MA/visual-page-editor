// 「使い方」（UX-05）：やりたいことから探す。画面の名前は words.ts に合わせる
import { PRESS, TERM } from '../words';

export interface HowTo {
  q: string;
  steps: string[];
  note?: string;
}
export const HOWTO: { cat: string; items: HowTo[] }[] = [
  {
    cat: '置く・動かす',
    items: [
      { q: '文字・画像・ボタンを置きたい', steps: [`左の「${TERM.add}」で、置きたいものを押す`, 'ページの置きたい場所をクリック'], note: '画像は、パソコンからページへ直接ドラッグしても置けます。' },
      { q: '場所を動かしたい', steps: ['動かすものを押したまま引っぱって、離す'], note: '矢印キーで1pxずつ、Shift を押しながらだと10pxずつ動きます。' },
      { q: '大きさを変えたい', steps: ['変えたいものをクリック', 'まわりの四角い印を引っぱる'], note: '文字の高さは、文字の量に合わせて決まります。文字そのものを大きくするときは、右の「文字」の「大きさ」で変えます。' },
      { q: '同じものをもう1つ作りたい・消したい', steps: ['右クリック', '「複製」か「削除」を押す'], note: 'キーでもできます。複製は Ctrl + D、削除は Delete。' },
      { q: '間違えたので戻したい', steps: ['左上の「元に戻す」を押す（Ctrl + Z）'] },
    ],
  },
  {
    cat: '文字と見た目',
    items: [
      { q: '文字を書き換えたい', steps: ['文字をダブルクリック', '書き換える', '見出しとボタンは Enter、文章は Esc で終わる'], note: '文章の中では、Enter で段落を分け、Shift + Enter で改行します。' },
      { q: '色や形を変えたい', steps: ['変えたいものをクリック', '右の「見た目を選ぶ」から見本を押す'], note: '細かく決めるときは、その下の「文字」「背景」「飾り」を開きます。' },
      { q: 'サイト全体の色を変えたい', steps: [`左の「${TERM.theme}」を開く`, '変えたい色を選ぶ'], note: 'その色を使っている所が、まとめて変わります。' },
      { q: '写真を差し替えたい', steps: ['画像を右クリック', '「別の画像に替える…」を押す'] },
    ],
  },
  {
    cat: 'ボタンとページ',
    items: [
      { q: 'ボタンを押したときの動きを決めたい', steps: ['ボタンをクリック', `右の「${PRESS.title}」で選ぶ`], note: '動きが決まっていないボタンには、ページの上に「？」が付きます。' },
      { q: 'ページを増やしたい', steps: [`左の「${TERM.pages}」を開く`, '「＋ 新しいページ」を押す'] },
      { q: 'ボタンが本当に動くか確かめたい', steps: [`上の「${TERM.test}」を押す（F5）`, 'ページのボタンを押してみる', '「編集に戻る」で戻る'] },
      { q: 'スマホでどう見えるか確かめたい', steps: ['ページの上の「スマホ」を押す'], note: 'スマホの並びは自動で決まります。スマホのときに変えた見た目は、スマホの幅だけに効きます。' },
    ],
  },
  {
    cat: '保存と公開',
    items: [
      { q: '保存はどうするの？', steps: ['何もしなくて大丈夫です。変えるたびに、このブラウザの中へ自動で保存します'], note: 'ほかのパソコンや、ほかのブラウザには出ません。ブラウザのデータを消すと、制作物も消えます。' },
      { q: '大切な制作物を手元に残したい', steps: ['左上の制作物の名前を押す', `「${TERM.backupZip}を保存…」を押す`], note: `ホームの「${TERM.backup}から開く」で読み込むと、続きを編集できます。` },
      { q: 'インターネットに公開したい', steps: [`右上の「${TERM.exportSite}」を押す`, 'ダウンロードしたZIPを開いて、中身を取り出す', '取り出したファイルを、公開サービス（GitHub Pages・Netlify など）に置く'], note: `このZIPは公開用です。続きの編集には「${TERM.backupZip}」を使います。` },
    ],
  },
];

// ことばで探す（全角・半角、大文字・小文字の違いは気にしない）
export function findHowTo(word: string): typeof HOWTO {
  const norm = (t: string) => t.normalize('NFKC').toLowerCase();
  const ws = norm(word).split(/\s+/).filter(Boolean);
  if (!ws.length) return HOWTO;
  return HOWTO.map((c) => ({ ...c, items: c.items.filter((x) => { const t = norm([x.q, ...x.steps, x.note ?? '', c.cat].join(' ')); return ws.every((w) => t.includes(w)); }) })).filter((c) => c.items.length);
}
