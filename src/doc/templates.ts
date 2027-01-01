// テンプレート（UX-05）：どれも「自由に置けるセクション」で作ってあり、白紙から作ったものと同じように動かせる。
// 店の名前・住所などは架空のもの。申し込み・問い合わせのボタンは、わざと行き先を決めていない（使う人に「？」で知らせる）
import { FREE_CLASS, newPeClass } from './free';
import { areaInnerHtml, generateGrid, gridCssText, LAYOUT_FALLBACK, LAYOUT_FILE, LAYOUT_HEAD, type GEl, type GKind, type GRule } from './freeGrid';
import { newId, pageHtml } from './samples';
import { ART } from './templateArt';
import type { DocProject } from './types';

type Art = keyof typeof ART;
interface El {
  k: 'h1' | 'h2' | 'h3' | 'p' | 'btn' | 'img' | 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
  t?: string; // 文字（\n は改行）
  c?: string; // クラス
  href?: string;
  img?: Art;
  alt?: string;
  g?: string; // 縦にひとまとまりの列（スマホで、絵・名前・説明が離れないように）。中のすき間は 6px まで
}
interface Sec {
  h: number;
  c?: string; // セクションのクラス（背景の色）
  id?: string;
  els: El[];
}
interface Site {
  name: string;
  theme: { ink: string; paper: string; accent: string; soft: string; on?: string };
  font?: string;
  radius?: number;
  css?: string;
  pages: { file: string; title: string; secs: Sec[] }[];
}

const KIND: Record<El['k'], GKind> = { h1: 'heading', h2: 'heading', h3: 'heading', p: 'text', btn: 'button', img: 'image', rect: 'rect' };
const SANS = '"Noto Sans JP", system-ui, sans-serif';
const SERIF = '"Noto Serif JP", "Yu Mincho", "Hiragino Mincho ProN", serif';

const baseCss = (s: Site) => `:root {
  --ink: ${s.theme.ink};
  --paper: ${s.theme.paper};
  --accent: ${s.theme.accent};
  --soft: ${s.theme.soft};
}

body {
  margin: 0;
  font-family: ${s.font ?? SANS};
  color: var(--ink);
  background: var(--paper);
  line-height: 1.8;
}

h1 {
  font-size: 48px;
  line-height: 1.35;
}

h2 {
  font-size: 30px;
  line-height: 1.4;
}

h3 {
  font-size: 19px;
  line-height: 1.5;
}

p {
  font-size: 16px;
}

img {
  border-radius: ${s.radius ?? 12}px;
}

.logo {
  font-size: 18px;
  font-weight: 700;
}

.lead {
  font-size: 18px;
}

.cap {
  padding-top: 14px;
}

.small {
  font-size: 14px;
}

.btn {
  box-sizing: border-box;
  display: inline-block;
  padding: 12px 24px;
  border-radius: 999px;
  background: var(--accent);
  color: ${s.theme.on ?? '#ffffff'};
  font-weight: 700;
  text-align: center;
  text-decoration: none;
}

.btn.line {
  background: transparent;
  color: var(--ink);
  box-shadow: inset 0 0 0 1px var(--ink);
}

.soft {
  background: var(--soft);
}

.center {
  text-align: center;
}
${s.css ? `\n${s.css.trim()}\n` : ''}
@media (max-width: 767px) {
  h1 {
    font-size: 34px;
  }

  h2 {
    font-size: 25px;
  }
}
`;

