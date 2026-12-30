// 右のパネル（変える）の操作の部品と、選んだものの情報
import { useEffect, useState } from 'react';
import { pageDoc, useStudio } from '../../../store/studio';
import { copySelected, duplicateSelected, hasClip, pasteElement } from '../actions';
import { traceOf, useFrame } from '../bridge';
import { applyStyle, PRESET, PRESET_NAME } from '../editOps';
import { areaElOf, clearFreeClip, copyFree, duplicateFree, frameDoc, hasFreeClip, isAreaEl, isFreeEl, pasteFree } from '../Free/freeOps';
import { setStyleValues } from '../imageOps';
import { themeVars } from '../StyleTrace';
import { arrangeState, barKind, editState, FONT_SIZES, hexOf, type BarKind } from '../Toolbar/toolbarModel';
import { colorName, STATE_WORD, TERM } from '../words';
import c from './Change.module.css';

const st = () => useStudio.getState();

export function useSel() {
  const selected = useStudio((s) => s.selected);
  const editing = useStudio((s) => s.editingText);
  const cropping = useStudio((s) => s.cropping);
  const styleState = useStudio((s) => s.styleState);
  useStudio((s) => s.project);
  useStudio((s) => s.viewWidth);
  useFrame((f) => f.tick);
  const doc = frameDoc();
  const els = selected.map((p) => doc?.querySelector(`[data-pe="${p}"]`)).filter((e): e is Element => !!e);
  const node = selected[0] ? pageDoc(st())?.byPath.get(selected[0]) ?? null : null;
  const one = selected.length === 1 ? els[0] ?? null : null;
  const allFree = els.length > 0 && els.length === selected.length && els.every((e) => isFreeEl(e) && areaElOf(e) === areaElOf(els[0]));
  const kind: BarKind = barKind({ count: selected.length, editing: !!editing, cropping: !!cropping, body: selected.length === 1 && node?.tag === 'body', area: !!one && isAreaEl(one), allFree });
  const el = els[0] ?? null;
  const cs = el ? el.ownerDocument.defaultView!.getComputedStyle(el) : null;
  const path = (kind === 'edit' ? editing : selected[0]) ?? '';
  const trace = path && styleState !== 'default' ? traceOf(path, styleState)?.trace ?? null : null;
  // 今の見た目の値。「マウスを乗せたとき」などを選んでいるときは、その間の値（書いていなければ、ふだんの値）
  const look = (prop: string): string => {
    if (!cs) return '';
    const d = trace?.props.get(prop)?.find((x) => x.status === 'applied');
    if (d && el) return resolveValue(el, d.value) || cs.getPropertyValue(prop);
    return cs.getPropertyValue(prop);
  };
  return { selected, kind, node, el, cs, look, styleState, editing: !!editing, cropping, path, free: allFree, arrange: arrangeState(kind, selected.length), ed: editState(kind, hasFreeClip() || hasClip()) };
}
export type Sel = ReturnType<typeof useSel>;

// var(--x)・色の名前・短い書き方を、画面で使える値にする
function resolveValue(el: Element, v: string): string {
  const m = /^var\((--[\w-]+)\s*(?:,\s*([^)]*))?\)$/.exec(v.trim());
  const win = el.ownerDocument.defaultView;
  if (m && win) v = win.getComputedStyle(el).getPropertyValue(m[1]).trim() || m[2] || '';
  if (!v) return '';
  const ctx = el.ownerDocument.createElement('canvas').getContext('2d');
  if (ctx && !/^-?\d/.test(v)) {
    ctx.fillStyle = '#010203';
    ctx.fillStyle = v;
    if (ctx.fillStyle !== '#010203' || v === '#010203') return ctx.fillStyle;
  }
  return v;
}

export const doDup = () => {
  if (!duplicateFree()) duplicateSelected();
};
export const doCopy = () => {
  if (!copyFree()) {
    clearFreeClip();
    copySelected();
  }
  useFrame.setState({ tick: useFrame.getState().tick + 1 }); // 「貼り付け」が使えるようになったことを出す
};
export const doPaste = () => {
  if (hasFreeClip() && pasteFree()) return;
  pasteElement();
};

const px = (v: string) => Math.round((parseFloat(v) || 0) * 10) / 10;

// 数字：− と ＋ で変える。文字の大きさは、よく使う大きさへ 1 段ずつ動く
export function Num({ sel, prop, label, tip, steps, by = 4, min = 0, now }: { sel: Sel; prop: string; label: string; tip: string; steps?: number[]; by?: number; min?: number; now?: number }) {
  const cur = now ?? px(sel.look(prop) || '0');
  const [v, setV] = useState(String(cur));
  useEffect(() => setV(String(cur)), [cur, sel.path]);
  const put = (n: number, key?: string) => applyStyle(sel.path, prop, `${Math.max(min, Math.round(n * 10) / 10)}px`, key);
  const step = (dir: 1 | -1) => {
    if (!steps) return put(cur + dir * by, `num:${prop}:${sel.path}`);
    const next = dir > 0 ? steps.find((s) => s > cur) ?? cur + 8 : [...steps].reverse().find((s) => s < cur) ?? cur - 1;
    put(next, `num:${prop}:${sel.path}`);
  };
  return (
    <span className={c.num} title={tip}>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => step(-1)} aria-label={`${label}を小さくする`} title={`${label}を小さくする`}>−</button>
      <input
        value={v}
        inputMode="decimal"
        aria-label={`${label}（px）`}
        onChange={(e) => setV(e.target.value)}
        onBlur={() => {
          const n = parseFloat(v);
          if (Number.isFinite(n) && n !== cur) put(n);
          else setV(String(cur));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          else if (e.key === 'Escape') {
            e.stopPropagation();
            setV(String(cur));
          }
        }}
      />
      <small>px</small>
      <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => step(1)} aria-label={`${label}を大きくする`} title={`${label}を大きくする`}>＋</button>
    </span>
  );
}
export const FontSize = ({ sel }: { sel: Sel }) => <Num sel={sel} prop="font-size" label="文字の大きさ" tip="文字の大きさ：＋と−で変えるか、数字を入れて Enter。この文字全体に効きます" steps={FONT_SIZES} min={1} />;

