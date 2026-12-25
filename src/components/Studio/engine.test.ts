// @vitest-environment jsdom
// 起動したときのエディター（K-16）：何も選んでいなければ新しい PageEdit。以前のエディターを選んだ人の設定は守る
import { beforeEach, describe, expect, it } from 'vitest';
import { loadPrefs, savePrefs } from '../../store/docStorage';
import { openOldEditorOnce, studioByDefault, switchEngine, useEngine } from './engine';

beforeEach(() => localStorage.clear());

describe('起動したときのエディター', () => {
  it('初めて開いたとき（選んでいないとき）は新しい PageEdit', () => {
    expect(studioByDefault()).toBe(true);
  });
  it('以前のエディターをはっきり選んだ人は、以前のエディター', () => {
    savePrefs({ enabled: false });
    expect(studioByDefault()).toBe(false);
    savePrefs({ enabled: true });
    expect(studioByDefault()).toBe(true);
  });
  it('切り替えると覚える。旧 .vpe を開くための一時的な切り替えは覚えない', () => {
    switchEngine(false);
    expect(loadPrefs().enabled).toBe(false);
    switchEngine(true);
    openOldEditorOnce();
    expect(useEngine.getState().studio).toBe(false);
    expect(loadPrefs().enabled).toBe(true);
    expect(studioByDefault()).toBe(true);
  });
});
