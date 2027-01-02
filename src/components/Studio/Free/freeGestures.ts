// 自由配置のマウス操作（iframe の中）：動かす・範囲選択・置く。
// ドラッグ中は見た目だけ動かし（translate）、離したときに 1 回だけ HTML / CSS に書く。Esc で取り消す
import { snap, spacingSnap } from '../../Canvas/interactions';
import type { PageElement } from '../../../types/element';
import type { Box } from '../../../doc/free';
import { shapeById } from '../../../doc/shapes';
import { useStudio } from '../../../store/studio';
import { toast } from '../../common/Toast';
import { areaElOf, boxIn, commitMove, device, freeKids, innerOf, insertAt, insertImageAt, isAreaEl, isFreeEl, isWrapperEl, useFree, type FreeTool } from './freeOps';
import { contentEdges } from './gridOps';

const st = () => useStudio.getState();
const DRAG_PX = 4;

export interface Pt {
  x: number;
  y: number;
}

// 押してから離すまでを追う。iframe の外に出ても追い続ける（親の画面の座標を iframe の中の座標に直す）
export function track(d: Document, start: MouseEvent, h: { move(p: Pt, ev: MouseEvent): void; end(p: Pt, ev: MouseEvent, moved: boolean): void; cancel?(): void }) {
  const frame = d.defaultView?.frameElement as HTMLIFrameElement | null;
  const outer = frame?.ownerDocument.defaultView ?? window;
  const fromOuter = (ev: MouseEvent): Pt => {
    const r = frame!.getBoundingClientRect();
    const z = r.width / (frame!.offsetWidth || 1) || 1;
    return { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z };
  };
  const x0 = start.clientX;
  const y0 = start.clientY;
  let moved = false;
  const onMove = (inner: boolean) => (ev: MouseEvent) => {
    const p = inner ? { x: ev.clientX, y: ev.clientY } : fromOuter(ev);
    if (!moved && Math.hypot(p.x - x0, p.y - y0) < DRAG_PX) return;
    moved = true;
    h.move(p, ev);
  };
  const mi = onMove(true);
  const mo = onMove(false);
  const done = () => {
    d.removeEventListener('mousemove', mi);
    outer.removeEventListener('mousemove', mo);
    d.removeEventListener('mouseup', ui);
    outer.removeEventListener('mouseup', uo);
    d.removeEventListener('keydown', esc, true);
    outer.removeEventListener('keydown', esc, true);
  };
  const ui = (ev: MouseEvent) => {
    done();
    h.end({ x: ev.clientX, y: ev.clientY }, ev, moved);
  };
  const uo = (ev: MouseEvent) => {
    done();
    h.end(fromOuter(ev), ev, moved);
  };
  const esc = (ev: KeyboardEvent) => {
    if (ev.key !== 'Escape') return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    done();
    h.cancel?.();
  };
  d.addEventListener('mousemove', mi);
  outer.addEventListener('mousemove', mo);
  d.addEventListener('mouseup', ui);
  outer.addEventListener('mouseup', uo);
  d.addEventListener('keydown', esc, true);
  outer.addEventListener('keydown', esc, true);
}

const zoomOf = (d: Document) => {
  const f = d.defaultView?.frameElement as HTMLIFrameElement | null;
  return f ? f.getBoundingClientRect().width / (f.offsetWidth || 1) || 1 : 1;
};
const asEls = (bs: Box[]) => bs.map((b, i) => ({ id: String(i), ...b })) as unknown as PageElement[];

// 動かす範囲（エリアの内側の座標）を、エリアの端・中央、ほかの要素の端・中央、等間隔の位置に吸着させる
export function snapBox(r: Box, others: Box[], area: { w: number; h: number }, zoom: number, extraX: number[] = []): { dx: number; dy: number; v: number[]; h: number[] } {
  const xs = [0, area.w / 2, area.w, ...extraX, ...others.flatMap((o) => [o.x, o.x + o.w / 2, o.x + o.w])];
  const ys = [0, area.h / 2, area.h, ...others.flatMap((o) => [o.y, o.y + o.h / 2, o.y + o.h])];
  const sx = snap([r.x, r.x + r.w / 2, r.x + r.w], xs, zoom);
  const sy = snap([r.y, r.y + r.h / 2, r.y + r.h], ys, zoom);
  let dx = sx.diff;
  let dy = sy.diff;
  const rect = { l: r.x + dx, t: r.y + dy, r: r.x + r.w + dx, b: r.y + r.h + dy };
  if (!sx.at.length) dx += spacingSnap(rect, asEls(others), zoom, 'x').diff;
  if (!sy.at.length) dy += spacingSnap(rect, asEls(others), zoom, 'y').diff;
  return { dx, dy, v: sx.at, h: sy.at };
}

