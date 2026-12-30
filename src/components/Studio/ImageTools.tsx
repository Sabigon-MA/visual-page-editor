// 画像の近くでの編集（設計書 IM-08〜11・IM-14）
// - 大きさ：右下のつまみをドラッグ（縦横比はそのまま。Shift を押すと枠だけ変えて、はみ出す分を切り抜く）
// - 切り抜き：表示枠の比率と、元の画像のどこを見せるか（object-fit: cover と object-position）を決める。
//   調整中は画面の中だけで仮に表示し、「完了」で1回の操作として CSS に書く。Esc（キャンセル）で調整前に戻す。
//   元の画像ファイルは変えない。選んでいる画面幅（PC・タブレット・スマホ）の範囲にだけ書く。
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { coverBox, dragPosition, focusPosition, formatPosition, parsePosition, ratioId, ratioNumber, RATIOS } from '../../doc/images';
import { DEVICE_LABEL, DEVICE_MEDIA, DEVICE_RANGE, DEVICE_WIDTH, deviceOf, useStudio, type Device } from '../../store/studio';
import { toast } from '../common/Toast';
import { traceOf, useFrame } from './bridge';
import { setFreeImageRatio } from './Free/freeOps';
import { resettable, resetStyles, setOriginalRatio, setStyleValues } from './imageOps';
import css from './Canvas.module.css';
import { MenuItem, TB_ICON, TbBtn, TbMenu, type CtxItem } from './Toolbar/parts';
import tb from './Toolbar/Toolbar.module.css';

const CROP_PROPS = ['aspect-ratio', 'object-fit', 'object-position'];

interface CropState {
  path: string | null;
  ratio: string | null; // 表示枠の比率（null は元の画像の比率＝切り抜かない）
  pos: [number, number]; // 見せる位置（%）
  start: { ratio: string | null; pos: [number, number] }; // 調整を始めたときの値
  style: string | null; // 要素の元の style 属性（仮の表示を戻すため）
  fixedHeight: boolean; // CSS で高さが決まっている（比率を効かせるには auto にする）
  set(p: Partial<CropState>): void;
}

export const useCrop = create<CropState>()((set) => ({
  path: null,
  ratio: null,
  pos: [50, 50],
  start: { ratio: null, pos: [50, 50] },
  style: null,
  fixedHeight: false,
  set: (p) => set(p),
}));

const elOf = (path: string) => useFrame.getState().doc?.querySelector<HTMLImageElement>(`[data-pe="${path}"]`) ?? null;

// 仮の表示（要素の style に直接書く。ファイルは変えない）
function preview() {
  const c = useCrop.getState();
  const el = c.path ? elOf(c.path) : null;
  if (!el) return;
  if (c.style === null) el.removeAttribute('style');
  else el.setAttribute('style', c.style);
  if (c.ratio) {
    el.style.aspectRatio = c.ratio;
    el.style.objectFit = 'cover';
    el.style.objectPosition = formatPosition(c.pos[0], c.pos[1]);
    if (c.fixedHeight) el.style.height = 'auto';
  } else {
    // 確定したときと同じ見え方にする（比率・高さを auto に。共通の定義で決まっていても打ち消す）
    el.style.aspectRatio = 'auto';
    el.style.objectFit = 'fill';
    el.style.height = 'auto';
  }
  useStudio.getState().bumpLayout();
}

// 切り抜きの仮の表示を片づける（ほかの要素を選んだ・ページを替えたとき）
export function dropCrop() {
  if (useCrop.getState().path) restore();
}

function restore() {
  const c = useCrop.getState();
  const el = c.path ? elOf(c.path) : null;
  if (el) {
    if (c.style === null) el.removeAttribute('style');
    else el.setAttribute('style', c.style);
  }
  useCrop.getState().set({ path: null });
  useStudio.getState().bumpLayout();
}

// 切り抜きを始める（今の見え方から）
export function startCrop(path: string) {
  const el = elOf(path);
  if (!el || el.tagName !== 'IMG') return;
  if (!el.naturalWidth) {
    toast.warn('画像を読み込めていないため、切り抜けません');
    return;
  }
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const t = traceOf(path, useStudio.getState().styleState);
  const heightSet = !!t?.trace.props.get('height')?.some((d) => d.status === 'applied' && d.value !== 'auto');
  const r = el.getBoundingClientRect();
  let ratio: string | null = null;
  if (cs.objectFit === 'cover') {
    const ar = cs.aspectRatio.replace(/^auto\s*/, '');
    ratio = ratioNumber(ar) && !heightSet ? ar : `${Math.round(r.width)} / ${Math.round(r.height)}`;
  }
  const box = coverBox(r.width, r.height, el.naturalWidth, el.naturalHeight, 50, 50);
  const pos = parsePosition(cs.objectPosition, box.slackX, box.slackY);
  useCrop.getState().set({ path, ratio, pos, start: { ratio, pos }, style: el.getAttribute('style'), fixedHeight: heightSet });
  useStudio.getState().set({ cropping: path });
}