const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>');
function build(s: Site): DocProject {
  const taken = new Set<string>();
  const key = () => newPeClass(taken);
  const rules: GRule[] = [];
  const files: Record<string, string> = {};
  const assets: Record<string, string> = {};
  for (const pg of s.pages) {
    const body = pg.secs.map((sec) => {
      const area = key();
      const raw = new Map<string, string>();
      const els: GEl[] = sec.els.map((e, i) => {
        const id = key();
        const cls = e.c ? `${id} ${e.c}` : id;
        if (e.k === 'img') {
          const f = `images/${e.img}.svg`;
          assets[f] = ART[e.img!];
          raw.set(id, `<img class="${cls}" src="${f}" alt="${esc(e.alt ?? '')}">`);
        } else if (e.k === 'btn') raw.set(id, `<a class="${id} btn${e.c ? ` ${e.c}` : ''}" href="${e.href ?? '#'}">${esc(e.t ?? '')}</a>`);
        else if (e.k === 'rect') raw.set(id, `<div class="${cls}"></div>`);
        else raw.set(id, `<${e.k} class="${cls}">${esc(e.t ?? '')}</${e.k}>`);
        return { id, kind: KIND[e.k], x: e.x, y: e.y, w: e.w, h: e.h, z: i + 1 };
      });
      const cols = new Map<string, string>();
      const wrapOf = new Map<string, string>();
      sec.els.forEach((e, i) => {
        if (!e.g) return;
        if (!cols.has(e.g)) cols.set(e.g, key());
        wrapOf.set(els[i].id, cols.get(e.g)!);
      });
      const g = generateGrid(area, { minH: sec.h, els }, wrapOf.size ? { wrapOf } : null, key);
      // 共通のルール（.pe-free など）は、最初の 1 回だけ書く
      for (const r of g.rules) if (!rules.some((x) => x.sel === r.sel && x.media === r.media)) rules.push(r);
      return `    <section class="${FREE_CLASS} ${area}${sec.c ? ` ${sec.c}` : ''}"${sec.id ? ` id="${sec.id}"` : ''}>${areaInnerHtml(g.order, raw, '      ', '  ', '    ')}</section>`;
    });
    files[pg.file] = pageHtml(pg.title, `  <main>\n${body.join('\n')}\n  </main>`).replace('<link rel="stylesheet" href="css/style.css">', `<link rel="stylesheet" href="${LAYOUT_FILE}">\n  <link rel="stylesheet" href="css/style.css">`);
  }
  files[LAYOUT_FILE] = gridCssText(rules, LAYOUT_HEAD + LAYOUT_FALLBACK);
  files['css/style.css'] = baseCss(s);
  const now = Date.now();
  return { version: 2, id: newId(), name: s.name, files, assets, meta: { createdAt: now, updatedAt: now, lastPage: 'index.html' } };
}

// よく使う並び
const top = (logo: string, link?: [string, string]): Sec => ({
  h: 84,
  els: [{ k: 'p', x: 100, y: 26, w: 520, h: 32, t: logo, c: 'logo' }, ...(link ? [{ k: 'btn', x: 1010, y: 18, w: 170, h: 46, t: link[0], href: link[1], c: 'line small' } as El] : [])],
});
const foot = (t: string): Sec => ({ h: 90, els: [{ k: 'p', x: 100, y: 32, w: 1080, h: 26, t, c: 'small center' }] });
const three = (y: number, items: { img?: Art; alt?: string; h: string; p: string }[]): El[] =>
  items.flatMap((it, i) => {
    const x = 100 + i * 370;
    const o = it.img ? 230 : 0;
    const g = `c${i}`;
    return [
      ...(it.img ? [{ k: 'img', x, y, w: 340, h: 230, img: it.img, alt: it.alt, g } as El] : []),
      { k: 'h3', x, y: y + o, w: 340, h: it.img ? 44 : 30, t: it.h, g, ...(it.img ? { c: 'cap' } : {}) } as El,
      { k: 'p', x, y: y + o + (it.img ? 48 : 34), w: 340, h: 58, t: it.p, g } as El,
    ];
  });
const contact = (title: string, lead: string, rows: string): Sec[] => [
  { h: 420, els: [
    { k: 'h1', x: 100, y: 60, w: 760, h: 66, t: title },
    { k: 'p', x: 100, y: 146, w: 680, h: 66, t: lead, c: 'lead' },
    { k: 'p', x: 100, y: 236, w: 520, h: 88, t: rows },
    { k: 'btn', x: 680, y: 246, w: 260, h: 54, t: 'メールを書く' },
  ] },
];

