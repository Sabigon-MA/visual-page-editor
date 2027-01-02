// 自由配置の見た目の部品（キャンバスの上の層）：ガイド線・範囲選択・作っている枠・8 つのハンドル・エリアの高さのつまみ・はみ出しの知らせ
// どれもキャンバスの上に重ねて描くだけで、制作物（HTML / CSS）には入らない
import { useEffect, useState } from 'react';
import { HANDLES, resizeRect, snap, type Handle } from '../../Canvas/interactions';
import { kindOf, type Box } from '../../../doc/free';
import { shapeById } from '../../../doc/shapes';
import { useStudio } from '../../../store/studio';
import { areaElOf, boxIn, commitResize, device, freeKids, innerOf, isAreaEl, overflowOf, setAreaHeight, splitOnPhone, useFree } from './freeOps';
import { contentEdges, isGridAreaEl } from './gridOps';
import { resizeModeOf, singleLineWidth, snapAspect, type ResizeMode } from './resizeMode';
import f from './Free.module.css';

type Sz = (b: { x: number; y: number; w: number; h: number }) => { left: number; top: number; width: number; height: number };

const rectBox = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
};

// iframe の中の、ツールに合わせたマウスの形（キャンバスの表示だけ。制作物には入らない）
export function useFreeCursor(doc: Document | null) {
  const tool = useFree((s) => s.tool);
  useEffect(() => {
    if (!doc?.documentElement) return;
    let style = doc.getElementById('pe-free-ui') as HTMLStyleElement | null;
    if (!style) {
      style = doc.createElement('style');
      style.id = 'pe-free-ui';
      doc.head?.appendChild(style);
    }
    const text = tool === 'select'
      ? '.pe-free > [data-pe]:not([data-pe-editing]):not(.pe-col), .pe-free > .pe-col > [data-pe]:not([data-pe-editing]) { cursor: move; } .pe-free, .pe-free > .pe-col { cursor: default; }'
      : '.pe-free, .pe-free * { cursor: crosshair !important; }';
    // 同じなら書かない（書くたびに <style> の load が起き、表示の更新が止まらなくなる）
    if (style.textContent !== text) style.textContent = text;
  });
}

export function FreeOverlay({ doc, zoom, sz, selected }: { doc: Document | null; zoom: number; sz: Sz; selected: string[] }) {
  const guides = useFree((s) => s.guides);
  const marquee = useFree((s) => s.marquee);
  const draft = useFree((s) => s.draft);
  const viewWidth = useStudio((s) => s.viewWidth);
  useStudio((s) => s.layoutTick);
  if (!doc) return null;
  const areas = [...doc.querySelectorAll('.pe-free[data-pe]')];
  const d = device();
  // はみ出し（左右・上下）と、スマホで重なって読めない文字
  const warns: { box: Box; text: string; area: Element; split?: string[] }[] = [];
  for (const a of areas) {
    const over = overflowOf(a);
    for (const o of over) warns.push({ box: rectBox(o.el), text: o.side === 'bottom' ? 'セクションの下にはみ出しています' : o.side === 'top' ? 'セクションの上にはみ出しています' : `セクションの${o.side === 'left' ? '左' : '右'}にはみ出しています`, area: a });
    if (d === 'sp' && !isGridAreaEl(a)) {
      const kids = [...a.children].filter((c) => c.hasAttribute('data-pe') && kindOf(c.tagName.toLowerCase(), !!c.textContent?.trim()) === 'text');
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const p = kids[i].getBoundingClientRect();
          const q = kids[j].getBoundingClientRect();
          if (p.left < q.right - 2 && q.left < p.right - 2 && p.top < q.bottom - 2 && q.top < p.bottom - 2) warns.push({ box: rectBox(kids[j]), text: 'スマホで文字が重なっています', area: a, split: [kids[i].getAttribute('data-pe')!, kids[j].getAttribute('data-pe')!] });
        }
      }
    }
  }
  void viewWidth;
  return (
    <>
      {areas.map((a) => (
        <div key={a.getAttribute('data-pe')} className={f.area} style={sz(rectBox(a))} data-sp={d === 'sp' || undefined}>
          <span className={f.areaTag}>{d === 'sp' ? '自由に置く（スマホでは自動で縦に並びます）' : '自由に置く'}</span>
        </div>
      ))}
      {warns.map((w, i) => (
        <div key={`w${i}`} className={f.warn} style={sz(w.box)}>
          <span className={f.warnTag}>
            ⚠ {w.text}
            {w.split && (
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => splitOnPhone(w.split!)} title="スマホでは、重なっているものを縦に並べる（PC とタブレットの配置は変わりません）">
                ばらして縦に並べる
              </button>
            )}
            {!w.split && w.text.includes('下') && d !== 'sp' && (
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => setAreaHeight(w.area.getAttribute('data-pe')!, 'fit')} title="セクションの高さを、中身のいちばん下まで伸ばす">
                高さを合わせる
              </button>
            )}
          </span>
        </div>
      ))}
      {guides && (
        <>
          {guides.v.map((x, i) => (
            <div key={`v${i}`} className={f.guideV} style={{ left: x * zoom, top: guides.area.y * zoom, height: guides.area.h * zoom }} />
          ))}
          {guides.h.map((y, i) => (
            <div key={`h${i}`} className={f.guideH} style={{ top: y * zoom, left: guides.area.x * zoom, width: guides.area.w * zoom }} />
          ))}
        </>
      )}
      {marquee && <div className={f.marquee} style={sz(marquee)} />}
      {draft && <div className={f.draft} style={sz(draft)} />}
      {selected.length > 1 && <GroupBox doc={doc} sz={sz} selected={selected} />}
    </>
  );
}