export function cancelCrop() {
  restore();
  useStudio.getState().set({ cropping: null });
}

const dirty = () => {
  const c = useCrop.getState();
  return c.ratio !== c.start.ratio || c.pos[0] !== c.start.pos[0] || c.pos[1] !== c.start.pos[1];
};

// 確定：1回の操作として CSS に書く（IM-14）
export function commitCrop() {
  const c = useCrop.getState();
  const path = c.path;
  if (!path) return;
  const changed = dirty();
  restore();
  useStudio.getState().set({ cropping: null });
  if (!changed) return;
  const key = `crop:${Date.now()}`;
  // 自由配置の画像：比率は枠の形として配置に書き、見せる位置だけを style.css に書く
  if (setFreeImageRatio(path, c.ratio, key)) {
    if (c.ratio) setStyleValues(path, [['object-position', formatPosition(c.pos[0], c.pos[1])]], { key });
    return;
  }
  if (!c.ratio) {
    setOriginalRatio(path);
    return;
  }
  const entries: [string, string][] = [
    ['aspect-ratio', c.ratio],
    ['object-fit', 'cover'],
    ['object-position', formatPosition(c.pos[0], c.pos[1])],
  ];
  if (c.fixedHeight) entries.push(['height', 'auto']);
  setStyleValues(path, entries, { key });
}

// 画面幅を切り替える（調整中の分は、今の幅の範囲に確定してから）。
// 切り替えている間も切り抜きは続けたまま（操作バーと対象の画像を見失わない）
function switchDevice(d: Device) {
  const c = useCrop.getState();
  const path = c.path;
  if (!path) return;
  const from = deviceOf(useStudio.getState().viewWidth);
  if (from === d) return;
  const had = dirty();
  if (had) commitCrop();
  else restore();
  useStudio.getState().set({ cropping: path });
  if (had) toast.ok(`${DEVICE_LABEL[from]}の調整を確定して、${DEVICE_LABEL[d]}に切り替えました`);
  useStudio.getState().setLayout({ viewWidth: DEVICE_WIDTH[d] });
  restartCrop(path, 0);
}

// 表示が新しい幅になって、画像が読み込めてから、その幅の見え方で始め直す
function restartCrop(path: string, tries: number) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (useStudio.getState().cropping !== path || useCrop.getState().path) return;
    const el = elOf(path);
    if (el && el.complete && el.naturalWidth) return startCrop(path);
    if (tries < 40) return restartCrop(path, tries + 1);
    useStudio.getState().set({ cropping: null });
    toast.warn('画像を読み込めなかったため、切り抜きを終えました');
  }));
}

// 画面幅ごとに、この画像の個別の調整があるか
function overrides(path: string): Record<Device, boolean> {
  const t = traceOf(path, useStudio.getState().styleState);
  const out: Record<Device, boolean> = { pc: false, tablet: false, sp: false };
  const norm = (m: string | null) => (m ?? '').replace(/\s+/g, ' ').trim();
  for (const p of CROP_PROPS) {
    for (const d of t?.trace.props.get(p) ?? []) {
      for (const dev of ['tablet', 'sp'] as Device[]) if (d.media && norm(d.media) === norm(DEVICE_MEDIA[dev])) out[dev] = true;
    }
  }
  return out;
}

// --- 枠の上に重ねる部品 ---

interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