const CAFE: Site = {
  name: 'カフェ・お店',
  theme: { ink: '#3a2a20', paper: '#fffaf2', accent: '#9a4f24', soft: '#f3e6d3' },
  font: SERIF,
  pages: [
    { file: 'index.html', title: '喫茶 こもれび', secs: [
      top('喫茶 こもれび', ['お問い合わせ', 'contact.html']),
      { h: 540, els: [
        { k: 'h1', x: 100, y: 96, w: 500, h: 130, t: '窓ぎわの席で、\nひと休み。' },
        { k: 'p', x: 100, y: 252, w: 440, h: 98, t: 'ていねいに淹れたコーヒーと、毎朝焼くお菓子。ひとりでも、だれかとでも、ゆっくりお過ごしください。', c: 'lead' },
        { k: 'btn', x: 100, y: 384, w: 220, h: 54, t: 'お店の場所', href: '#access' },
        { k: 'img', x: 640, y: 50, w: 540, h: 405, img: 'cafe', alt: '窓ぎわのテーブルに置かれたコーヒー' },
      ] },
      { h: 520, els: [{ k: 'h2', x: 100, y: 40, w: 600, h: 42, t: '今月のおすすめ' }, ...three(112, [
        { img: 'cake', alt: 'いちごのショートケーキ', h: 'いちごのケーキ', p: '春だけの、甘ずっぱい一皿。\n600円' },
        { img: 'bread', alt: '焼きたてのパン', h: '朝の焼きたてパン', p: 'なくなり次第おしまいです。\n280円から' },
        { img: 'drink', alt: '氷の入った紅茶', h: '水出しの紅茶', p: 'すっきりした香りのアイスティー。\n520円' },
      ])] },
      { h: 240, c: 'soft', id: 'access', els: [
        { k: 'h2', x: 100, y: 48, w: 360, h: 42, t: 'お店の場所', g: 'a' },
        { k: 'p', g: 'a', x: 100, y: 94, w: 460, h: 88, t: '〇〇市△△町1-2-3\n〇〇駅から歩いて5分' },
        { k: 'h2', x: 680, y: 48, w: 360, h: 42, t: '営業時間', g: 'b' },
        { k: 'p', g: 'b', x: 680, y: 94, w: 460, h: 88, t: '10:00〜18:00\n水曜日はお休みです' },
      ] },
      foot('© 喫茶 こもれび'),
    ] },
    { file: 'contact.html', title: 'お問い合わせ | 喫茶 こもれび', secs: [top('喫茶 こもれび', ['トップへ', 'index.html']), ...contact('お問い合わせ', 'ご予約や貸し切りのご相談も、お気軽にどうぞ。', '電話：000-0000-0000\n受付：10:00〜17:00（水曜を除く）'), foot('© 喫茶 こもれび')] },
  ],
};

