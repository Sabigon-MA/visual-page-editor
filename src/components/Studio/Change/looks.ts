// 「見た目を選ぶ」の見本（UX-04）：PowerPoint の「図形のスタイル」「図のスタイル」と同じく、押すだけで見た目がまとまる。
// 書くのは、色・角の丸み・枠線・影などの普通の CSS だけ。大きさ・位置・文字の大きさは変えない
export type LookKind = 'button' | 'text' | 'shape' | 'figure' | 'image';
export interface Look {
  id: string;
  name: string;
  css: [string, string][];
}

const toRgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
// 色を白に近づける（うすい色）
export const tint = (hex: string, white: number) => `#${toRgb(hex).map((v) => Math.round(v + (255 - v) * white).toString(16).padStart(2, '0')).join('')}`;
const lum = (hex: string) => {
  const [r, g, b] = toRgb(hex).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const DARK = '#1d1b29';
// 塗った色の上で読める文字の色
export const onColor = (hex: string) => (contrast(hex, '#ffffff') >= contrast(hex, DARK) ? '#ffffff' : DARK);
// 白い面の上で読める色（うすい主役の色のときは、黒にする）
const readable = (hex: string, use: string, back = '#ffffff') => (contrast(hex, back) >= 4.5 ? use : DARK);

const LINE = '2px solid';
const SOFT_SHADOW = '0 6px 18px rgba(0, 0, 0, 0.18)';

// accent：サイトの主役の色（#rrggbb）。use：書くときの値（サイトの色なら var(--accent)）
export function looksOf(kind: LookKind, accent: string, use: string): Look[] {
  const on = onColor(accent);
  const pale = tint(accent, 0.88);
  const ink = readable(accent, use);
  const paleInk = readable(accent, use, pale);
  if (kind === 'button') {
    // 枠は内側に描く（border だと幅が増え、文字が折り返すことがある）
    const b = (id: string, name: string, bg: string, color: string, line: string | null, radius: string, shadow = 'none'): Look => ({
      id, name, css: [['background-color', bg], ['color', color], ['border', 'none'], ['border-radius', radius], ['box-shadow', line ? `inset 0 0 0 2px ${line}` : shadow]],
    });
    return [
      b('pill', '丸く塗る', use, on, null, '999px'),
      b('round', '角丸で塗る', use, on, null, '10px'),
      b('line', '枠だけ', 'transparent', ink, ink, '999px'),
      b('pale', 'うすい色', pale, paleInk, null, '999px'),
      b('float', '浮き出る', '#ffffff', ink, null, '999px', SOFT_SHADOW),
      b('dark', '黒', DARK, '#ffffff', null, '10px'),
    ];
  }
  if (kind === 'text') {
    const t = (id: string, name: string, x: { color?: string; bg?: string; left?: string; bottom?: string; pad?: string; radius?: string }): Look => ({
      id, name, css: [['color', x.color ?? 'inherit'], ['background-color', x.bg ?? 'transparent'], ['border-left', x.left ?? 'none'], ['border-bottom', x.bottom ?? 'none'], ['padding', x.pad ?? '0'], ['border-radius', x.radius ?? '0']],
    });
    return [
      t('plain', '飾りなし', {}),
      t('color', 'サイトの色', { color: ink }),
      t('left', '左に線', { left: `6px solid ${use}`, pad: '0 0 0 14px' }),
      t('under', '下に線', { bottom: `3px solid ${use}`, pad: '0 0 6px' }),
      t('band', '帯', { bg: use, color: on, pad: '6px 14px' }),
      t('soft', 'うすい帯', { bg: pale, color: paleInk, pad: '6px 14px', radius: '8px' }),
    ];
  }
  if (kind === 'shape') {
    const x = (id: string, name: string, bg: string, line: string, shadow = 'none'): Look => ({ id, name, css: [['background-color', bg], ['border', line], ['box-shadow', shadow]] });
    return [
      x('pale', 'うすい色', pale, 'none'),
      x('fill', 'サイトの色', use, 'none'),
      x('line', '枠だけ', 'transparent', `${LINE} ${use}`),
      x('float', '浮き出る', '#ffffff', 'none', SOFT_SHADOW),
      x('warm', 'あたたかい色', '#fdf1dc', 'none'),
      x('dark', '黒', DARK, 'none'),
    ];
  }
  if (kind === 'figure') {
    // 切り抜いて作る図形（三角・星など）と線：枠や影は形に沿わないので、色だけ
    const x = (id: string, name: string, bg: string): Look => ({ id, name, css: [['background-color', bg], ['border', 'none'], ['box-shadow', 'none']] });
    return [x('fill', 'サイトの色', use), x('half', '中くらい', tint(accent, 0.5)), x('pale', 'うすい色', pale), x('yellow', '黄色', '#f4b93e'), x('red', '赤', '#e2574c'), x('dark', '黒', DARK)];
  }
  const i = (id: string, name: string, radius: string, shadow = 'none', line = 'none'): Look => ({ id, name, css: [['border-radius', radius], ['box-shadow', shadow], ['border', line]] });
  return [
    i('plain', 'そのまま', '0'),
    i('round', '角丸', '16px'),
    i('circle', '丸く切る', '50%'),
    i('shadow', '影', '0', SOFT_SHADOW),
    i('photo', '白いふち', '2px', SOFT_SHADOW, '8px solid #ffffff'),
    i('card', '角丸と影', '16px', SOFT_SHADOW),
  ];
}