// 複数選んだときの、全体の範囲
function GroupBox({ doc, sz, selected }: { doc: Document; sz: Sz; selected: string[] }) {
  const els = selected.map((p) => doc.querySelector(`[data-pe="${p}"]`)).filter((e): e is Element => !!e);
  if (els.length < 2) return null;
  const rs = els.map(rectBox);
  const l = Math.min(...rs.map((r) => r.x));
  const t = Math.min(...rs.map((r) => r.y));
  const b: Box = { x: l, y: t, w: Math.max(...rs.map((r) => r.x + r.w)) - l, h: Math.max(...rs.map((r) => r.y + r.h)) - t };
  return <div className={f.group} style={sz(b)} />;
}

// 角のハンドルで縦横比を保つ。大きく動かした方の向き（もとの大きさに対する割合）に合わせ、反対側の角は動かさない
// （横だけ動かしても、大きさが変わるように。以前のエディターの keepAspect は大きい方の倍率を使うため、縮めにくい）
export function aspectBox(orig: Box, r: Box, handle: Handle): Box {
  const sw = r.w / orig.w;
  const sh = r.h / orig.h;
  const s = Math.abs(sw - 1) >= Math.abs(sh - 1) ? sw : sh;
  const w = Math.max(16, Math.round(orig.w * s));
  const h = Math.max(16, Math.round(orig.h * s));
  return { x: handle.includes('l') ? orig.x + orig.w - w : orig.x, y: handle[0] === 't' ? orig.y + orig.h - h : orig.y, w, h };
}

const CURSOR: Record<Handle, string> = { tl: 'nwse-resize', br: 'nwse-resize', tr: 'nesw-resize', bl: 'nesw-resize', tm: 'ns-resize', bm: 'ns-resize', lm: 'ew-resize', rm: 'ew-resize' };

