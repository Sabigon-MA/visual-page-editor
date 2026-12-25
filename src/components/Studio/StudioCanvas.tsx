// キャンバス：表示中のページを iframe に実際の HTML / CSS で表示し、その上に枠を重ねる。
// - 選んだ要素：インディゴの枠と名前（h1.title 56px）、近くに操作ボタン
// - Code Focus：琥珀色の枠（コードのカーソル位置に対応する要素。CF-02）
// - ドラッグ：要素の並び替え・追加。入る場所に線と親要素の名前を出す（IM-03 と同じ見せ方）
// 枠は iframe の外の別の層に描くので、制作物は変えない（CF-12）。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../doc/assetUrls';
import { nodeName, TAG_LABEL } from '../../doc/html';
import { renderPage, rewriteCssUrls } from '../../doc/render';
import type { Snippet } from '../../doc/snippets';
import { DEVICE_LABEL, deviceOf, pageDoc, renderFiles, useStudio } from '../../store/studio';
import { commitText, deleteSelected, insertSnippet, moveElement } from './actions';
import { BG_TAGS, backgroundOf, hasFiles, imageAssets, imageFilesOf, insertImages, removeBackground, replaceImage, setBackground, type ImageSource } from './imageOps';
import { ASSET_DRAG, isAssetDrag } from './assetOps';
import { CropBar, CropOverlay, dropCrop, ResizeHandle, startCrop, useCrop, useCropKeys } from './ImageTools';
import { toast } from '../common/Toast';
import { useFrame } from './bridge';
import { computeFocus, type FocusResult } from './codeFocus';
import { setStyleValue } from './styleOps';
import css from './Canvas.module.css';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Drop {
  parent: string;
  index: number;
  line: Box;
  label: string;
}

const INLINE = new Set(['a', 'b', 'strong', 'em', 'i', 'br', 'span', 'small', 'mark', 'code', 'u', 's', 'sup', 'sub', 'abbr', 'time']);
const CONTAINERS = new Set(['body', 'main', 'section', 'div', 'header', 'footer', 'nav', 'article', 'aside', 'ul', 'ol', 'form', 'figure', 'li', 'fieldset']);

// 画像ファイルをドラッグしているときの行き先（IM-03〜05）
type FileDrop = { kind: 'insert'; drop: Drop } | { kind: 'replace'; path: string; box: Box } | { kind: 'background'; path: string; box: Box; name: string };

function fileTargetAt(doc: Document, x: number, y: number, shift: boolean): FileDrop | null {
  const el = peOf(doc.elementFromPoint(x, y));
  if (el?.tagName === 'IMG') return { kind: 'replace', path: el.getAttribute('data-pe')!, box: rectOf(el) };
  if (shift) {
    // Shift を押している間は、下にある入れ物（セクションなど）の背景にする
    for (let c: Element | null = el; c; c = peOf(c.parentElement)) {
      if (BG_TAGS.has(c.tagName.toLowerCase())) return { kind: 'background', path: c.getAttribute('data-pe')!, box: rectOf(c), name: `${c.tagName.toLowerCase()}${c.classList[0] ? `.${c.classList[0]}` : ''}` };
    }
  }
  const drop = dropAt(doc, x, y, null);
  return drop ? { kind: 'insert', drop: { ...drop, label: `${drop.label}に画像を挿入（Shift：背景に設定）` } } : null;
}

// files：パソコンの画像ファイル、または素材トレイの素材のパス
async function dropImages(t: FileDrop, files: ImageSource) {
  const one = typeof files === 'string' ? files : files.slice(0, 1);
  if (t.kind === 'insert') {
    const parent = pageDoc(useStudio.getState())?.byPath.get(t.drop.parent);
    if (parent) await insertImages({ parent, index: t.drop.index }, files);
  } else if (t.kind === 'replace') {
    if (typeof files !== 'string' && files.length > 1) toast('置き換えには1枚目の画像を使いました');
    await replaceImage(t.path, one);
  } else {
    await setBackground(t.path, one);
  }
  // 素材トレイから置いたときは、ピン留めしていなければトレイを閉じる
  if (typeof files === 'string' && !useStudio.getState().trayPin) useStudio.getState().setLayout({ trayOpen: false });
}

// 貼り付け：画像なら選んでいる要素の後ろに足す（IM-03）。それ以外は呼び出し元に任せる
export function pasteImages(e: ClipboardEvent): boolean {
  const files = imageFilesOf(e.clipboardData);
  if (!files.length) return false;
  e.preventDefault();
  void insertImages(undefined, files);
  return true;
}

