// 知らせ（画面下の黒い帯）が、Map の下側にある帯やパネル（ズームの帯・コード欄）を隠さないようにする。
// 登録した要素のうち、いちばん上にあるものの上に出す（CSS 変数 --toast-bottom）。登録がなければ元の位置
import { useLayoutEffect, type RefObject } from 'react';

const els = new Set<HTMLElement>();
let ro: ResizeObserver | null = null;

function update() {
  const root = document.documentElement;
  let bottom = 28;
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.height) bottom = Math.max(bottom, window.innerHeight - r.top + 12);
  }
  if (els.size) root.style.setProperty('--toast-bottom', `${bottom}px`);
  else root.style.removeProperty('--toast-bottom');
}

export function useToastAbove(ref: RefObject<HTMLElement | null>, deps: unknown[] = []) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (!els.size) window.addEventListener('resize', update);
    els.add(el);
    ro ??= new ResizeObserver(update);
    ro.observe(el);
    update();
    return () => {
      els.delete(el);
      ro?.unobserve(el);
      if (!els.size) window.removeEventListener('resize', update);
      update();
    };
  }, deps);
}