// 選んだ自由配置の要素の 8 つのハンドル。ドラッグ中は見た目だけ変え、離したときに 1 回書く。Esc で取り消す
export function FreeHandles({ el, zoom, sz }: { el: HTMLElement; zoom: number; sz: Sz }) {
  const [label, setLabel] = useState<string | null>(null);
  const area = areaElOf(el);
  if (!area || device() === 'sp') return null;
  const r = sz(rectBox(el));
  const tag = el.tagName.toLowerCase();
  const kind = kindOf(tag, !!el.textContent?.trim());
  // 高さの決まり方。文字は、高さを文字に合わせる（PowerPoint のテキストボックスと同じ）。離したあとに戻る高さを、ドラッグ中に見せない
  const mode: ResizeMode = isGridAreaEl(area) ? resizeModeOf(el, kind, useStudio.getState().project?.files ?? {}) : 'free';
  // 線は、長さの向きのつまみだけ（太さは右のパネルで変える）
  const line = shapeById(el.getAttribute('data-shape')).line;
  const grips = HANDLES.filter((h) => (line ? (line === 'x' ? h === 'lm' || h === 'rm' : h === 'tm' || h === 'bm') : mode !== 'width' || (h !== 'tm' && h !== 'bm')));
  const onDown = (grip: Handle) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const handle: Handle = mode === 'width' ? (grip.includes('l') ? 'lm' : 'rm') : grip;
    const inner = innerOf(area);
    const b0 = boxIn(el, inner);
    const keep = el.getAttribute('style');
    const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
    const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) || 0;
    // ボタン：文字が 1 行で入る幅・文字の高さより小さくしない
    const minW = mode === 'button' ? Math.min(b0.w, singleLineWidth(el)) : kind === 'shape' ? 1 : 8;
    const minH = mode === 'button' ? Math.max(8, b0.h - padY) : kind === 'shape' ? 1 : 8;
    const others = freeKids(area).filter((c) => c !== el).map((c) => boxIn(c, inner));
    const xs = [0, inner.w / 2, inner.w, ...contentEdges(area), ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
    const ys = [0, inner.h / 2, inner.h, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
    const x0 = e.clientX;
    const y0 = e.clientY;
    let last: Box = b0;
    let locked = false; // 縦横比を保って動かしているか
    let done = false;
    const restore = () => {
      if (keep === null) el.removeAttribute('style');
      else el.setAttribute('style', keep);
    };
    const move = (ev: PointerEvent) => {
      let rr = resizeRect(b0, handle, (ev.clientX - x0) / zoom, (ev.clientY - y0) / zoom);
      // 画像は角で縦横比を保つ（辺で動かすと、切り抜きの形を変える）。Shift で反対に
      const corner = !handle.includes('m');
      locked = corner && (kind === 'image') !== ev.shiftKey;
      if (locked) rr = aspectBox(b0, rr, handle);
      if (locked && !ev.altKey) {
        const dx = handle.includes('l') ? -snap([rr.x], xs, zoom).diff : snap([rr.x + rr.w], xs, zoom).diff;
        const dy = handle[0] === 't' ? -snap([rr.y], ys, zoom).diff : snap([rr.y + rr.h], ys, zoom).diff;
        rr = snapAspect(b0, rr, handle, dx, dy);
      } else if (!ev.altKey) {
        // 動かしている辺を、エリアやほかの要素の端・中央に吸着させる
        if (handle.includes('r')) rr.w += snap([rr.x + rr.w], xs, zoom).diff;
        if (handle.includes('l')) {
          const dx = snap([rr.x], xs, zoom).diff;
          rr.x += dx;
          rr.w -= dx;
        }
        if (handle[0] === 'b') rr.h += snap([rr.y + rr.h], ys, zoom).diff;
        if (handle[0] === 't') {
          const dy = snap([rr.y], ys, zoom).diff;
          rr.y += dy;
          rr.h -= dy;
        }
      }
      if (rr.w < minW) {
        if (handle.includes('l')) rr.x -= minW - rr.w;
        rr.w = minW;
      }
      if (rr.h < minH) {
        if (handle[0] === 't') rr.y -= minH - rr.h;
        rr.h = minH;
      }
      last = rr;
      el.style.boxSizing = 'border-box'; // 幅と高さは枠の外側で測っている
      el.style.translate = `${rr.x - b0.x}px ${rr.y - b0.y}px`;
      el.style.width = `${rr.w}px`;
      el.style.maxWidth = 'none';
      if (kind === 'image') {
        el.style.height = `${rr.h}px`;
        el.style.objectFit = 'cover';
      } else if (mode === 'width') {
        /* 高さは文字に合わせる */
      } else if (mode === 'button') {
        if (handle !== 'lm' && handle !== 'rm') {
          const pad = `${(rr.h - (b0.h - padY)) / 2}px`;
          el.style.paddingTop = pad;
          el.style.paddingBottom = pad;
        }
      } else if (kind === 'text' || kind === 'button') {
        if (handle !== 'lm' && handle !== 'rm') el.style.minHeight = `${rr.h}px`;
      } else el.style.height = `${rr.h}px`;
      setLabel(`${Math.round(rr.w)} × ${Math.round(mode === 'width' ? el.getBoundingClientRect().height : rr.h)}`);
      useFree.getState().set({ dragging: true });
      useStudio.getState().bumpLayout();
    };
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', esc, true);
      setLabel(null);
      const changed = Math.abs(last.w - b0.w) >= 1 || Math.abs(last.h - b0.h) >= 1 || Math.abs(last.x - b0.x) >= 1 || Math.abs(last.y - b0.y) >= 1;
      const clear = () => {
        restore();
        useFree.getState().set({ dragging: false });
        useStudio.getState().bumpLayout();
      };
      if (!commit || !changed) return clear();
      const edge = kind === 'image' && !locked;
      commitResize(el.getAttribute('data-pe')!, last, { kind, edge, vertical: handle !== 'lm' && handle !== 'rm', from: b0, padY: mode === 'button' ? (last.h - (b0.h - padY)) / 2 : undefined }, `resize:${Date.now()}`);
      requestAnimationFrame(() => requestAnimationFrame(clear));
    };
    const up = () => finish(true);
    const esc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      finish(false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', esc, true);
  };
  const pos = (h: Handle) => ({
    left: h.includes('l') ? r.left : h.includes('r') ? r.left + r.width : r.left + r.width / 2,
    top: h[0] === 't' ? r.top : h[0] === 'b' ? r.top + r.height : r.top + r.height / 2,
  });
  return (
    <>
      {grips.map((h) => (
        <span key={h} className={f.handle} style={{ ...pos(h), cursor: mode === 'width' ? 'ew-resize' : CURSOR[h] }} onPointerDown={onDown(h)} title={kind === 'image' ? (h.includes('m') ? 'ドラッグで切り抜きの形を変える' : 'ドラッグで大きさを変える（縦横比はそのまま。Shift で形も変える）') : mode === 'width' ? 'ドラッグで横幅を変える（高さは文字に合わせて決まります。Alt を押すと吸着しない）' : 'ドラッグで大きさを変える（Alt を押すと吸着しない）'} aria-label="大きさを変える" />
      ))}
      {label && (
        <span className={f.sizeLabel} style={{ left: r.left + r.width + 10, top: r.top + r.height - 10 }}>
          {label}
        </span>
      )}
    </>
  );
}