const WORKS: Site = {
  name: '作品集',
  theme: { ink: '#17181c', paper: '#ffffff', accent: '#17181c', soft: '#f2f2f0' },
  radius: 2,
  css: 'h1 {\n  letter-spacing: 0.02em;\n}',
  pages: [
    { file: 'index.html', title: '山田 はな｜作品集', secs: [
      top('山田 はな', ['プロフィール', 'profile.html']),
      { h: 330, els: [
        { k: 'h1', x: 100, y: 70, w: 900, h: 130, t: '暮らしになじむ、\nやさしい形をつくる。' },
        { k: 'p', x: 100, y: 226, w: 620, h: 34, t: 'グラフィックデザイン・イラスト・画面のデザイン', c: 'lead' },
      ] },
      { h: 1010, els: [
        ...(['work1', 'work2', 'work3', 'work4'] as Art[]).flatMap((img, i) => {
          const x = 100 + (i % 2) * 555;
          const y = 20 + Math.floor(i / 2) * 490;
          const [t, p] = [['音楽会のポスター', '2026年／ポスター'], ['山の宿のロゴ', '2026年／ロゴ'], ['季節の器', '2025年／イラスト'], ['読書の記録アプリ', '2025年／画面のデザイン']][i];
          return [
            { k: 'img', x, y, w: 525, h: 350, img, alt: t, g: `w${i}` } as El,
            { k: 'h3', x, y: y + 350, w: 525, h: 44, t, c: 'cap', g: `w${i}` } as El,
            { k: 'p', x, y: y + 398, w: 525, h: 26, t: p, c: 'small', g: `w${i}` } as El,
          ];
        }),
      ] },
      foot('© 山田 はな'),
    ] },
    { file: 'profile.html', title: 'プロフィール｜山田 はな', secs: [
      top('山田 はな', ['作品を見る', 'index.html']),
      { h: 520, els: [
        { k: 'img', x: 100, y: 60, w: 340, h: 340, img: 'face', alt: '似顔絵' },
        { k: 'h1', x: 520, y: 60, w: 660, h: 66, t: '山田 はな' },
        { k: 'p', x: 520, y: 146, w: 620, h: 116, t: 'デザインを学んでいます。見る人がほっとするような、分かりやすい形を考えるのが好きです。' },
        { k: 'p', x: 520, y: 280, w: 620, h: 58, t: '得意なこと：ポスター、ロゴ、アプリの画面' },
        { k: 'btn', x: 520, y: 356, w: 240, h: 54, t: '仕事の相談をする' },
      ] },
      foot('© 山田 はな'),
    ] },
  ],
};

const EVENT: Site = {
  name: 'イベントのお知らせ',
  theme: { ink: '#22184a', paper: '#ffffff', accent: '#ffd34d', soft: '#f1edff', on: '#22184a' },
  css: '.night {\n  background: #2a1a5e;\n  color: #ffffff;\n}\n\n.date {\n  font-size: 24px;\n  font-weight: 700;\n}',
  pages: [
    { file: 'index.html', title: 'まちの音楽祭', secs: [
      { h: 900, c: 'night', els: [
        { k: 'img', x: 0, y: 0, w: 1280, h: 480, img: 'stage', alt: 'ライトに照らされたステージ' },
        { k: 'p', x: 240, y: 530, w: 800, h: 44, t: '5月10日（日）12:00〜18:00', c: 'date center' },
        { k: 'h1', x: 140, y: 584, w: 1000, h: 66, t: 'まちの音楽祭', c: 'center' },
        { k: 'p', x: 290, y: 668, w: 700, h: 66, t: '地元のバンドと屋台が集まる一日。雨の日は、体育館で行います。', c: 'lead center' },
        { k: 'btn', x: 510, y: 764, w: 260, h: 56, t: '参加を申し込む' },
      ] },
      { h: 260, els: three(60, [{ h: '日時', p: '5月10日（日）\n12:00〜18:00' }, { h: '場所', p: '〇〇中央公園\n〇〇駅から歩いて8分' }, { h: '参加費', p: '無料\n屋台は現金のみ' }]) },
      { h: 400, c: 'soft', els: [
        { k: 'h2', x: 240, y: 50, w: 800, h: 42, t: 'この日の流れ' },
        { k: 'p', x: 240, y: 116, w: 800, h: 200, t: '12:00　はじまり・屋台オープン\n13:00　吹奏楽のステージ\n15:00　バンドのステージ\n17:30　みんなで合唱\n18:00　おわり' },
      ] },
      foot('まちの音楽祭 実行委員会'),
    ] },
  ],
};

