import { describe, expect, it } from 'vitest';
import { hasFixedHeight } from './resizeMode';

describe('大きさを変えたときの、高さの決まり方', () => {
  const css = '.pe-box1 { grid-row: a / b; height: 160px; align-self: start; }\n.pe-text1 { grid-row: a / b; margin: 0; align-self: start; }\n.pe-area1 { min-height: 520px; }\n.pe-line1 { line-height: 20px; }';
  it('高さが数字で書いてあるものだけ、高さを変えられるものとして扱う', () => {
    expect(hasFixedHeight(['card', 'pe-box1'], css)).toBe(true);
    for (const c of ['pe-text1', 'pe-area1', 'pe-line1', 'pe-none', 'card']) expect(hasFixedHeight([c], css), c).toBe(false);
  });
});
