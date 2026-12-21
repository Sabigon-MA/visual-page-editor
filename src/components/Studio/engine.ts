// 新しい編集基盤（設計書 v1.1）と、以前のエディターのどちらを使うか。選んだ方をブラウザに覚えておく
import { create } from 'zustand';
import { loadPrefs, savePrefs } from '../../store/docStorage';

export const useEngine = create<{ studio: boolean }>()(() => ({ studio: !!loadPrefs().enabled }));

export function switchEngine(studio: boolean) {
  savePrefs({ enabled: studio });
  useEngine.setState({ studio });
}