const ME: Site = {
  name: '自己紹介',
  theme: { ink: '#22343c', paper: '#f7fbfa', accent: '#1f7a6d', soft: '#dff0ec' },
  radius: 24,
  pages: [
    { file: 'index.html', title: 'さとう そらのページ', secs: [
      { h: 720, els: [
        { k: 'img', x: 530, y: 64, w: 220, h: 220, img: 'face', alt: '似顔絵' },
        { k: 'h1', x: 240, y: 308, w: 800, h: 66, t: 'さとう そら', c: 'center' },
        { k: 'p', x: 290, y: 386, w: 700, h: 66, t: '写真と散歩が好きです。週末に撮った写真や、作ったものを載せています。', c: 'lead center' },
        { k: 'btn', x: 440, y: 482, w: 400, h: 54, t: '写真を見る' },
        { k: 'btn', x: 440, y: 552, w: 400, h: 54, t: '日記を読む' },
        { k: 'btn', x: 440, y: 622, w: 400, h: 54, t: 'メッセージを送る', c: 'line' },
      ] },
      { h: 300, c: 'soft', els: [{ k: 'h2', x: 100, y: 44, w: 600, h: 42, t: '好きなもの' }, ...three(112, [{ h: '散歩', p: '知らない道を、地図を見ずに歩くこと。' }, { h: '写真', p: '朝の光と、古い看板をよく撮ります。' }, { h: '音楽', p: 'ギターを少し。練習中です。' }])] },
      foot('© さとう そら'),
    ] },
  ],
};

const CLUB: Site = {
  name: '教室・サークル',
  theme: { ink: '#1f3b36', paper: '#ffffff', accent: '#d2533c', soft: '#e6f4f1' },
  radius: 20,
  pages: [
    { file: 'index.html', title: 'にじいろ絵画教室', secs: [
      top('にじいろ絵画教室', ['体験を申し込む', 'contact.html']),
      { h: 530, c: 'soft', els: [
        { k: 'img', x: 100, y: 60, w: 520, h: 390, img: 'class', alt: '黒板の前で話を聞く子どもたち' },
        { k: 'h1', x: 680, y: 92, w: 500, h: 130, t: '好きな色で、\nのびのび描こう。' },
        { k: 'p', x: 680, y: 246, w: 480, h: 98, t: '4歳から大人まで。絵の具も紙も用意しているので、手ぶらで始められます。', c: 'lead' },
        { k: 'btn', x: 680, y: 374, w: 260, h: 54, t: '体験を申し込む', href: 'contact.html' },
      ] },
      { h: 290, els: [{ k: 'h2', x: 100, y: 48, w: 600, h: 42, t: 'クラス' }, ...three(116, [{ h: 'こども（4〜6歳）', p: '水曜 15:30〜16:30\n月3,000円' }, { h: '小学生', p: '土曜 10:00〜11:30\n月4,000円' }, { h: '大人', p: '日曜 13:00〜15:00\n1回1,500円' }])] },
      { h: 400, els: [
        { k: 'h2', x: 100, y: 40, w: 600, h: 42, t: 'よくある質問' },
        { k: 'h3', x: 100, y: 106, w: 1080, h: 30, t: '持ち物はありますか？' },
        { k: 'p', x: 100, y: 142, w: 1080, h: 30, t: '汚れてもよい服でお越しください。道具は教室にあります。' },
        { k: 'h3', x: 100, y: 200, w: 1080, h: 30, t: '休んだときは、別の日に参加できますか？' },
        { k: 'p', x: 100, y: 236, w: 1080, h: 30, t: '同じ月の中なら、ほかの曜日に参加できます。' },
      ] },
      foot('© にじいろ絵画教室'),
    ] },
    { file: 'contact.html', title: '体験の申し込み | にじいろ絵画教室', secs: [top('にじいろ絵画教室', ['トップへ', 'index.html']), ...contact('体験の申し込み', '体験は1回500円です。希望の日を2つ、メールでお知らせください。', '場所：〇〇市民センター 2階\n電話：000-0000-0000'), foot('© にじいろ絵画教室')] },
  ],
};

