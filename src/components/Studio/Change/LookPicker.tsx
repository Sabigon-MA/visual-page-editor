// 「見た目を選ぶ」：見本を押すと、色・角・枠・影がまとめて変わる（UX-04）
import type { CSSProperties } from 'react';
import { useStudio } from '../../../store/studio';
import { frameElement } from '../bridge';
import { mainColor } from '../siteColor';
import { setStyleValues } from '../imageOps';
import type { Shape } from '../../../doc/shapes';
import { looksOf, type Look, type LookKind } from './looks';
import c from './Looks.module.css';

const camel = (p: string) => p.replace(/-([a-z])/g, (_m, x: string) => x.toUpperCase());
const styleOf = (l: Look, hex: string) => Object.fromEntries(l.css.map(([p, v]) => [camel(p), v.replace(/var\([^)]*\)/g, hex)])) as CSSProperties;

export function Looks({ path, kind, shape }: { path: string; kind: LookKind; shape?: Shape | null }) {
  const { hex, use } = mainColor(frameElement(path)?.ownerDocument);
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
          <button key={l.id} type="button" className={c.look} data-kind={kind} title={`${l.name}：${kind === 'image' ? '角・影・ふち' : kind === 'figure' ? '色' : '色・角・枠・影'}を、この見本と同じにします。気に入らなければ「元に戻す」で戻せます`} onClick={() => pick(l)}>
            <span className={c.stage} aria-hidden>
              {kind === 'figure' && shape ? (
                <span style={{ ...styleOf(l, hex), display: 'block', width: shape.line ? 34 : Math.min(40, (26 * shape.w) / shape.h), height: shape.line ? 5 : 26, clipPath: shape.clip }} />
              ) : kind === 'image' ? (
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
