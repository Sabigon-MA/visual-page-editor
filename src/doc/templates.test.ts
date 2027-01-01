import { describe, expect, it } from 'vitest';
import { parseHtml } from './html';
import { classify, innerText } from './links';
import { lessonProject, TEMPLATES } from './templates';

describe('テンプレート', () => {
  const all = [...TEMPLATES.map((t) => [t.id, t.make()] as const), ['lesson', lessonProject()] as const];
  it.each(all)('%s：ページ・画像・大見出しがそろい、リンク切れがない', (_id, p) => {
    for (const [f, src] of Object.entries(p.files).filter(([x]) => x.endsWith('.html'))) {
      const doc = parseHtml(src);
      expect(doc.errors).toHaveLength(0);
      expect(doc.all.filter((n) => n.tag === 'h1'), f).toHaveLength(1);
      expect(doc.title?.text).toBeTruthy();
      for (const n of doc.all.filter((x) => x.tag === 'img')) {
        expect(p.assets[n.attrs.src!], n.attrs.src!).toBeTruthy();
        expect(n.attrs.alt).toBeTruthy();
      }
      for (const n of doc.all.filter((x) => x.tag === 'a')) {
        expect(innerText(src, n).trim()).toBeTruthy();
        expect(classify(f, n.attrs.href ?? null, p.files).status, n.attrs.href!).not.toBe('broken');
      }
    }
  });
  it('3 つ並びは、絵・名前・説明がひとまとまりの並びになる（スマホで離れない）', () => {
    const src = TEMPLATES[0].make().files['index.html'];
    const at = (t: string) => src.indexOf(t);
    expect(at('いちごのケーキ')).toBeLessThan(at('春だけの'));
    expect(at('春だけの')).toBeLessThan(at('朝の焼きたてパン'));
  });
});
