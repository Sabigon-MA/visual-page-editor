// 「動きを試す」「遷移テスト」の中で、ページの中の場所へ移る。
// 試す画面は srcDoc の iframe なので、「#場所」のリンクをブラウザに任せると、PageEdit 自身のアドレスとして開いてしまう。
// そのため、移動を止めて、こちらでスクロールする
export function jumpInPage(d: Document, hash: string): 'moved' | 'seen' | 'missing' {
  const w = d.defaultView;
  if (!w) return 'missing';
  let id = hash;
  try {
    id = decodeURIComponent(hash);
  } catch {
    /* 読めない書き方は、そのまま探す */
  }
  const el = id ? d.getElementById(id) ?? d.getElementsByName(id)[0] ?? null : null;
  if (!el && id && id.toLowerCase() !== 'top') return 'missing';
  const [x, y] = [w.scrollX, w.scrollY];
  if (el) el.scrollIntoView({ behavior: 'instant' });
  else w.scrollTo({ left: 0, top: 0, behavior: 'instant' });
  return w.scrollX !== x || w.scrollY !== y ? 'moved' : 'seen';
}
