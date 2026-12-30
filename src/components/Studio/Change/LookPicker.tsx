// 「見た目を選ぶ」：見本を押すと、色・角・枠・影がまとめて変わる（UX-04）
import type { CSSProperties } from 'react';
import { useStudio } from '../../../store/studio';
import { frameElement } from '../bridge';
import { setStyleValues } from '../imageOps';
import { themeVars } from '../StyleTrace';
import { hexOf } from '../Toolbar/toolbarModel';
import { looksOf, type Look, type LookKind } from './looks';
import c from './Looks.module.css';

// サイトの主役の色。「サイトの色」に主役らしい名前のものがなければ、決まった青を使う
function mainColor(path: string): { hex: string; use: string } {
  const v = themeVars().find((x) => /accent|primary|main|brand|key/i.test(x.name));
  const doc = frameElement(path)?.ownerDocument;
  if (v && doc?.defaultView) {
    const ctx = doc.createElement('canvas').getContext('2d');
    if (ctx) ctx.fillStyle = v.value;
    const hex = hexOf(v.value) ?? (ctx && typeof ctx.fillStyle === 'string' ? hexOf(ctx.fillStyle) : null);
    if (hex) return { hex, use: `var(${v.name})` };
  }
  return { hex: '#3b4cca', use: '#3b4cca' };
}
const camel = (p: string) => p.replace(/-([a-z])/g, (_m, x: string) => x.toUpperCase());
const styleOf = (l: Look, hex: string) => Object.fromEntries(l.css.map(([p, v]) => [camel(p), v.replace(/var\([^)]*\)/g, hex)])) as CSSProperties;

export function Looks({ path, kind }: { path: string; kind: LookKind }) {
  const { hex, use } = mainColor(path);
  const pick = (l: Look) => {
    const s = useStudio.getState();
    if (s.styleState !== 'default') s.set({ styleState: 'default' }); // 見本は、ふだんの見た目を変える
    setStyleValues(path, l.css, { key: `look:${path}:${Date.now()}` });
  };
  return (
    <section className={c.wrap} aria-label="見た目を選ぶ">
      <div className={c.head}>
        <b>見た目を選ぶ</b>
        <small>押すだけで変わります</small>
      </div>
      <div className={c.grid}>
        {looksOf(kind, hex, use).map((l) => (
          <button key={l.id} type="button" className={c.look} data-kind={kind} title={`${l.name}：${kind === 'image' ? '角・影・ふち' : '色・角・枠・影'}を、この見本と同じにします。気に入らなければ「元に戻す」で戻せます`} onClick={() => pick(l)}>
            <span className={c.stage} aria-hidden>
              {kind === 'image' ? (
                <span className={c.photo} style={styleOf(l, hex)}>
                  <svg viewBox="0 0 48 34" preserveAspectRatio="xMidYMid slice">
                    <rect width="48" height="34" fill="#bcd3ea" />
                    <circle cx="35" cy="9" r="4" fill="#fff6d8" />
                    <path d="M0 34 15 14l11 13 7-7 15 14z" fill="#5d8a6b" />
                  </svg>
                </span>
              ) : (
                <span className={c.sample} style={styleOf(l, hex)}>
                  {kind === 'button' ? 'ボタン' : kind === 'text' ? '見出し' : ''}
                </span>
              )}
            </span>
            <small>{l.name}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