const COMPANY: Site = {
  name: '会社・サービス',
  theme: { ink: '#16263a', paper: '#ffffff', accent: '#1f5fae', soft: '#eef4fb' },
  radius: 8,
  pages: [
    { file: 'index.html', title: 'あおぞら設計', secs: [
      top('あおぞら設計', ['お問い合わせ', 'contact.html']),
      { h: 540, els: [
        { k: 'h1', x: 100, y: 104, w: 540, h: 130, t: '小さな困りごとから、\n一緒に考えます。' },
        { k: 'p', x: 100, y: 258, w: 480, h: 98, t: '住まいとお店の設計・改修の会社です。見積もりまでは無料でご相談いただけます。', c: 'lead' },
        { k: 'btn', x: 100, y: 386, w: 200, h: 54, t: '相談する', href: 'contact.html' },
        { k: 'btn', x: 316, y: 386, w: 200, h: 54, t: '選ばれる理由', href: '#reason', c: 'line' },
        { k: 'img', x: 680, y: 60, w: 500, h: 375, img: 'office', alt: '街に並ぶビル' },
      ] },
      { h: 290, c: 'soft', id: 'reason', els: [{ k: 'h2', x: 100, y: 48, w: 600, h: 42, t: '選ばれる理由' }, ...three(116, [{ h: '話しやすい', p: '専門の言葉を使わずに、図で説明します。' }, { h: '早い', p: '最初のご提案まで、1週間が目安です。' }, { h: '長く見守る', p: '完成したあとも、年に1回うかがいます。' }])] },
      { h: 300, els: [{ k: 'h2', x: 100, y: 48, w: 600, h: 42, t: '進め方' }, ...three(116, [{ h: '1　ご相談', p: '困っていることを聞かせてください。' }, { h: '2　ご提案', p: '図と見積もりをお渡しします。' }, { h: '3　工事', p: '進み具合を毎週お知らせします。' }])] },
      foot('© あおぞら設計'),
    ] },
    { file: 'contact.html', title: 'お問い合わせ | あおぞら設計', secs: [top('あおぞら設計', ['トップへ', 'index.html']), ...contact('お問い合わせ', '2営業日以内にお返事します。', '電話：000-0000-0000\n受付：平日 9:00〜17:00'), foot('© あおぞら設計')] },
  ],
};

// チュートリアルで使うページ：カフェのテンプレートから、利用者が自分で足す所（名前・ボタン）を抜いたもの
const LESSON: Site = {
  ...CAFE,
  name: 'はじめてのお店のページ',
  pages: [
    { file: 'index.html', title: 'はじめてのお店のページ', secs: [
      { h: 540, els: [
        { k: 'h1', x: 100, y: 110, w: 500, h: 66, t: 'お店の名前' },
        { k: 'p', x: 100, y: 204, w: 440, h: 98, t: 'ていねいに淹れたコーヒーと、毎朝焼くお菓子のお店です。', c: 'lead' },
        { k: 'img', x: 640, y: 60, w: 540, h: 405, img: 'cafe', alt: '窓ぎわのテーブルに置かれたコーヒー' },
      ] },
      { h: 500, els: CAFE.pages[0].secs[2].els },
    ] },
  ],
};

export interface Template {
  id: string;
  name: string;
  desc: string;
  make: () => DocProject;
}
export const TEMPLATES: Template[] = [
  { id: 'cafe', name: 'カフェ・お店', desc: 'おすすめ・場所・営業時間', make: () => build(CAFE) },
  { id: 'works', name: '作品集', desc: '作品とプロフィール', make: () => build(WORKS) },
  { id: 'event', name: 'イベント', desc: '日時・場所・当日の流れ', make: () => build(EVENT) },
  { id: 'me', name: '自己紹介', desc: '写真とリンクのまとめ', make: () => build(ME) },
  { id: 'club', name: '教室・サークル', desc: 'クラス・料金・質問', make: () => build(CLUB) },
  { id: 'company', name: '会社・サービス', desc: '特長・進め方・相談', make: () => build(COMPANY) },
];
export const lessonProject = (): DocProject => build(LESSON);