// 選んでいる自由配置の要素を動かす
function startMove(d: Document, e: MouseEvent, els: HTMLElement[], onClick?: () => void) {
  const area = areaElOf(els[0])!;
  const inner = innerOf(area);
  const starts = els.map((el) => boxIn(el, inner));
  const kids = freeKids(area).filter((c) => !els.includes(c as HTMLElement));
  const others = kids.map((k) => boxIn(k, inner));
  const edges = contentEdges(area); // 案D-3：中央の列の端にも吸着する
  const group: Box = {
    x: Math.min(...starts.map((b) => b.x)),
    y: Math.min(...starts.map((b) => b.y)),
    w: Math.max(...starts.map((b) => b.x + b.w)) - Math.min(...starts.map((b) => b.x)),
    h: Math.max(...starts.map((b) => b.y + b.h)) - Math.min(...starts.map((b) => b.y)),
  };
  const zoom = zoomOf(d);
  const free = useFree.getState();
  let last = { dx: 0, dy: 0 };
  const clear = () => {
    for (const el of els) el.style.removeProperty('translate');
    free.set({ guides: null, dragging: false });
    st().bumpLayout();
  };
  track(d, e, {
    move(p, ev) {
      let dx = p.x - e.clientX;
      let dy = p.y - e.clientY;
      if (ev.shiftKey) {
        // Shift：横か縦の一方だけに動かす
        if (Math.abs(dx) > Math.abs(dy)) dy = 0;
        else dx = 0;
      }
      let v: number[] = [];
      let h: number[] = [];
      if (!ev.altKey) {
        const s = snapBox({ ...group, x: group.x + dx, y: group.y + dy }, others, inner, zoom, edges);
        if (!ev.shiftKey || dy === 0) dx += s.dx;
        if (!ev.shiftKey || dx === 0) dy += s.dy;
        v = s.v;
        h = s.h;
      }
      last = { dx: Math.round(dx), dy: Math.round(dy) };
      for (const el of els) el.style.translate = `${last.dx}px ${last.dy}px`;
      free.set({ dragging: true, guides: { v: v.map((x) => inner.x + x), h: h.map((y) => inner.y + y), area: inner } });
      st().bumpLayout();
    },
    end(_p, _ev, moved) {
      if (!moved) onClick?.();
      if (!moved || (!last.dx && !last.dy)) return clear();
      const moves = els.map((el, i) => ({ path: el.getAttribute('data-pe')!, box: { ...starts[i], x: starts[i].x + last.dx, y: starts[i].y + last.dy } }));
      commitMove(moves, `move:${Date.now()}`);
      // 新しい CSS が表示に入ってから、見た目の移動を外す（ちらつかないように）
      requestAnimationFrame(() => requestAnimationFrame(clear));
    },
    cancel: clear,
  });
}

// 範囲選択（エリアの空いているところからドラッグ）
function startMarquee(d: Document, e: MouseEvent, area: HTMLElement, add: boolean) {
  const free = useFree.getState();
  const before = st().selected;
  track(d, e, {
    move(p) {
      const m = { x: Math.min(p.x, e.clientX), y: Math.min(p.y, e.clientY), w: Math.abs(p.x - e.clientX), h: Math.abs(p.y - e.clientY) };
      free.set({ marquee: m });
      const hit = freeKids(area).filter((c) => {
        const r = c.getBoundingClientRect();
        return r.left < m.x + m.w && r.right > m.x && r.top < m.y + m.h && r.bottom > m.y;
      }).map((c) => c.getAttribute('data-pe')!);
      st().select(add ? [...new Set([...before.filter((x) => !hit.includes(x)), ...hit])] : hit);
    },
    end(_p, _ev, moved) {
      free.set({ marquee: null });
      if (!moved) st().select([area.getAttribute('data-pe')!]);
    },
    cancel() {
      free.set({ marquee: null });
      st().select(before);
    },
  });
}

// 置く（テキスト・見出し・ボタン・四角形・画像）。クリックでその場所に、ドラッグで大きさを決めて
function startPlace(d: Document, e: MouseEvent, area: HTMLElement, tool: Exclude<FreeTool, 'select'>) {
  const free = useFree.getState();
  const inner = innerOf(area);
  const p0 = { x: e.clientX - inner.x, y: e.clientY - inner.y };
  let box: Box = { x: p0.x, y: p0.y, w: 0, h: 0 };
  track(d, e, {
    move(p) {
      const x = Math.min(p.x - inner.x, p0.x);
      const y = Math.min(p.y - inner.y, p0.y);
      box = { x, y, w: Math.abs(p.x - inner.x - p0.x), h: Math.abs(p.y - inner.y - p0.y) };
      free.set({ draft: { x: inner.x + box.x, y: inner.y + box.y, w: box.w, h: box.h } });
    },
    end(_p, _ev, moved) {
      free.set({ draft: null, tool: 'select' });
      const b = moved && box.w > 8 ? box : { ...p0, w: 0, h: 0 };
      const areaPath = area.getAttribute('data-pe')!;
      if (tool === 'image') void insertImageAt(areaPath, b);
      else insertAt(tool, areaPath, b);
    },
    cancel() {
      free.set({ draft: null });
    },
  });
}

