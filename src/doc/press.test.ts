import { describe, expect, it } from 'vitest';
import { parseHtml } from './html';
import { addressOf, placesOf, pressOf, writePress, type PressTo } from './press';
import type { DocProject } from './types';

const page = (body: string) => `<!DOCTYPE html>\n<html>\n<head><title>トップ</title></head>\n<body>\n${body}\n</body>\n</html>\n`;
const BODY = `<main>
  <section class="a"><h1>はじめに</h1><a class="button" href="#">見る</a></section>
  <section class="b"><h2>料金</h2></section>
  <section id="access"><p>地図</p></section>
</main>`;
const project = (src: string): DocProject => ({ version: 2, id: 'x', name: 'x', files: { 'index.html': src, 'about.html': page('<h1>宿</h1>').replace('トップ', '宿について') }, assets: {}, meta: { createdAt: 0, updatedAt: 0 } }) as unknown as DocProject;
const link = (src: string) => parseHtml(src).all.find((n) => n.tag === 'a')!;
const read = (src: string) => pressOf(link(src), project(src), 'index.html', parseHtml(src));
const put = (src: string, to: PressTo) => {
  const r = writePress(src, parseHtml(src), link(src), 'index.html', to);
  if ('why' in r) throw new Error(r.why);
  return r.src;
};
const withHref = (h: string) => page(BODY.replace('href="#"', `href="${h}"`));

describe('押したら、どうする？', () => {
  it('置いたばかりのボタン（#）・空のアドレスは「まだ決まっていない」', () => {
    for (const h of ['#', '', 'https://', 'mailto:', 'tel:']) expect(read(withHref(h)).kind, h).toBe('none');
  });
  it('今ある書き方を、そのまま読める', () => {
    expect(read(withHref('about.html'))).toMatchObject({ kind: 'page', value: 'about.html', label: '「宿について」ページを開く' });
    expect(read(withHref('gone.html'))).toMatchObject({ kind: 'page', broken: true });
    expect(read(withHref('#access'))).toMatchObject({ kind: 'place', label: '「地図」へ移動する' });
    expect(read(withHref('#nothing'))).toMatchObject({ kind: 'place', broken: true });
    expect(read(withHref('#top')).kind).toBe('top');
    expect(read(withHref('mailto:a@example.com?subject=x'))).toMatchObject({ kind: 'mail', value: 'a@example.com' });
  });
  it('決めた行き先を書いて、同じものとして読み直せる', () => {
    const src = page(BODY);
    expect(read(put(src, { kind: 'page', file: 'about.html' })).value).toBe('about.html');
    expect(read(put(src, { kind: 'top' })).kind).toBe('top');
    const web = put(src, { kind: 'web', text: 'instagram.com/my-shop' });
    expect(web).toContain('href="https://instagram.com/my-shop"');
    expect(web).toContain('target="_blank"');
    // ほかの行き先に変えたら、新しいタブで開く設定は外す
    expect(put(web, { kind: 'mail', text: 'a@example.com' })).not.toContain('target');
    expect(put(web, { kind: 'none' })).toContain('href="#"');
  });
  it('ページの中の場所に id がなければ付ける。前後どちらの場所でも、ほかは変えない', () => {
    const src = page(BODY);
    const places = placesOf(src, parseHtml(src));
    expect(places.map((p) => p.label)).toEqual(['はじめに', '料金', '地図']);
    const after = put(src, { kind: 'place', path: places[1].path });
    expect(after).toBe(src.replace('class="b"', 'class="b" id="section-1"').replace('href="#"', 'href="#section-1"'));
    const around = put(src, { kind: 'place', path: places[0].path });
    expect(around).toBe(src.replace('class="a"', 'class="a" id="section-1"').replace('href="#"', 'href="#section-1"'));
    expect(put(src, { kind: 'place', path: places[2].path })).toBe(src.replace('href="#"', 'href="#access"'));
  });
  it('href のないリンクにも書ける', () => {
    const src = page('<main><a class="button">見る</a></main>');
    expect(put(src, { kind: 'web', text: 'https://example.com' })).toContain('href="https://example.com"');
  });
  it('入力の間違いは、書かずに理由を返す。全角でも受け取る', () => {
    for (const [k, v] of [['web', 'お店'], ['web', 'javascript:alert(1)'], ['mail', 'shop'], ['tel', '電話']] as const) expect(addressOf(k, v), v).toHaveProperty('why');
    expect(addressOf('tel', '０３－１２３４－５６７８')).toEqual({ href: 'tel:03-1234-5678' });
    expect(addressOf('mail', ' shop@example.com ')).toEqual({ href: 'mailto:shop@example.com' });
  });
});
