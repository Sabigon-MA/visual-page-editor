// 新しく作るときのひな形（白紙・サンプル）。普通の HTML / CSS のファイルで書く。
import { FREE_CLASS, newPeClass } from './free';
import { areaInnerHtml, BLANK_H, generateGrid, gridCssText, LAYOUT_FALLBACK, LAYOUT_FILE, LAYOUT_HEAD, type GPage } from './freeGrid';
import type { DocProject } from './types';

export function newId(): string {
  return `p-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function project(name: string, files: Record<string, string>): DocProject {
  const now = Date.now();
  return { version: 2, id: newId(), name, files, assets: {}, meta: { createdAt: now, updatedAt: now, lastPage: 'index.html' } };
}

export function pageHtml(title: string, body: string, css = 'css/style.css'): string {
  return `<!DOCTYPE html>
<html lang="ja">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${title}</title>
  <link rel="stylesheet" href="${css}">
</head>
<body>
${body}
</body>
</html>
`;
}

const BLANK_CSS = `:root {
  --ink: #1f2933;
  --paper: #ffffff;
  --accent: #3b4cca;
}

body {
  margin: 0;
  font-family: "Noto Sans JP", system-ui, sans-serif;
  color: var(--ink);
  background: var(--paper);
  line-height: 1.7;
}

.section {
  max-width: 1080px;
  margin: 0 auto;
  padding: 64px 24px;
}
`;

// 白紙：最初から自由配置のエリアが 1 つある（UX-02。準備なしで、すぐに文字や画像を置ける）。
// 見出しと文章を置いた状態で始める。ひな形・サンプルは今のまま（自動では変換しない）
// UX-02.2-B：新しく白紙から作る制作物は、案D-3 改善版（配置専用の css/pageedit-layout.css を style.css より先に読み込む。
// 同じ強さのセレクターなら、手書きの style.css が勝つ）
export function blankProject(name = '無題の制作物'): DocProject {
  const taken = new Set<string>();
  const ids = { area: newPeClass(taken), title: newPeClass(taken), lead: newPeClass(taken) };
  const page: GPage = {
    minH: BLANK_H,
    els: [
      { id: ids.title, kind: 'heading', x: 164, y: 120, w: 620, h: 55, z: 1 },
      { id: ids.lead, kind: 'text', x: 164, y: 230, w: 520, h: 82, z: 2 },
    ],
  };
  const g = generateGrid(ids.area, page, null, () => newPeClass(taken));
  const raw = new Map([
    [ids.title, `<h1 class="${ids.title}">見出しを入力</h1>`],
    [ids.lead, `<p class="${ids.lead}">ここに文章を入力します。上の「テキスト」や「画像」を選んで、置きたい場所をクリックすると追加できます。</p>`],
  ]);
  const body = `  <main>\n    <section class="${FREE_CLASS} ${ids.area}">${areaInnerHtml(g.order, raw, '      ', '  ', '    ')}</section>\n  </main>`;
  return project(name, {
    'index.html': pageHtml(name, body).replace('<link rel="stylesheet" href="css/style.css">', `<link rel="stylesheet" href="${LAYOUT_FILE}">\n  <link rel="stylesheet" href="css/style.css">`),
    [LAYOUT_FILE]: gridCssText(g.rules, LAYOUT_HEAD + LAYOUT_FALLBACK),
    'css/style.css': BLANK_CSS,
  });
}

const COFFEE_CSS = `/* KOMOREBI COFFEE — style.css */

:root {
  --ink: #203f3b;
  --paper: #f4f1ea;
}

.hero {
  display: flex;
  gap: 48px;
}

.title {
  font-size: 56px;
  color: #203f3b;
  line-height: 1.3;
}

.lead {
  font-size: 17px;
  color: #4a5a57;
}
`;

const COFFEE_BASE = `* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: "Zen Kaku Gothic New", "Noto Sans JP", sans-serif;
  color: var(--ink);
  background: var(--paper);
}

h1 {
  font-size: 48px;
  margin: 0 0 16px;
}

a {
  color: inherit;
}

.site-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 20px 48px;
}

.logo {
  font-size: 14px;
  font-weight: 700;
  letter-spacing: 0.2em;
}

.nav {
  display: flex;
  gap: 24px;
  align-items: center;
  font-size: 13px;
}

.nav a {
  text-decoration: none;
}

.store {
  border: 1px solid var(--ink);
  border-radius: 999px;
  padding: 6px 16px;
}

.hero {
  align-items: center;
  padding: 32px 48px 48px;
}

.hero-text {
  flex: 1;
}

.eyebrow {
  font-size: 12px;
  letter-spacing: 0.15em;
  color: #8a7a5c;
}

.actions {
  display: flex;
  gap: 12px;
  margin-top: 24px;
}