const NEAR = 9;
export function lineNear(area: Element, x: number, y: number): HTMLElement | null {
  return (freeKids(area) as HTMLElement[]).find((k) => {
    if (!shapeById(k.getAttribute('data-shape')).line) return false;
    const r = k.getBoundingClientRect();
    return x >= r.left - NEAR && x <= r.right + NEAR && y >= r.top - NEAR && y <= r.bottom + NEAR;
  }) ?? null;
}

// iframe の中で押したとき。自由配置の操作として受けたら true（キャンバスのふつうの操作はしない）
export function freeMouseDown(d: Document, e: MouseEvent, el: Element | null): boolean {
  if (e.button !== 0) return false;
  const tool = useFree.getState().tool;
  // 押したところの、エリアの直接の子（中の文字を押しても、まず箱を選ぶ）
  let child: Element | null = null;
  for (let c: Element | null = el; c; c = c.parentElement) if (isFreeEl(c)) { child = c; break; }
  // 入れ物（案D-3 の独立した列）は内部のもの：押したら、エリアの空いているところを押したのと同じにする
  const wrap = el && isWrapperEl(el) ? el : null;
  const area = isAreaEl(el) ? (el as HTMLElement) : wrap ? (wrap.parentElement as HTMLElement) : child ? areaElOf(child) : null;
  // 細い線は、ぴったり押すのが難しい：すぐ近くを押したら、線を押したことにする
  if (tool === 'select' && !child && area && !(e.shiftKey || e.ctrlKey || e.metaKey)) {
    child = lineNear(area, e.clientX, e.clientY);
    if (child) el = child;
  }
  if (tool !== 'select') {
    if (!area) {
      toast.info('テキストや画像は、自由に置けるセクションの中に置けます。左の「部品を足す」の「自由に置く」でセクションを足せます');
      return true;
    }
    if (device() === 'sp') {
      toast.info('スマホの幅では、自由に置いたものは上から順に自動で並びます。置くときは PC かタブレットの幅にしてください');
      useFree.getState().set({ tool: 'select' });
      return true;
    }
    startPlace(d, e, area, tool);
    return true;
  }
  if (!child) {
    if (area && (el === area || wrap)) {
      startMarquee(d, e, area, e.shiftKey || e.ctrlKey || e.metaKey);
      return true;
    }
    return false;
  }
  const path = child.getAttribute('data-pe')!;
  const sel = st().selected;
  // マークダウンのまとまり：選んだあとに中の文字の上から引っぱっても、まとまり全体が動く。動かさずに離したら、中の段落を選ぶ
  const inner = el?.getAttribute('data-pe');
  if (child.hasAttribute('data-md') && inner && el !== child && !(e.shiftKey || e.ctrlKey || e.metaKey) && device() !== 'sp' && sel.length === 1 && (sel[0] === path || sel[0].startsWith(`${path}.`))) {
    st().select([path]);
    startMove(d, e, [child as HTMLElement], () => st().select([inner]));
    return true;
  }
  // 選んだ箱の中をもう一度押したら、中の要素を選ぶ（ふつうの操作に任せる）
  if (sel.length === 1 && sel[0] === path && el !== child) return false;
  if (sel.length === 1 && el && sel[0] === el.getAttribute('data-pe') && el !== child) return false;
  if (e.shiftKey || e.ctrlKey || e.metaKey) {
    st().select(sel.includes(path) ? sel.filter((x) => x !== path) : [...sel, path]);
    return true;
  }
  const keep = sel.includes(path) && sel.length > 1;
  if (!keep) st().select([path]);
  const paths = keep ? sel : [path];
  const els = paths.map((p) => d.querySelector(`[data-pe="${p}"]`) as HTMLElement | null).filter((x): x is HTMLElement => !!x && isFreeEl(x) && areaElOf(x) === areaElOf(child));
  if (device() === 'sp') {
    // スマホでは動かせない（自動で並ぶ）。押したまま動かしたときだけ知らせる
    track(d, e, { move() {}, end(_p, _ev, moved) { if (moved) toast.info('スマホの幅では、自由に置いたものは PC の配置の上から順に、自動で縦に並びます。位置は PC かタブレットの幅で変えてください'); } });
    return true;
  }
  // 複数選んだうちの 1 つを、動かさずに押して離したら、それだけを選ぶ
  startMove(d, e, els.length ? els : [child as HTMLElement], keep ? () => st().select([path]) : undefined);
  return true;
}