// 切り抜き中：元の画像全体をうすく、表示する範囲をはっきり示す（IM-10）。ドラッグで見せる位置を動かす
export function CropOverlay({ el, rect, zoom }: { el: HTMLImageElement; rect: Rect; zoom: number }) {
  const ratio = useCrop((c) => c.ratio);
  const pos = useCrop((c) => c.pos);
  const set = useCrop((c) => c.set);
  const frameW = rect.width / zoom;
  const frameH = rect.height / zoom;
  const box = coverBox(frameW, frameH, el.naturalWidth, el.naturalHeight, pos[0], pos[1]);
  const onDown = (e: React.PointerEvent) => {
    if (!ratio) return;
    e.preventDefault();
    (e.target as Element).setPointerCapture(e.pointerId);
    const fr = (e.currentTarget as Element).getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const start = pos;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / zoom;
      const dy = (ev.clientY - y0) / zoom;
      if (Math.hypot(dx, dy) > 3) moved = true;
      if (!moved) return;
      set({ pos: dragPosition(start, dx, dy, box) });
      preview();
    };
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (moved) return;
      // クリックした所を中心にする（被写体の中心を指定 IM-11）
      set({ pos: focusPosition((ev.clientX - fr.left) / zoom, (ev.clientY - fr.top) / zoom, box, frameW, frameH) });
      preview();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  const canMove = ratio && (box.slackX > 0.5 || box.slackY > 0.5);
  return (
    <div className={css.crop} style={rect}>
      {ratio && (
        <img
          className={css.cropGhost}
          src={el.currentSrc || el.src}
          alt=""
          style={{ left: box.x * zoom, top: box.y * zoom, width: box.w * zoom, height: box.h * zoom }}
          draggable={false}
        />
      )}
      <div className={css.cropFrame} onPointerDown={onDown} data-move={canMove || undefined} title={canMove ? 'ドラッグで見せる位置を動かす・クリックでそこを中心にする' : undefined}>
        <span className={css.cropGrid} />
        {ratio && <span className={css.cropFocus} style={{ left: `${pos[0]}%`, top: `${pos[1]}%` }} />}
      </div>
    </div>
  );
}

// 切り抜きが効く画面の大きさ（タブレットの設定は、スマホにも効く。UX-03）
const EFFECT: Record<Device, string> = { pc: 'すべての画面', tablet: 'タブレットとスマホ', sp: 'スマホだけ' };

// 切り抜きの操作（上部固定ツールバーに出す。UX-02.3-02）：比率・見せる位置・効く画面・消す・キャンセル・完了
export function useCropItems(path: string | null): CtxItem[] {
  const ratio = useCrop((c) => c.ratio);
  const pos = useCrop((c) => c.pos);
  const set = useCrop((c) => c.set);
  const viewWidth = useStudio((s) => s.viewWidth);
  useFrame((f) => f.tick);
  if (!path) return [];
  const device = deviceOf(viewWidth);
  const ov = overrides(path);
  const current = ratioId(ratio);
  const setRatio = (v: string | null) => {
    set({ ratio: v });
    preview();
  };
  const center = () => {
    set({ pos: [50, 50] });
    preview();
  };
  const canReset = CROP_PROPS.some((p) => resettable(path, p));
  const where = device === 'pc' ? 'PC で決めた切り抜きは、タブレット・スマホにも効きます（それぞれの画面で決め直せます）' : `${EFFECT[device]}（${device === 'tablet' ? '〜1023px' : DEVICE_RANGE[device]}）にだけ効きます。PC の見え方と元の画像は変わりません`;
  // 数字だけの比率（自由配置の画像の枠の形など）は、言葉で見せる（UX-03）
  const img = elOf(path);
  const natural = img && img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : null;
  const n = ratioNumber(ratio);
  const ratioLabel =
    RATIOS.find((r) => r.id === current)?.label ??
    (!n ? '元の比率' : natural && Math.abs(n / natural - 1) < 0.02 ? '元の比率' : `いまの枠の形（${n > 1.05 ? '横長' : n < 0.95 ? '縦長' : '正方形に近い'}）`);
  const ratioMenu = (close: () => void) => (
    <>
      <h5>縦横比（表示枠の縦横。はみ出す分を隠す）</h5>
      {RATIOS.map((r) => (
        <MenuItem key={r.id} label={r.label} pressed={current === r.id} note={r.value ? undefined : '切り抜かない'} onClick={() => { close(); setRatio(r.value); }} />
      ))}
      <hr />
      <MenuItem label="見せる位置を中央に戻す" off={ratio ? null : '縦横比を選ぶと動かせます'} onClick={() => { close(); center(); }} />
    </>
  );
  const devMenu = (close: () => void) => (
    <>
      <h5>効く画面（{where}）</h5>
      {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
        <MenuItem key={d} label={`${EFFECT[d]}に効かせる`} pressed={device === d} note={`${DEVICE_LABEL[d]}の見え方で調整${ov[d] ? '・この画面だけの調整あり' : ''}`} onClick={() => { close(); switchDevice(d); }} />
      ))}
    </>
  );
  const resetLabel = device === 'pc' ? '切り抜きを消す' : `${DEVICE_LABEL[device]}の調整を消す`;
  const reset = () => {
    cancelCrop();
    resetStyles(path, CROP_PROPS);
  };
  return [
    { key: 'ratio', pr: 1, el: <TbMenu id="crop-ratio" icon={TB_ICON.ratio} label={`縦横比：${ratioLabel}`} title="縦横比：表示枠の縦横の比率です（はみ出す分を隠します）">{ratioMenu}</TbMenu>, more: ratioMenu },
    { key: 'dev', pr: 2, el: <TbMenu id="crop-dev" icon={TB_ICON.device} label={`効く画面：${EFFECT[device]}`} title={`効く画面：${where}`}>{devMenu}</TbMenu>, more: devMenu },
    ...(canReset ? [{ key: 'reset', pr: 3, el: <TbBtn icon={TB_ICON.crop} label={resetLabel} title="この画面で決めた切り抜きの設定を消します" onClick={reset} />, more: (close: () => void) => <MenuItem label={resetLabel} onClick={() => { close(); reset(); }} /> }] : []),
    { key: 'note', pr: 0, shrink: true, el: <span className={tb.note}>{ratio ? `見せる位置：横 ${Math.round(pos[0])}%・縦 ${Math.round(pos[1])}%（ドラッグで動かす）` : '縦横比を選ぶと、見せる位置を動かせます'}</span> },
    { key: 'cancel', pr: 0, el: <TbBtn icon={TB_ICON.cancel} label="キャンセル" title="調整前に戻す（Esc）" onClick={cancelCrop} /> },
    { key: 'done', pr: 0, el: <TbBtn icon={TB_ICON.done} label="完了" title="確定する（Enter）" primary onClick={commitCrop} /> },
  ];
}