// 文字を直接編集できる要素（中が文字と、強調・リンクなどの行内の要素だけ）
function textEditable(el: Element): boolean {
  if (el.tagName === 'BODY' || /^(IMG|INPUT|TEXTAREA|SELECT|HR|BR|VIDEO|IFRAME|SVG)$/.test(el.tagName)) return false;
  if (![...el.children].every((c) => INLINE.has(c.tagName.toLowerCase()))) return false;
  return !!el.textContent?.trim() || el.children.length === 0;
}

function rectOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

function peOf(el: Element | null): Element | null {
  return el?.closest('[data-pe]') ?? null;
}

// ドロップする場所（x, y は iframe の中の座標）
function dropAt(doc: Document, x: number, y: number, dragging: Element | null): Drop | null {
  let el = peOf(doc.elementFromPoint(x, y));
  if (!el) el = doc.body?.hasAttribute('data-pe') ? doc.body : null;
  if (!el) return null;
  if (dragging && (el === dragging || dragging.contains(el))) return null;
  const path = el.getAttribute('data-pe')!;
  const tag = el.tagName.toLowerCase();
  const r = rectOf(el);
  const kids = [...el.children].filter((c) => c.hasAttribute('data-pe') && c !== dragging);
  const name = (e: Element) => `${e.tagName.toLowerCase()}${e.classList[0] ? `.${e.classList[0]}` : ''}`;
  if (tag === 'body' || (CONTAINERS.has(tag) && !kids.length && x > r.x + 6 && x < r.x + r.w - 6 && y > r.y + 6 && y < r.y + r.h - 6)) {
    // 空の入れ物の中・ページの末尾
    const last = kids[kids.length - 1];
    const lr = last ? rectOf(last) : r;
    const count = [...el.children].filter((c) => c.hasAttribute('data-pe')).length;
    const idx = last ? Number(last.getAttribute('data-pe')!.split('.').pop()) + 1 : 0;
    return { parent: path, index: Math.max(idx, tag === 'body' ? count : 0), line: last ? { x: lr.x, y: lr.y + lr.h, w: lr.w, h: 0 } : { x: r.x + 8, y: r.y + 8, w: r.w - 16, h: 0 }, label: `${name(el)} の中` };
  }
  const parent = peOf(el.parentElement);
  if (!parent) return null;
  const ps = parent.ownerDocument.defaultView!.getComputedStyle(parent);
  const horizontal = (ps.display.includes('flex') && !ps.flexDirection.startsWith('column')) || ps.display.includes('grid') || (ps.display === 'block' && getComputedStyle(el).display.startsWith('inline'));
  const i = Number(path.split('.').pop());
  const after = horizontal ? x > r.x + r.w / 2 : y > r.y + r.h / 2;
  const line = horizontal ? { x: after ? r.x + r.w : r.x, y: r.y, w: 0, h: r.h } : { x: r.x, y: after ? r.y + r.h : r.y, w: r.w, h: 0 };
  return { parent: parent.getAttribute('data-pe')!, index: after ? i + 1 : i, line, label: `${name(parent)} の中` };
}

// 「要素追加」からのドラッグ（パネルからキャンバスへ）
let externalDrag: ((sn: Snippet, e: PointerEvent) => void) | null = null;
export function startSnippetDrag(sn: Snippet, e: PointerEvent) {
  externalDrag?.(sn, e);
}