// エリアの下の端のつまみ（エリアの高さ。今の画面幅）
export function AreaHandle({ el, zoom, sz }: { el: HTMLElement; zoom: number; sz: Sz }) {
  const [h, setH] = useState<number | null>(null);
  if (!isAreaEl(el) || device() === 'sp') return null;
  const r = sz(rectBox(el));
  const onDown = (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture(e.pointerId);
    const h0 = el.getBoundingClientRect().height;
    const keep = el.style.minHeight;
    const y0 = e.clientY;
    let last = h0;
    const move = (ev: PointerEvent) => {
      last = Math.max(40, Math.round(h0 + (ev.clientY - y0) / zoom));
      el.style.minHeight = `${last}px`;
      el.style.height = `${last}px`;
      setH(last);
      useStudio.getState().bumpLayout();
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      setH(null);
      const changed = Math.abs(last - h0) >= 1;
      if (changed) setAreaHeight(el.getAttribute('data-pe')!, last, `area-h:${Date.now()}`);
      requestAnimationFrame(() => requestAnimationFrame(() => {
        el.style.minHeight = keep;
        el.style.removeProperty('height');
        useStudio.getState().bumpLayout();
      }));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
  return (
    <>
      <span className={f.areaHandle} style={{ left: r.left + r.width / 2, top: r.top + r.height }} onPointerDown={onDown} title="ドラッグでセクションの高さを変える（今の画面幅）" aria-label="セクションの高さを変える" />
      {h !== null && (
        <span className={f.sizeLabel} style={{ left: r.left + r.width / 2 + 16, top: r.top + r.height - 10 }}>
          高さ {h}px
        </span>
      )}
    </>
  );
}
