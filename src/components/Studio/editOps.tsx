// 編集の操作で共通に使うもの（UX-03 で上部固定ツールバーをやめ、右のパネル・左の帯・ショートカットから使う）
import { useMemo } from 'react';
import { assetUrlFor, editScope } from '../../doc/assetUrls';
import { codeLayoutOf, pageDoc, useStudio } from '../../store/studio';
import { toast } from '../common/Toast';
import { align, zorder } from './Free/freeOps';
import { imageAssets, type ImageSource } from './imageOps';
import { isComposing } from './StudioCanvas';
import { setStyleValue, styleChangesHtml } from './styleOps';
import { MenuItem } from './Toolbar/parts';
import t from './Toolbar/Toolbar.module.css';

const st = () => useStudio.getState();

export const ALIGN_ITEMS: { id: Parameters<typeof align>[0]; label: string }[] = [
  { id: 'left', label: '左' },
  { id: 'hcenter', label: '左右の中央' },
  { id: 'right', label: '右' },
  { id: 'top', label: '上' },
  { id: 'vcenter', label: '上下の中央' },
  { id: 'bottom', label: '下' },
];
export const Z_ITEMS: { id: Parameters<typeof zorder>[0]; label: string }[] = [
  { id: 'front', label: 'いちばん手前' },
  { id: 'forward', label: '1つ手前' },
  { id: 'backward', label: '1つ奥' },
  { id: 'back', label: 'いちばん奥' },
];
// よく使う色（サイトの色のあとに出す）
export const PRESET = ['#1d1b29', '#5f5b72', '#ffffff', '#4338ca', '#c2410c', '#1d9e75', '#b42318', '#e39b2d'];
export const PRESET_NAME: Record<string, string> = { '#1d1b29': '黒', '#5f5b72': '灰色', '#ffffff': '白', '#4338ca': 'あい色', '#c2410c': 'だいだい', '#1d9e75': '緑', '#b42318': '赤', '#e39b2d': '黄色' };

// コードを開く・閉じる。要素を選んでいれば、その要素の行から開く（T-02：「コードで見る」をまとめた）
// smart：開いているときに押すと、カーソルが選んだ要素の外ならその行へ移り、中なら閉じる（左の帯の「コード」）
export function toggleCode(smart = false) {
  const s = st();
  const hidden = codeLayoutOf(s).mode === 'tab' && (s.rightTab !== 'code' || !s.rightOpen);
  const n = s.selected[0] ? pageDoc(s)?.byPath.get(s.selected[0]) : null;
  const node = n && n.tag !== 'body' && !n.implied ? n : null;
  if (s.codeOpen && !hidden) {
    const inside = node && s.cursor?.file === s.page && s.cursor.offset >= node.start && s.cursor.offset <= node.end;
    if (smart && node && !inside) return s.openFile(s.page, node.start);
    return s.closeCode();
  }
  s.openCode();
  if (node) s.openFile(s.page, node.start);
}

// 文字の見た目を書く。文字の編集中は、変換中でなく、CSS だけで書けるときだけ（編集中の文字を消さない。T-04）
export function applyStyle(path: string, prop: string, value: string, key?: string) {
  const s = st();
  if (s.editingText) {
    if (isComposing()) return toast.info('変換中の文字を確定してから、もう一度押してください');
    if (styleChangesHtml(path, prop, value)) return toast.warn('この見た目は HTML にも書く必要があるため、文字の書き換え中は変えられません。書き換えを終えてから押してください');
  }
  setStyleValue(path, prop, value, key ? { key } : {});
}

// 画像を選ぶ（差し替え・背景）：パソコンから、またはこのサイトの画像置き場から
export function ImagePick({ onChoose, onRemove, close }: { onChoose(src: ImageSource | null): void; onRemove?: () => void; close(): void }) {
  const project = useStudio((s) => s.project);
  const list = imageAssets();
  const url = useMemo(() => assetUrlFor(project?.assets ?? {}, editScope(project?.id ?? '')), [project?.assets, project?.id]);
  return (
    <>
      <MenuItem label="パソコンから選ぶ…" onClick={() => { close(); onChoose(null); }} />
      {list.length > 0 && <h5>画像置き場から</h5>}
      <div className={t.thumbs}>
        {list.map((a) => (
          <button key={a} type="button" className={t.thumb} onClick={() => { close(); onChoose(a); }} title={a}>
            <img src={url(a) ?? ''} alt={a} />
          </button>
        ))}
      </div>
      {onRemove && (
        <>
          <hr />
          <MenuItem label="背景の画像を外す" onClick={() => { close(); onRemove(); }} />
        </>
      )}
    </>
  );
}