.btn {
  display: inline-block;
  padding: 12px 22px;
  border-radius: 999px;
  border: 1px solid var(--ink);
  font-size: 14px;
  text-decoration: none;
}

.btn-primary {
  background: var(--ink);
  color: #fff;
}

.hero-art {
  flex: 1;
  margin: 0;
  aspect-ratio: 4 / 3;
  border-radius: 16px;
  background: #e6dcc6;
  display: grid;
  place-items: center;
  font-size: 96px;
}

.menu {
  padding: 24px 48px 64px;
}

.section-title {
  font-size: 24px;
  margin: 0 0 20px;
}

.cards {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 16px;
}

.card {
  background: #fbf9f4;
  border-radius: 12px;
  padding: 18px 20px;
}

.card .kicker {
  font-size: 11px;
  color: #9a8f7a;
}

.card h3 {
  margin: 4px 0;
  font-size: 16px;
}

.card p {
  margin: 0;
  font-size: 12px;
  color: #6b7370;
}

.site-footer {
  padding: 32px 48px;
  font-size: 12px;
  color: #6b7370;
}

@media (max-width: 767px) {
  .hero {
    flex-direction: column;
    padding: 24px;
  }

  .title {
    font-size: 36px;
  }

  .cards {
    grid-template-columns: 1fr;
  }
}
`;

const header = `  <header class="site-header" aria-label="グローバルナビ">
    <a class="logo" href="index.html">KOMOREBI COFFEE</a>
    <nav class="nav">
      <a href="menu.html">豆を選ぶ</a>
      <a href="index.html#shop">お店</a>
      <a href="index.html#read">読みもの</a>
      <a class="store" href="https://example.com">オンラインストア</a>
    </nav>
  </header>`;

const footer = `  <footer class="site-footer">
    <p>© KOMOREBI COFFEE</p>
  </footer>`;

export function coffeeProject(): DocProject {
  const head = (title: string, body: string) =>
    pageHtml(title, body).replace('<link rel="stylesheet" href="css/style.css">', '<link rel="stylesheet" href="css/base.css">\n  <link rel="stylesheet" href="css/style.css">');
  return project('KOMOREBI COFFEE', {
    'index.html': head('トップ | KOMOREBI COFFEE', `${header}
  <section class="hero">
    <div class="hero-text">
      <span class="eyebrow">ROAST — WINTER</span>
      <h1 class="title">季節をめぐる、<br>小さな焙煎所。</h1>
      <p class="lead">木漏れ日のさす小さな焙煎所から、その季節にいちばんおいしい豆を少しずつ焼いてお届けします。</p>
      <div class="actions">
        <a class="btn btn-primary" href="menu.html">今月の豆を見る</a>
        <a class="btn" href="#shop">お店の場所</a>
      </div>
    </div>
    <figure class="hero-art">☕</figure>
  </section>
  <section class="menu">
    <h2 class="section-title">今月の3種</h2>
    <div class="cards">
      <article class="card">
        <span class="kicker">エチオピア</span>
        <h3>朝霧ブレンド</h3>
        <p>柑橘と紅茶のような香り</p>
      </article>
      <article class="card">
        <span class="kicker">グアテマラ</span>
        <h3>木漏れ日</h3>
        <p>チョコレートとナッツの甘さ</p>
      </article>
      <article class="card">
        <span class="kicker">インドネシア</span>
        <h3>夜更け</h3>
        <p>深いコクと土の香り</p>
      </article>
    </div>
  </section>
${footer}`),
    'menu.html': head('豆を選ぶ | KOMOREBI COFFEE', `${header}
  <section class="menu">
    <h1 class="title">豆を選ぶ</h1>
    <p class="lead">焙煎の深さと産地から、お好みの豆を選べます。</p>
    <div class="cards">
      <article class="card">
        <span class="kicker">浅煎り</span>
        <h3>朝霧ブレンド</h3>
        <p>100g 900円</p>
      </article>
      <article class="card">
        <span class="kicker">中煎り</span>
        <h3>木漏れ日</h3>
        <p>100g 850円</p>
      </article>
    </div>
  </section>
${footer}`),
    'css/base.css': COFFEE_BASE,
    'css/style.css': COFFEE_CSS,
    'script.js': `// KOMOREBI COFFEE — script.js\ndocument.querySelectorAll('.card').forEach((card) => {\n  card.addEventListener('click', () => card.classList.toggle('is-open'));\n});\n`,
  });
}

// ホームの「新規作成」に並べるひな形
export const STARTERS: { id: string; name: string; make: () => DocProject; colors: [string, string, string] }[] = [
  { id: 'blank', name: '白紙', make: () => blankProject(), colors: ['#ffffff', '#ffffff', '#ffffff'] },
  { id: 'cafe', name: 'お店・カフェ', make: coffeeProject, colors: ['#f4f1ea', '#203f3b', '#e6dcc6'] },
];