export function StudioCanvas() {
  const project = useStudio((s) => s.project);
  const page = useStudio((s) => s.page);
  const errors = useStudio((s) => s.errors);
  const good = useStudio((s) => s.good);
  const selected = useStudio((s) => s.selected);
  const hover = useStudio((s) => s.hover);
  const viewWidth = useStudio((s) => s.viewWidth);
  const zoomSetting = useStudio((s) => s.zoom);
  const editingText = useStudio((s) => s.editingText);
  const cursor = useStudio((s) => s.cursor);
  const codeOpen = useStudio((s) => s.codeOpen);
  const codeFocusOn = useStudio((s) => s.codeFocus);
  const layoutTick = useStudio((s) => s.layoutTick);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const [docH, setDocH] = useState(800);
  const [boxW, setBoxW] = useState(1000);
  const [boxH, setBoxH] = useState(600);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [fileDrop, setFileDrop] = useState<FileDrop | null>(null);
  const cropping = useStudio((s) => s.cropping);
  const [tick, setTick] = useState(0); // 表示が変わったら枠を測り直す
  const shown = useRef<{ structure: string; page: string } | null>(null);
  const files = useMemo(() => (project ? renderFiles({ ...useStudio.getState(), project, errors, good }) : {}), [project, errors, good]);
  const assetUrl = useMemo(() => assetUrlFor(project?.assets ?? {}, editScope(project?.id ?? '')), [project?.assets, project?.id]);
  const rendered = useMemo(() => (project ? renderPage(files, page, { mode: 'edit', assetUrl }) : null), [files, page, assetUrl, project]);

  const zoom = zoomSetting === 'fit' ? Math.min(1, Math.max(0.1, (boxW - 48) / viewWidth)) : zoomSetting;

  // 表示領域の大きさ
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    // 大きさの変化は次の描画のときにまとめて受け取る（ResizeObserver の中で表示を変えると、ブラウザが警告を出すため）
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        setBoxW(el.clientWidth);
        setBoxH(el.clientHeight);
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, []);

  // ページの高さを測る（画面に見える高さを最小とする。vh の単位はこの高さになる）
  const measure = useCallback(() => {
    const f = frameRef.current;
    const d = f?.contentDocument;
    if (!f || !d?.documentElement) return;
    const minH = Math.max(200, Math.round((boxH - 40) / zoom));
    const before = f.style.height;
    f.style.height = `${minH}px`;
    const h = Math.max(minH, d.documentElement.scrollHeight);
    f.style.height = `${h}px`;
    if (before !== f.style.height) setDocH(h);
    setTick((t) => t + 1);
  }, [boxH, zoom]);

  // iframe の中の操作
  const attach = useCallback((d: Document) => {
    const st = useStudio.getState;
    let down: { x: number; y: number; el: Element } | null = null;
    let dragging = false;
    const finishEditing = () => {
      const path = st().editingText;
      if (!path) return;
      const el = d.querySelector(`[data-pe="${path}"]`);
      st().set({ editingText: null });
      if (el) {
        el.removeAttribute('contenteditable');
        el.removeAttribute('data-pe-editing');
        commitText(path, el.innerHTML);
      }
    };
    d.addEventListener('mousemove', (e) => {
      if (down && !dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 && down.el.tagName !== 'BODY' && !st().editingText) dragging = true;
      if (dragging && down) {
        setDrop(dropAt(d, e.clientX, e.clientY, down.el));
        return;
      }
      const el = peOf(e.target as Element);
      st().setHover(el?.getAttribute('data-pe') ?? null);
    });
    d.addEventListener('mouseleave', () => st().setHover(null));
    d.addEventListener('mousedown', (e) => {
      const target = e.target as Element;
      const editing = st().editingText;
      if (editing && target.closest('[data-pe-editing]')) return; // 文字の編集中はそのまま
      if (editing) finishEditing();
      e.preventDefault();
      const el = peOf(target);
      if (!el) return;
      const path = el.getAttribute('data-pe')!;
      const sel = st().selected;
      if (e.shiftKey || e.ctrlKey || e.metaKey) {
        st().select(sel.includes(path) ? sel.filter((x) => x !== path) : [...sel, path]);
        return;
      }
      if (!sel.includes(path) || sel.length > 1) st().select([path]);
      down = { x: e.clientX, y: e.clientY, el };
      (d.defaultView ?? window).focus();
    });
    d.addEventListener('mouseup', (e) => {
      if (dragging && down) {
        const t = dropAt(d, e.clientX, e.clientY, down.el);
        if (t) moveElement(down.el.getAttribute('data-pe')!, t.parent, t.index);
      }
      dragging = false;
      down = null;
      setDrop(null);
    });
    d.addEventListener('click', (e) => {
      if (!(e.target as Element).closest('[data-pe-editing]')) e.preventDefault();
    });
    d.addEventListener('submit', (e) => e.preventDefault());
    d.addEventListener('dblclick', (e) => {
      const el = peOf(e.target as Element);
      if (el?.tagName === 'IMG') return startCrop(el.getAttribute('data-pe')!); // 画像はダブルクリックで切り抜き（IM-08）
      if (!el || !textEditable(el)) return;
      startTextEdit(el);
    });
    // 画像ファイルのドラッグ・ドロップ（IM-03〜05）。Esc やキャンバスの外で離したときは何も変えない
    d.addEventListener('dragover', (e) => {
      if ((!hasFiles(e.dataTransfer) && !isAssetDrag(e.dataTransfer)) || st().editingText) return;
      e.preventDefault();
      e.dataTransfer!.dropEffect = 'copy';
      setFileDrop(fileTargetAt(d, e.clientX, e.clientY, e.shiftKey));
    });
    d.addEventListener('dragleave', (e) => {
      if (!e.relatedTarget) setFileDrop(null);
    });
    d.addEventListener('drop', (e) => {
      if (isAssetDrag(e.dataTransfer)) {
        e.preventDefault();
        const t = fileTargetAt(d, e.clientX, e.clientY, e.shiftKey);
        setFileDrop(null);
        const asset = e.dataTransfer!.getData(ASSET_DRAG);
        if (t && asset) void dropImages(t, asset);
        return;
      }
      if (!hasFiles(e.dataTransfer)) return;
      e.preventDefault();
      const t = fileTargetAt(d, e.clientX, e.clientY, e.shiftKey);
      setFileDrop(null);
      const files = imageFilesOf(e.dataTransfer);
      if (!files.length) return toast('画像のファイルではないため、追加しませんでした（PNG・JPEG・GIF・WebP・SVG・AVIF が使えます）');
      if (t) void dropImages(t, files);
    });
    d.addEventListener('paste', (e) => {
      if (st().editingText) {
        // 文字の編集中は、画像は貼り付けない（文字だけ）
        if (imageFilesOf(e.clipboardData).length) {
          e.preventDefault();
          toast('文字の編集中は画像を貼り付けられません。編集を終えてから貼り付けてください');
        }
        return;
      }
      window.dispatchEvent(new CustomEvent('pe-paste', { detail: e }));
    });
    d.addEventListener('keydown', (e) => {
      if (st().editingText) {
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          finishEditing();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          d.execCommand('insertLineBreak');
        }
        return;
      }
      // ショートカットはアプリ側で受ける
      // document に送る（ふつうのキー入力と同じく、window の capture → bubble の順に届く。メニューや切り抜きが先に受け止められる）
      document.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }));
      // 貼り付け（Ctrl + V）は止めない（paste のできごとで画像・要素を貼り付ける）
      if (['Delete', 'Backspace', 'Escape'].includes(e.key) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() !== 'v')) e.preventDefault();
    });
    d.addEventListener('focusout', (e) => {
      if ((e.target as Element).hasAttribute?.('data-pe-editing')) finishEditing();
    });
    // 画像などが読み込まれて高さが変わったら測り直す
    d.addEventListener('load', () => {
      measureLater();
      useFrame.setState({ tick: useFrame.getState().tick + 1 }); // 画像の大きさが分かったので、パネルの表示も更新する
    }, true);
    // ページの中身の大きさの見張りは1つだけ。書き直す前・画面を閉じるとき・ページを離れるときに止める
    // （止めずに残すと、消えかけの iframe を見張ったままになり「ResizeObserver loop …」の警告が出る）
    bodyRo.current?.disconnect();
    const ro = new (d.defaultView?.ResizeObserver ?? ResizeObserver)(() => measureLater());
    if (d.body) ro.observe(d.body);
    bodyRo.current = ro;
  }, []);
  const bodyRo = useRef<ResizeObserver | null>(null);
  useEffect(() => {
    const stop = () => bodyRo.current?.disconnect();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      stop();
    };
  }, []);

  // 測り直しは次の描画のときに 1 回だけ（ResizeObserver の中で iframe の高さを変えると、変化の知らせが繰り返されて警告が出る）
  const measureRef = useRef(measure);
  measureRef.current = measure;
  const rafRef = useRef(0);
  const measureLater = () => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => measureRef.current());
  };
  useEffect(() => () => cancelAnimationFrame(rafRef.current), []);

  // 表示を書き換える（CSS だけの変更なら中身の差し替えで済ませる。ちらつかない）
  useLayoutEffect(() => {
    const f = frameRef.current;
    const d = f?.contentDocument;
    if (!f || !d || !rendered) return;
    const structure = rendered.html.replace(/<style data-pe-file="[^"]*">[\s\S]*?<\/style>/g, '<style>');
    const same = shown.current && shown.current.structure === structure && shown.current.page === page && d.body;
    if (same) {
      for (const sh of rendered.sheets) {
        const el = d.querySelector(`style[data-pe-file="${sh}"]`);
        const text = rewriteCssUrls(files[sh] ?? '', sh, assetUrl);
        if (el && el.textContent !== text) el.textContent = text;
      }
    } else {
      const scrollTop = scrollRef.current?.scrollTop ?? 0;
      d.open();
      d.write(rendered.html);
      d.close();
      attach(d);
      if (shown.current?.page === page && scrollRef.current) scrollRef.current.scrollTop = scrollTop;
      shown.current = { structure, page };
    }
    useFrame.setState({ doc: d, sheets: rendered.sheets, tick: useFrame.getState().tick + 1 });
    measure();
  }, [rendered, page, files, assetUrl, attach, measure]);

  useEffect(() => measure(), [viewWidth, zoom, measure]);

  // 文字の直接編集を始める
  const startTextEdit = (el: Element) => {
    const path = el.getAttribute('data-pe')!;
    useStudio.getState().select([path]);
    useStudio.getState().set({ editingText: path });
    el.setAttribute('contenteditable', 'true');
    el.setAttribute('data-pe-editing', '');
    (el as HTMLElement).focus();
    const d = el.ownerDocument;
    const range = d.createRange();
    range.selectNodeContents(el);
    const sel = d.defaultView?.getSelection();
    sel?.removeAllRanges();
    sel?.addRange(range);
  };

  // パネルからのドラッグ
  useEffect(() => {
    externalDrag = (sn, e) => {
      const f = frameRef.current;
      const d = f?.contentDocument;
      if (!f || !d) return;
      const target = e.target as Element;
      target.setPointerCapture?.(e.pointerId);
      let moved = false;
      let last: Drop | null = null;
      const toFrame = (ev: PointerEvent) => {
        const r = f.getBoundingClientRect();
        const z = r.width / f.offsetWidth || 1;
        return { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z, inside: ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom };
      };
      const move = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) moved = true;
        const p = toFrame(ev);
        last = p.inside ? dropAt(d, p.x, p.y, null) : null;
        setDrop(last);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('keydown', esc);
        setDrop(null);
        if (!moved) insertSnippet(sn);
        else if (last) {
          const doc = pageDoc(useStudio.getState());
          const parent = doc?.byPath.get(last.parent);
          if (parent) insertSnippet(sn, { parent, index: last.index });
        }
      };
      const esc = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        last = null;
        moved = true;
        up();
      };
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
      window.addEventListener('keydown', esc);
    };
    return () => {
      externalDrag = null;
    };
  }, []);

  // 切り抜き：キーボード操作と、やめたときの片づけ
  useCropKeys(!!cropping);
  useEffect(() => {
    if (!cropping) dropCrop();
  }, [cropping]);
  // キャンバスの外（灰色の部分）に画像を落としても、ブラウザが画像を開かないように
  useEffect(() => {
    const stop = (e: DragEvent) => {
      if (hasFiles(e.dataTransfer)) e.preventDefault();
    };
    const end = () => setFileDrop(null);
    window.addEventListener('dragover', stop);
    window.addEventListener('drop', stop);
    window.addEventListener('dragend', end);
    return () => {
      window.removeEventListener('dragover', stop);
      window.removeEventListener('drop', stop);
      window.removeEventListener('dragend', end);
    };
  }, []);

  // --- 枠 ---
  const frameDoc = frameRef.current?.contentDocument ?? null;
  const sheets = rendered?.sheets ?? [];
  const focus: FocusResult | null = useMemo(
    () => computeFocus(useStudio.getState(), frameDoc, sheets),
    [cursor, codeOpen, codeFocusOn, tick, frameDoc, project, page],
  );
  useEffect(() => useFrame.setState({ focus }), [focus]);

  const boxes = (paths: string[]) => paths.map((p) => frameDoc?.querySelector(`[data-pe="${p}"]`)).filter((e): e is Element => !!e);
  const selEls = boxes(selected);
  const hoverEl = hover && !selected.includes(hover) ? boxes([hover])[0] : null;
  void layoutTick;
  const doc = useStudio.getState().project ? pageDoc(useStudio.getState()) : null;
  const sz = (b: Box) => ({ left: b.x * zoom, top: b.y * zoom, width: Math.max(1, b.w * zoom), height: Math.max(1, b.h * zoom) });

  // 画面の外にある Code Focus の対象（CF-06：自動ではスクロールせず、方向を示す）
  const sc = scrollRef.current;
  const offscreen = (() => {
    if (!focus?.elements.length || !sc) return null;
    const top = sc.scrollTop / zoom;
    const bottom = (sc.scrollTop + sc.clientHeight) / zoom;
    const rs = focus.elements.map(rectOf);
    if (rs.some((r) => r.y + r.h > top && r.y < bottom)) return null;
    return rs[0].y < top ? 'up' : 'down';
  })();
  const scrollToFocus = () => {
    const r = focus?.elements[0] ? rectOf(focus.elements[0]) : null;
    if (r && sc) sc.scrollTo({ top: r.y * zoom - 80, behavior: 'smooth' });
  };

  // 切り抜きを始めた・比率や画面幅を変えたときは、対象の画像が見えるところまでスクロールする
  const cropRatio = useCrop((c) => c.ratio);
  const cropActive = useCrop((c) => !!c.path);
  useEffect(() => {
    if (!cropping || !cropActive) return;
    const id = requestAnimationFrame(() => {
      const box = scrollRef.current;
      const el = useFrame.getState().doc?.querySelector(`[data-pe="${cropping}"]`);
      if (!box || !el) return;
      const r = rectOf(el);
      const top = r.y * zoom;
      const bottom = (r.y + r.h) * zoom;
      const viewTop = box.scrollTop;
      const viewBottom = viewTop + box.clientHeight;
      if (top >= viewTop + 8 && bottom <= viewBottom - 8) return;
      // 入りきるなら真ん中に、入りきらなければ上をそろえる（操作バーの分を少し空ける）
      const h = bottom - top;
      const next = h < box.clientHeight - 160 ? top - (box.clientHeight - h) / 2 : top - 60;
      box.scrollTo({ top: Math.max(0, next), behavior: 'smooth' });
      const left = r.x * zoom;
      if (left < box.scrollLeft || left + r.w * zoom > box.scrollLeft + box.clientWidth) box.scrollTo({ left: Math.max(0, left - 40), behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(id);
  }, [cropping, cropActive, cropRatio, viewWidth, zoom, docH]);

  const label = (el: Element) => {
    const path = el.getAttribute('data-pe')!;
    const n = doc?.byPath.get(path);
    const fs = el.ownerDocument.defaultView?.getComputedStyle(el).fontSize;
    return `${n ? nodeName(n) : el.tagName.toLowerCase()}${n?.hasText && fs ? ` ${Math.round(parseFloat(fs))}px` : ''}`;
  };

  // 台紙（stage）の中の位置 → キャンバスの見えている範囲の中の位置
  const toView = (b: ReturnType<typeof sz>) => {
    const st0 = stageRef.current!.getBoundingClientRect();
    const sr = scrollRef.current!.getBoundingClientRect();
    return { ...b, left: b.left + st0.left - sr.left, top: b.top + st0.top - sr.top };
  };

  const device = deviceOf(viewWidth);
  const one = selEls.length === 1 && !editingText ? selEls[0] : null;
  const oneNode = one ? doc?.byPath.get(one.getAttribute('data-pe')!) : null;
  const oneImg = one?.tagName === 'IMG' ? (one as HTMLImageElement) : null;
  const cropEl = cropping && oneImg?.getAttribute('data-pe') === cropping ? oneImg : null;

  return (
    <div className={css.wrap}>
      <div className={css.head}>
        <span>
          {DEVICE_LABEL[device]} · {viewWidth}px
        </span>
        {errors[page] && <span className={css.warn}>コードにエラーがあるため、最後に正しかった表示のままです</span>}
        <span className={css.zoom}>{Math.round(zoom * 100)}%</span>
      </div>
      <div className={css.scroll} ref={scrollRef} onScroll={() => setTick((t) => t + 1)}>
        <div ref={stageRef} className={css.stage} style={{ width: viewWidth * zoom, height: docH * zoom }}>
          <iframe ref={frameRef} className={css.frame} title="キャンバス" style={{ width: viewWidth, transform: `scale(${zoom})` }} />
          <div className={css.overlay}>
            {hoverEl && <div className={css.hover} style={sz(rectOf(hoverEl))} />}
            {focus?.elements.map((el, i) => (
              <div key={`f${i}`} className={css.focus} style={sz(rectOf(el))}>
                {i === 0 && (
                  <span className={css.focusLabel} data-stack={selEls.includes(el) || undefined} data-inside={rectOf(el).y * zoom < (selEls.includes(el) ? 44 : 20) || undefined}>
                    {focus.label}
                  </span>
                )}
              </div>
            ))}
            {selEls.map((el, i) => (
              <div key={`s${i}`} className={css.sel} style={sz(rectOf(el))}>
                {(selEls.length === 1 || i === 0) && <span className={css.selLabel} data-inside={rectOf(el).y * zoom < 20 || undefined}>{selEls.length > 1 ? `${selEls.length}個を選択中` : label(el)}</span>}
              </div>
            ))}
            {[drop, fileDrop?.kind === 'insert' ? fileDrop.drop : null].map((dr, i) =>
              dr ? (
                <div key={`d${i}`} className={css.dropLine} data-dir={dr.line.w ? 'h' : 'v'} style={{ left: dr.line.x * zoom, top: dr.line.y * zoom, width: dr.line.w * zoom || 3, height: dr.line.h * zoom || 3 }}>
                  <span>{dr.label}</span>
                </div>
              ) : null,
            )}
            {fileDrop && fileDrop.kind !== 'insert' && (
              <div className={css.fileTarget} style={sz(fileDrop.box)}>
                <span>{fileDrop.kind === 'replace' ? 'この画像を置換' : `背景に設定（${fileDrop.name}）`}</span>
              </div>
            )}
            {cropEl && <CropOverlay el={cropEl} rect={sz(rectOf(cropEl))} zoom={zoom} />}
          </div>
          {oneImg && !cropping && <ResizeHandle el={oneImg} path={oneImg.getAttribute('data-pe')!} rect={sz(rectOf(oneImg))} zoom={zoom} />}
        </div>
        {offscreen && (
          <button type="button" className={css.offscreen} data-dir={offscreen} onClick={scrollToFocus}>
            {offscreen === 'up' ? '↑' : '↓'} {focus?.elements.length}件の対象が{offscreen === 'up' ? '上' : '下'}にあります（クリックで移動）
          </button>
        )}
      </div>
      {one && oneNode && sc && stageRef.current && (
        <div className={css.barLayer} style={{ top: sc.offsetTop, width: sc.clientWidth, height: sc.clientHeight }}>
          <NearBox box={toView(sz(rectOf(one)))} view={{ w: sc.clientWidth, h: sc.clientHeight }} pin={cropping === oneNode.path}>
            {cropping === oneNode.path ? <CropBar path={oneNode.path} /> : <ElementBar el={one} canEditText={textEditable(one)} onEditText={() => startTextEdit(one)} path={oneNode.path} />}
          </NearBox>
        </div>
      )}
    </div>
  );
}

// 選んだ要素の近くに出す部品の置き場所（要素を覆わないように。IM-08）
// 位置：要素の下 → 入らなければ上 → それも無理なら（大きな要素）見えている範囲の下端。左右も見えている範囲に収める
// pin：対象が画面の外にあっても、表示の中に出し続ける（切り抜きの完了・キャンセルを見失わない）
function NearBox({ box, view, pin, children }: { box: { left: number; top: number; width: number; height: number }; view: { w: number; h: number }; pin?: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    const b = ref.current;
    if (!b) return;
    const next = { w: b.offsetWidth, h: b.offsetHeight };
    if (!size || size.w !== next.w || size.h !== next.h) setSize(next);
  });
  const GAP = 8;
  const EDGE = 6;
  const bw = size?.w ?? 0;
  const bh = size?.h ?? 36;
  const bottom = box.top + box.height;
  const visible = bottom > 0 && box.top < view.h && box.left + box.width > 0 && box.left < view.w;
  let top: number;
  if (bottom + GAP + bh <= view.h - EDGE && bottom >= 0) top = bottom + GAP;
  else if (box.top - GAP - bh >= EDGE && box.top <= view.h) top = box.top - GAP - bh;
  else top = Math.min(view.h - EDGE - bh, Math.max(EDGE, bottom - bh - GAP));
  const left = Math.min(Math.max(EDGE, box.left), Math.max(EDGE, view.w - EDGE - bw));
  return (
    <div ref={ref} className={css.near} style={{ left, top, maxWidth: view.w - EDGE * 2, visibility: size && (visible || pin) ? 'visible' : 'hidden' }} data-down={top < view.h / 2 || undefined}>
      {children}
    </div>
  );
}

// 選んだ要素の近くの操作ボタン（UI デザイン 02：テキスト編集・太さ・配置・コードで見る）
// 画像：差し替え・切り抜き・代替テキスト（IM-08）。入れ物（セクションなど）：背景画像（IM-05）
function ElementBar({ el, canEditText, onEditText, path }: { el: Element; canEditText: boolean; onEditText(): void; path: string }) {
  const [menu, setMenu] = useState<'replace' | 'bg' | null>(null);
  useEffect(() => setMenu(null), [path]);
  const n = pageDoc(useStudio.getState())?.byPath.get(path);
  if (!n || n.tag === 'body') return null;
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const bold = parseInt(cs.fontWeight, 10) >= 600;
  const align = cs.textAlign;
  const nextAlign = align === 'center' ? 'right' : align === 'right' || align === 'end' ? 'left' : 'center';
  const ALIGN_LABEL: Record<string, string> = { left: '左揃え', center: '中央揃え', right: '右揃え' };
  const isImg = n.tag === 'img';
  const bgOk = BG_TAGS.has(n.tag);
  const bg = bgOk ? backgroundOf(path) : null;
  const openCode = () => {
    const s = useStudio.getState();
    s.openCode();
    s.openFile(s.page, n.start);
  };
  const choose = (src: ImageSource | null) => {
    const which = menu;
    setMenu(null);
    if (which === 'replace') void replaceImage(path, src);
    else if (which === 'bg') void setBackground(path, src);
  };
  return (
    <div className={css.bar} onMouseDown={(e) => e.preventDefault()}>
      <span className={css.barName} title={TAG_LABEL[n.tag] ?? n.tag}>
        {TAG_LABEL[n.tag] ?? n.tag}
      </span>
      {canEditText && (
        <button type="button" onClick={onEditText}>
          テキスト編集
        </button>
      )}
      {n.hasText && (
        <button type="button" aria-pressed={bold} onClick={() => setStyleValue(path, 'font-weight', bold ? '400' : '700')}>
          太さ
        </button>
      )}
      {n.hasText && (
        <button type="button" title={`${ALIGN_LABEL[nextAlign]}にする`} onClick={() => setStyleValue(path, 'text-align', nextAlign)}>
          配置：{ALIGN_LABEL[align === 'start' ? 'left' : align === 'end' ? 'right' : align] ?? align}
        </button>
      )}
      {n.tag === 'a' && (
        <button type="button" onClick={() => useStudio.getState().showRight('attrs')}>
          リンク先
        </button>
      )}
      {isImg && (
        <>
          <button type="button" aria-expanded={menu === 'replace'} onClick={() => setMenu(menu === 'replace' ? null : 'replace')} title="別の画像に替える（大きさ・配置・リンクはそのまま）">
            差し替え
          </button>
          <button type="button" onClick={() => startCrop(path)} title="表示する範囲を決める（ダブルクリックでも）">
            切り抜き
          </button>
          <button type="button" onClick={() => { const s = useStudio.getState(); s.showRight('style'); s.set({ focusAlt: s.focusAlt + 1 }); }}>
            代替テキスト
          </button>
        </>
      )}
      {bgOk && !isImg && (
        <button type="button" aria-expanded={menu === 'bg'} onClick={() => setMenu(menu === 'bg' ? null : 'bg')} title="この要素の背景に画像を敷く（中の文字や要素はそのまま）">
          背景画像{bg ? '：あり' : ''}
        </button>
      )}
      <button type="button" onClick={openCode} className={css.barCode}>
        コードで見る
      </button>
      <button type="button" title="削除（Delete）" onClick={deleteSelected}>
        削除
      </button>
      {menu && <ImageMenu title={menu === 'replace' ? 'この画像を置換' : '背景に設定'} onChoose={choose} onClose={() => setMenu(null)} onRemove={menu === 'bg' && bg ? () => { setMenu(null); removeBackground(path); } : undefined} />}
    </div>
  );
}

// 画像を選ぶ：パソコンから、またはプロジェクトの素材から（IM-06）
function ImageMenu({ title, onChoose, onClose, onRemove }: { title: string; onChoose(src: ImageSource | null): void; onClose(): void; onRemove?: () => void }) {
  const project = useStudio((s) => s.project);
  const list = imageAssets();
  const url = useMemo(() => assetUrlFor(project?.assets ?? {}, editScope(project?.id ?? '')), [project?.assets, project?.id]);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      onClose();
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  return (
    <div className={css.menu} role="dialog" aria-label={title}>
      <h4>{title}</h4>
      <button type="button" className={css.menuBtn} onClick={() => onChoose(null)}>
        パソコンから選ぶ…
      </button>
      {list.length > 0 && <h4>このサイトの素材から</h4>}
      <div className={css.thumbs}>
        {list.map((a) => (
          <button key={a} type="button" className={css.thumb} onClick={() => onChoose(a)} title={a}>
            <img src={url(a) ?? ''} alt={a} />
          </button>
        ))}
      </div>
      {onRemove && (
        <button type="button" className={css.menuBtn} data-danger onClick={onRemove} style={{ marginTop: 8 }}>
          背景の画像を外す
        </button>
      )}
    </div>
  );
}
