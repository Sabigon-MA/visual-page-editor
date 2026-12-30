// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jumpInPage } from './inPage';

beforeEach(() => {
  document.body.innerHTML = '<section id="menu">メニュー</section><section id="お店">店</section>';
  let y = 0;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => y);
  window.scrollTo = ((o: ScrollToOptions) => void (y = o.top ?? 0)) as typeof window.scrollTo;
  Element.prototype.scrollIntoView = () => void (y = 500);
});
describe('試す画面の中の移動', () => {
  it('場所へ移る。いちばん上は id がなくても戻れる', () => {
    expect(jumpInPage(document, 'menu')).toBe('moved');
    expect(window.scrollY).toBe(500);
    expect(jumpInPage(document, 'top')).toBe('moved');
    expect(window.scrollY).toBe(0);
    expect(jumpInPage(document, encodeURIComponent('お店'))).toBe('moved');
  });
  it('もう見えているとき・見つからないときを見分ける', () => {
    expect(jumpInPage(document, 'top')).toBe('seen');
    expect(jumpInPage(document, 'none')).toBe('missing');
    expect(jumpInPage(document, '%E3')).toBe('missing');
  });
});
