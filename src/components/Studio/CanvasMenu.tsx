// ページの上の右クリックメニュー（UX-04）：選んだものにできることを、その場で選べる（PowerPoint と同じ操作）
// ページの上の「押したら」の印も、ここで描く。どちらも画面の表示だけで、制作物（HTML / CSS）には入らない
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { canPress, isButtonLook, pressOf } from '../../doc/press';
import { pageDoc, useStudio } from '../../store/studio';
import { Icon } from '../common/Fields';
import { ICONS } from '../Shell/icons';
import { deleteSelected } from './actions';
import { doCopy, doDup, doPaste, useSel } from './Change/controls';
import { askPress, PressIcon } from './Change/PressCard';
import { Z_ITEMS } from './editOps';
import { zorder } from './Free/freeOps';
import { replaceImage } from './imageOps';
import { startCrop } from './ImageTools';
import { startTextEditAt, textEditable } from './StudioCanvas';
import { TB_ICON } from './Toolbar/parts';
import { PRESS } from './words';
import m from './CanvasMenu.module.css';

export const useCanvasMenu = create<{ at: { x: number; y: number } | null }>()(() => ({ at: null }));
export const closeCanvasMenu = () => useCanvasMenu.getState().at && useCanvasMenu.setState({ at: null });

export function CanvasMenu() {
  const at = useCanvasMenu((s) => s.at);
  return at ? createPortal(<Menu at={at} />, document.body) : null;
}

function Menu({ at }: { at: { x: number; y: number } }) {
  const sel = useSel();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: at.x, top: at.y });
  useLayoutEffect(() => {
    const el = ref.current!;
    setPos({ left: Math.max(6, Math.min(at.x, window.innerWidth - el.offsetWidth - 6)), top: Math.max(6, Math.min(at.y, window.innerHeight - el.offsetHeight - 6)) });
    el.querySelector<HTMLElement>('button:not([aria-disabled])')?.focus({ preventScroll: true });
  }, [at]);
  useEffect(() => {
    const outside = (e: Event) => !ref.current?.contains(e.target as Node) && closeCanvasMenu();
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Tab') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeCanvasMenu();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        const all = [...ref.current!.querySelectorAll<HTMLElement>('button:not([aria-disabled])')];
        const i = all.indexOf(document.activeElement as HTMLElement);
        all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus();
      }
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('wheel', outside, true);
    window.addEventListener('resize', closeCanvasMenu);
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('wheel', outside, true);
      window.removeEventListener('resize', closeCanvasMenu);
      window.removeEventListener('keydown', key, true);
    };
  }, []);
  const { node, el, path, selected } = sel;
  const one = selected.length === 1 && node && node.tag !== 'body' ? node : null;
  const item = (icon: string, label: string, run: () => void, keys = '', off: string | null = null, danger = false) => (
    <button key={label} type="button" role="menuitem" aria-disabled={!!off || undefined} title={off ? `使えません：${off}` : undefined} data-danger={danger || undefined} onClick={() => { if (off) return; closeCanvasMenu(); run(); }}>
      <Icon path={icon} size={15} />
      <span>{label}</span>
      {keys && <kbd>{keys}</kbd>}
    </button>
  );
  return (
    <div ref={ref} className={m.menu} role="menu" aria-label="選んだものにできること" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {one && el && textEditable(el) && item(TB_ICON.edit, '文字を書き換える', () => startTextEditAt(path), 'ダブルクリック')}
      {canPress(one) && item(TB_ICON.link, PRESS.menu, askPress)}
      {one?.tag === 'img' && item(TB_ICON.image, '別の画像に替える…', () => void replaceImage(path, null))}
      {one?.tag === 'img' && item(TB_ICON.crop, '切り抜く', () => startCrop(path))}
      {one && ((el && textEditable(el)) || canPress(one) || one.tag === 'img') && <hr />}
      {item(ICONS.copy, 'コピー', doCopy, 'Ctrl + C', sel.ed.copy)}
      {item(ICONS.paste, '貼り付け', doPaste, 'Ctrl + V', sel.ed.paste)}
      {item(ICONS.duplicate, '複製', doDup, 'Ctrl + D', sel.ed.dup)}
      {sel.free && !sel.arrange.z && (
        <>
          <hr />
          {Z_ITEMS.filter((z) => z.id === 'front' || z.id === 'back').map((z) => item(TB_ICON.z, `${z.label}へ`, () => zorder(z.id)))}
        </>
      )}
      <hr />
      {item(ICONS.delete, '削除', deleteSelected, 'Delete', sel.ed.del, true)}
    </div>
  );
}

// 「押したら」の印：選んだボタンの下に、押すとどうなるかを出す。まだ決まっていないボタンには、選んでいなくても「？」を付ける
type Rect = { left: number; top: number; width: number; height: number };
export function PressMarks({ doc, sz, rectOf, hover }: { doc: Document | null; sz: (b: { x: number; y: number; w: number; h: number }) => Rect; rectOf: (el: Element) => { x: number; y: number; w: number; h: number }; hover: string | null }) {
  const project = useStudio((s) => s.project);
  const page = useStudio((s) => s.page);
  const selected = useStudio((s) => s.selected);
  const editing = useStudio((s) => s.editingText);
  if (!doc || !project || editing) return null;
  const tree = pageDoc(useStudio.getState());
  if (!tree) return null;
  return (
    <>
      {tree.all.filter(canPress).map((n) => {
        const on = selected.length === 1 && selected[0] === n.path;
        const p = pressOf(n, project, page, tree);
        const todo = p.kind === 'none';
        if (!on && !(hover === n.path) && !(todo && isButtonLook(n))) return null;
        const el = doc.querySelector(`[data-pe="${n.path}"]`);
        if (!el) return null;
        const b = rectOf(el);
        if (!b.w || !b.h) return null;
        const r = sz(b);
        if (on || (hover === n.path && !todo))
          return (
            <button key={n.path} type="button" className={m.tag} data-todo={todo || p.broken || undefined} data-quiet={!on || undefined} tabIndex={on ? 0 : -1} style={{ left: r.left, top: r.top + r.height + (on ? 9 : 5) }} onClick={askPress} title={`${PRESS.menu}：右のパネルで選べます`}>
              {todo ? <i aria-hidden>？</i> : <PressIcon kind={p.kind} />}
              {todo ? '押したら、どうする？' : p.label}
            </button>
          );
        return (
          <button key={n.path} type="button" className={m.dot} tabIndex={-1} style={{ left: r.left + r.width, top: r.top }} onClick={() => { useStudio.getState().select([n.path]); askPress(); }} title="動きが未定：このボタンは、押したときの動きがまだ決まっていません。押すと決められます" aria-label="押したときの動きを決める">
            ？
          </button>
        );
      })}
    </>
  );
}