export function useCropKeys(active: boolean) {
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      const c = useCrop.getState();
      if (!c.path) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.closest?.('.monaco-editor'))) return;
      // 調整中の「元に戻す」は、確定していない調整をやめる
      if (e.key === 'Escape' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z')) cancelCrop();
      else if (e.key === 'Enter') commitCrop();
      else if (e.key.startsWith('Arrow') && c.ratio) {
        const step = e.shiftKey ? 10 : 1;
        const [x, y] = c.pos;
        const next: [number, number] = e.key === 'ArrowLeft' ? [x + step, y] : e.key === 'ArrowRight' ? [x - step, y] : e.key === 'ArrowUp' ? [x, y + step] : [x, y - step];
        c.set({ pos: [Math.min(100, Math.max(0, next[0])), Math.min(100, Math.max(0, next[1]))] });
        preview();
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active]);
}

// 大きさを変えるつまみ（右下）。縦横比はそのまま。Shift を押しながらだと枠だけ変える（はみ出す分は切り抜く）
export function ResizeHandle({ el, path, rect, zoom }: { el: HTMLElement; path: string; rect: Rect; zoom: number }) {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const keep = useRef<string | null>(null);
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const r0 = el.getBoundingClientRect();
    const x0 = e.clientX;
    const y0 = e.clientY;
    keep.current = el.getAttribute('style');
    const t = traceOf(path, useStudio.getState().styleState);
    const heightSet = !!t?.trace.props.get('height')?.some((d) => d.status === 'applied' && d.value !== 'auto');
    let last = { w: r0.width, h: r0.height, free: false };
    const move = (ev: PointerEvent) => {
      const w = Math.max(16, Math.round(r0.width + (ev.clientX - x0) / zoom));
      const free = ev.shiftKey;
      const h = free ? Math.max(16, Math.round(r0.height + (ev.clientY - y0) / zoom)) : Math.round((w * r0.height) / r0.width);
      last = { w, h, free };
      el.style.width = `${w}px`;
      el.style.height = free || heightSet ? `${h}px` : 'auto';
      if (free) el.style.objectFit = 'cover';
      setSize({ w, h });
      useStudio.getState().bumpLayout();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      if (keep.current === null) el.removeAttribute('style');
      else el.setAttribute('style', keep.current);
      setSize(null);
      if (Math.abs(last.w - r0.width) < 1 && Math.abs(last.h - r0.height) < 1) return;
      const entries: [string, string][] = [['width', `${last.w}px`]];
      if (last.free) entries.push(['height', 'auto'], ['aspect-ratio', `${last.w} / ${last.h}`], ['object-fit', 'cover']);
      else if (heightSet) entries.push(['height', 'auto']);
      setStyleValues(path, entries, { key: `resize:${Date.now()}` });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <>
      <span
        className={css.handle}
        style={{ left: rect.left + rect.width - 6, top: rect.top + rect.height - 6 }}
        onPointerDown={onDown}
        title="ドラッグで大きさを変える（縦横比はそのまま。Shift を押しながらで枠だけ変えて切り抜く）"
        aria-label="大きさを変える"
      />
      {size && (
        <span className={css.sizeLabel} style={{ left: rect.left + rect.width + 8, top: rect.top + rect.height - 10 }}>
          {size.w} × {size.h}
        </span>
      )}
    </>
  );
}
