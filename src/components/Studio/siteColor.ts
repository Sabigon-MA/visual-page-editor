// サイトの主役の色（「サイトの色」の accent など）。見本と、新しく置くボタン・四角形の色に使う。なければ、決まった青を使う
import { themeVars } from './StyleTrace';
import { hexOf } from './Toolbar/toolbarModel';

export function mainColor(doc: Document | null | undefined): { hex: string; use: string } {
  const v = themeVars().find((x) => /accent|primary|main|brand|key/i.test(x.name));
  if (v && doc) {
    const ctx = doc.createElement('canvas').getContext('2d');
    if (ctx) ctx.fillStyle = v.value;
    const hex = hexOf(v.value) ?? (ctx && typeof ctx.fillStyle === 'string' ? hexOf(ctx.fillStyle) : null);
    if (hex) return { hex, use: `var(${v.name})` };
  }
  return { hex: '#3b4cca', use: '#3b4cca' };
}
