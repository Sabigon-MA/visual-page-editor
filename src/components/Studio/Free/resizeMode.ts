// 大きさを変えたときの、高さの決まり方（自由に置くセクションの中）
// free：高さも変えられる（四角形・画像）／button：上下の余白で高さを変える／width：横幅だけ（高さは中の文字に合わせる）
import type { FreeKind } from '../../../doc/free';
import { LAYOUT_FILE } from '../../../doc/freeGrid';

export type ResizeMode = 'free' | 'button' | 'width';

// 配置の CSS に、高さが数字で書いてあるか（四角形として置いたもの）
export function hasFixedHeight(classes: string[], layoutCss: string): boolean {
  return classes.some((c) => c.startsWith('pe-') && new RegExp(`\\.${c}\\s*\\{[^}]*[;{\\s]height:\\s*[\\d.]+px`).test(layoutCss));
}

export function resizeModeOf(el: Element, kind: FreeKind, files: Record<string, string>): ResizeMode {
  if (kind === 'image' || hasFixedHeight([...el.classList], files[LAYOUT_FILE] ?? '')) return 'free';
  return kind === 'button' ? 'button' : 'width';
}

// 改行しないで入る幅。仮の写しを置いて測る（すぐに外す）
export function singleLineWidth(el: HTMLElement): number {
  const tmp = el.cloneNode(true) as HTMLElement;
  tmp.removeAttribute('data-pe');
  for (const [k, v] of [['position', 'absolute'], ['left', '0'], ['top', '0'], ['visibility', 'hidden'], ['width', 'max-content'], ['min-width', '0'], ['max-width', 'none'], ['translate', 'none']]) tmp.style.setProperty(k, v, 'important');
  el.parentElement!.appendChild(tmp);
  const w = Math.ceil(tmp.getBoundingClientRect().width) + 1;
  tmp.remove();
  return w;
}