// いくつかの中から 1 つを選ぶ。wrap：入りきらないときは折り返す（長い名前のとき）
export function Seg({ label, options, value, onPick, wrap }: { label: string; options: { v: string; label: string; tip?: string }[]; value: string; onPick(v: string): void; wrap?: boolean }) {
  return (
    <span className={wrap ? `${c.seg} ${c.segWrap}` : c.seg} role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} title={o.tip ?? `${label}：${o.label}にします`} onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(o.v)}>
          {o.label}
        </button>
      ))}
    </span>
  );
}

// 色：サイトの色 → よく使う色 → ほかの色
export function Colors({ sel, prop, label, none }: { sel: Sel; prop: 'color' | 'background-color'; label: string; none?: boolean }) {
  const raw = sel.look(prop);
  const clear = /, 0\)$/.test(raw) || raw === 'transparent';
  const now = clear ? '' : hexOf(raw) ?? '';
  const put = (v: string, key?: string) => {
    if (prop === 'color') return applyStyle(sel.path, prop, v, key);
    // background でまとめて書いてあるときも、色だけを替えられるようにする
    setStyleValues(sel.path, [['background-color', v]], { key: key ?? `bg:${Date.now()}` });
  };
  const vars = themeVars();
  const hexes = vars.map((v) => hexOf(v.value) ?? v.value.toLowerCase());
  const seen = new Set(hexes);
  return (
    <span className={c.colors} role="group" aria-label={label}>
      {none && <button type="button" className={c.none} aria-pressed={clear} title={`なし（透明）：${label}をなくして、後ろが透けて見えるようにします`} aria-label="なし（透明）" onMouseDown={(e) => e.preventDefault()} onClick={() => put('transparent')} />}
      {vars.map((v, n) => (
        <button key={v.name} type="button" data-site style={{ background: v.value }} aria-pressed={now === hexes[n]} title={`${TERM.theme}「${colorName(v.name)}」：左の「${TERM.theme}」で変えると、ここも一緒に変わります`} aria-label={`${TERM.theme} ${colorName(v.name)}`} onMouseDown={(e) => e.preventDefault()} onClick={() => put(`var(${v.name})`)} />
      ))}
      {PRESET.filter((x) => !seen.has(x)).map((x) => (
        <button key={x} type="button" style={{ background: x }} aria-pressed={now === x} title={`${PRESET_NAME[x] ?? x}：${label}を${PRESET_NAME[x] ?? x}にします`} aria-label={PRESET_NAME[x] ?? x} onMouseDown={(e) => e.preventDefault()} onClick={() => put(x)} />
      ))}
      <label className={c.pick} title={sel.editing ? 'ほかの色：文字の書き換え中は、左の色から選べます（色を選ぶ画面を開くと、書き換えが終わるため）' : 'ほかの色：好きな色を選びます'} data-off={sel.editing || undefined}>
        <input type="color" value={now || '#ffffff'} disabled={sel.editing} onChange={(e) => put(e.target.value, `pick:${prop}:${sel.path}`)} aria-label="ほかの色" />
        ＋
      </label>
    </span>
  );
}

export const BOLD = [{ v: '400', label: 'ふつう' }, { v: '700', label: '太い' }];
export const LINE = [{ v: '1.3', label: 'せまい' }, { v: '1.7', label: 'ふつう' }, { v: '2.1', label: 'ゆったり' }];
export const nearLine = (sel: Sel) => {
  const r = parseFloat(sel.look('line-height')) / parseFloat(sel.look('font-size') || '16');
  return Number.isFinite(r) ? (r < 1.5 ? '1.3' : r < 1.9 ? '1.7' : '2.1') : '';
};
export const SHADOW = [{ v: 'none', label: 'なし' }, { v: '0 2px 8px rgba(0, 0, 0, 0.12)', label: '弱い' }, { v: '0 10px 28px rgba(0, 0, 0, 0.22)', label: '強い' }];
export const nearShadow = (sel: Sel) => {
  const v = sel.look('box-shadow');
  return !v || v === 'none' || /inset/.test(v) ? SHADOW[0].v : /28px/.test(v) ? SHADOW[2].v : SHADOW[1].v;
};
export const BORDER = [{ v: 'none', label: 'なし' }, { v: '1px solid #c9c4bb', label: '細い' }, { v: '3px solid #1d1b29', label: '太い' }];
export const nearBorder = (sel: Sel) => {
  const w = sel.look('border-top-style') === 'none' ? 0 : parseFloat(sel.look('border-top-width') || '0');
  return !w ? BORDER[0].v : w < 2 ? BORDER[1].v : BORDER[2].v;
};
export const alignValue = (sel: Sel) => {
  const a = sel.look('text-align') || 'left';
  return a === 'start' ? 'left' : a === 'end' ? 'right' : a;
};
export const stateTip = (id: string) => (id === 'default' ? 'ふだん：何もしていないときの見た目です' : `${STATE_WORD[id]}：この間だけの見た目を決めます。「${TERM.test}」で確かめられます`);
