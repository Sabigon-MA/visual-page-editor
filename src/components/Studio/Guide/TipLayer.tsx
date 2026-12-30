// 説明カード（UX-03）：マウスを乗せたとき・キーボードで選んだときに、すぐに名前・説明・ショートカットを出す。
// 使えない操作では、使えない理由と、使えるようにする方法も出す（data-off）。
// 今ある title の文（「名前：説明（Ctrl + D）」）をそのまま使い、ブラウザの遅くて小さい表示の代わりにする
import { useEffect, useRef, useState } from 'react';
import g from './Guide.module.css';

interface TipData {
  name: string;
  body: string;
  keys: string;
  off: string;
  x: number;
  y: number;
  up: boolean;
}

export function parseTip(text: string, fallback = ''): { name: string; body: string; keys: string } {
  let t = text.trim();
  let keys = '';
  const k = /（((?:Ctrl|Shift|Alt|Esc|Enter|F\d+|Delete)[^）]*)）\s*$/.exec(t);
  if (k) {
    keys = k[1];
    t = t.slice(0, k.index).trim();
  }
  const m = /^([^：。\n]{1,20})：([\s\S]+)$/.exec(t);
  if (m) return { name: m[1], body: m[2], keys };
  return t.length <= 16 ? { name: t, body: '', keys } : { name: fallback.length <= 20 ? fallback : '', body: t, keys };
}

const SEL = '[title]:not(iframe),[data-tip]';
const DELAY = 80; // すぐに出す（マウスが通り過ぎただけのときは出さない程度）

// title を data-tip に移す（ブラウザの表示が二重に出ないように。React が title を書き直したら、また移す）
function tipText(el: Element): string {
  const title = el.getAttribute('title');
  if (title !== null) {
    el.setAttribute('data-tip', title);
    if (!el.hasAttribute('aria-label') && !el.textContent?.trim()) el.setAttribute('aria-label', title);
    el.removeAttribute('title');
  }
  return el.getAttribute('data-tip') ?? '';
}

export function TipLayer() {
  const [tip, setTip] = useState<TipData | null>(null);
  const timer = useRef(0);
  useEffect(() => {
    let cur: Element | null = null;
    let quiet = 0; // 押した直後は出さない（押したあとの画面を隠さない）
    const hide = () => {
      clearTimeout(timer.current);
      cur = null;
      setTip(null);
    };
    const show = (el: Element, wait: number) => {
      const text = tipText(el);
      if (el === cur) return;
      if (!text) return hide();
      cur = el;
      clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!el.isConnected) return;
        const r = el.getBoundingClientRect();
        const p = parseTip(text, el.getAttribute('aria-label') ?? '');
        const up = r.bottom + 140 > window.innerHeight;
        setTip({ ...p, off: el.getAttribute('data-off') ?? '', x: Math.max(8, Math.min(r.left, window.innerWidth - 296)), y: up ? window.innerHeight - r.top + 8 : r.bottom + 8, up });
      }, wait);
    };
    const target = (t: EventTarget | null) => {
      const el = (t as Element | null)?.closest?.(SEL) ?? null;
      return el && el.closest('[data-tips]') ? el : null;
    };
    const over = (e: PointerEvent) => {
      const el = target(e.target);
      if (!el) return cur ? hide() : undefined;
      if (Date.now() < quiet) {
        tipText(el);
        return;
      }
      show(el, DELAY);
    };
    // キーボードで選んだときも出す（Tab で移ったとき）
    const focus = (e: FocusEvent) => {
      const el = target(e.target);
      if (!el || !(e.target as Element).matches?.(':focus-visible')) return;
      show(el, 0);
    };
    const blur = () => hide();
    const down = () => {
      hide();
      quiet = Date.now() + 700;
    };
    const key = (e: KeyboardEvent) => {
      if (e.key !== 'Tab' && e.key !== 'Shift') hide();
    };
    window.addEventListener('pointerover', over, true);
    window.addEventListener('pointerdown', down, true);
    window.addEventListener('focusin', focus, true);
    window.addEventListener('focusout', blur, true);
    window.addEventListener('keydown', key, true);
    window.addEventListener('blur', hide);
    window.addEventListener('scroll', hide, true);
    document.addEventListener('pointerleave', hide);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('pointerover', over, true);
      window.removeEventListener('pointerdown', down, true);
      window.removeEventListener('focusin', focus, true);
      window.removeEventListener('focusout', blur, true);
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('scroll', hide, true);
      document.removeEventListener('pointerleave', hide);
    };
  }, []);
  if (!tip) return null;
  return (
    <div className={g.tip} role="tooltip" style={tip.up ? { left: tip.x, bottom: tip.y } : { left: tip.x, top: tip.y }}>
      {tip.name && <b>{tip.name}</b>}
      {tip.body && <span>{tip.body}</span>}
      {tip.off && <em>{/(ません|ない|できず)/.test(tip.off) ? '' : 'まだ使えません。'}{tip.off}</em>}
      {tip.keys && <kbd>{tip.keys}</kbd>}
    </div>
  );
}
