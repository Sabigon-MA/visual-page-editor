import { describe, expect, it } from 'vitest';
import { canMd, fromMd, inlineMd, toMd } from './markdown';

const html = (md: string) => fromMd(md, '', '  ')!;
const flat = (md: string) => html(md).inner.replace(/\n\s*/g, '');
// 書く → 開き直す → 書く で、中身が変わらない
const same = (md: string) => {
  const a = html(md);
  const back = toMd(a.tag, a.inner);
  expect(html(back), back).toEqual(a);
  return back;
};

describe('マークダウン', () => {
  it('見出しか段落が 1 つだけなら、そのタグになる。2 つ以上はまとまりになる', () => {
    expect(html('## 営業時間')).toEqual({ tag: 'h2', inner: '営業時間' });
    expect(html('こんにちは\n二行目')).toEqual({ tag: 'p', inner: 'こんにちは<br>二行目' });
    expect(html('## 見出し\n本文')).toEqual({ tag: 'div', inner: '\n  <h2>見出し</h2>\n  <p>本文</p>\n' });
    expect(fromMd('  \n\n', '', '  ')).toBeNull();
    expect(fromMd('## ', '', '  ')?.tag).not.toBe('h2');
  });
  it('太字・斜体・取り消し線・コード・リンク', () => {
    expect(inlineMd('今日は**お休み**です')).toBe('今日は<strong>お休み</strong>です');
    expect(inlineMd('*a* ~~b~~ `c*d*`')).toBe('<em>a</em> <s>b</s> <code>c*d*</code>');
    expect(inlineMd('***両方***')).toBe('<strong><em>両方</em></strong>');
    expect(inlineMd('[地図](https://example.com/a_(b))')).toBe('<a href="https://example.com/a_(b)" target="_blank" rel="noopener">地図</a>');
    expect(inlineMd('[次へ](about.html)')).toBe('<a href="about.html">次へ</a>');
    expect(inlineMd('[店](example.com/map)')).toContain('href="https://example.com/map"');
    expect(inlineMd('3 * 4 * 5 と 2*3')).toBe('3 * 4 * 5 と 2*3');
    expect(inlineMd('**閉じない')).toBe('**閉じない');
  });
  it('HTML のタグや、あぶないアドレスは、ただの文字になる', () => {
    expect(inlineMd('<script>alert(1)</script>')).not.toContain('<script');
    for (const u of ['javascript:alert(1)', 'JaVaScript:alert(1)', 'data:text/html,x', 'vbscript:x']) expect(inlineMd(`[x](${u})`), u).not.toContain('<a');
    expect(inlineMd('[x](a"onmouseover="y)')).not.toMatch(/"onmouseover="/);
  });
  it('箇条書き・番号・入れ子・引用・線・コード', () => {
    expect(flat('- りんご\n- みかん\n  - 早生\n- ぶどう')).toBe('<ul><li>りんご</li><li>みかん<ul><li>早生</li></ul></li><li>ぶどう</li></ul>');
    expect(flat('1. a\n2. b')).toBe('<ol><li>a</li><li>b</li></ol>');
    expect(flat('3. a\n4. b')).toBe('<ol start="3"><li>a</li><li>b</li></ol>');
    expect(flat('> 引用\n> 二行')).toBe('<blockquote><p>引用<br>二行</p></blockquote>');
    expect(flat('a\n\n---\n\nb')).toBe('<p>a</p><hr><p>b</p>');
    expect(html('```\n<b>\n  x\n```').inner).toContain('<pre><code>&lt;b&gt;\n  x</code></pre>');
    expect(flat('- a\n1. b')).toBe('<ul><li>a</li></ul><ol><li>b</li></ol>');
  });
  it('開き直しても、中身が変わらない', () => {
    for (const md of [
      '## 見出し', 'ただの文', '一行目\n二行目', '# A\n\n本文 **太** *斜* ~~消~~ `code`\n\n- a\n- b\n  - c\n    - d\n\n1. x\n2. y\n\n> 引用 **b**\n>\n> 二つ目\n\n---\n\n[リンク](https://example.com)',
      '\\# 見出しではない', '\\- 一覧ではない', '1\\. 番号ではない', '\\*星\\*', '\\> 引用ではない', '\\[文字](url)', 'a\\\\*b', '```\n- x\n**y**\n```\n\nz', '***両方***', '**太*斜*太**', '7. a\n8. b', '# 窓ぎわの席で、<br>ひと休み。', '\\<br> という文字', '- a<br>b',
    ]) same(md);
  });
  it('今ある文章の HTML を、マークダウンにできる', () => {
    expect(toMd('p', 'a<br>b')).toBe('a\nb');
    expect(toMd('p', 'a<br><br>b')).toBe('a\n\nb');
    expect(toMd('p', '- の記号<br># も')).toBe('\\- の記号\n\\# も');
    expect(toMd('h1', '窓ぎわの席で、<br>ひと休み。')).toBe('# 窓ぎわの席で、<br>ひと休み。');
  });
  it('マークダウンで書き表せない中身は、開かない', () => {
    expect(canMd('a<br><strong>b</strong> <a href="x">c</a>')).toBe(true);
    for (const h of ['<span style="color:red">a</span>', '<img src="a">', '<strong class="x">a</strong>', 'a<sup>2</sup>', 'a<!-- メモ -->']) expect(canMd(h), h).toBe(false);
  });
  it('でたらめに組み合わせても、開き直しで文字が消えない・増えない。知らないタグは出ない', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const bits = ['あ', 'b', ' ', '*', '**', '~~', '`', '[', ']', '(', ')', '\\', '#', '- ', '1. ', '> ', '\n', '\n\n', '<br>', '<b>', '&amp;', '---', '```', '_', '.', '　'];
    for (let k = 0; k < 4000; k++) {
      const md = Array.from({ length: 1 + rnd(12) }, () => bits[rnd(bits.length)]).join('');
      const a = fromMd(md, '', '  ');
      if (!a) continue;
      const back = toMd(a.tag, a.inner);
      const b = fromMd(back, '', '  ');
      const words = (x: { inner: string } | null) => (x?.inner ?? '').replace(/<[^>]*>/g, '').replace(/[\s\u3000]+/g, '');
      expect(words(b), JSON.stringify({ md, html: a, back })).toBe(words(a));
      expect(a.inner).not.toMatch(/<(?!\/?(?:h[1-6]|p|ul|ol|li|blockquote|hr|pre|code|strong|em|s|a|br)\b)/);
    }
  });
});
