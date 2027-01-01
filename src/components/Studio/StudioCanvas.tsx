// キャンバス：表示中のページを iframe に実際の HTML / CSS で表示し、その上に枠を重ねる。
// - 選んだ要素：インディゴの枠と名前（h1.title 56px）、近くに操作ボタン
// - Code Focus：琥珀色の枠（コードのカーソル位置に対応する要素。CF-02）
// - ドラッグ：要素の並び替え・追加。入る場所に線と親要素の名前を出す（IM-03 と同じ見せ方）
// 枠は iframe の外の別の層に描くので、制作物は変えない（CF-12）。
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../doc/assetUrls';
import { nodeName } from '../../doc/html';
import { pageLabel, pageList } from '../../doc/types';
import { renderPage, rewriteCssUrls } from '../../doc/render';
import type { Snippet } from '../../doc/snippets';
import { DEVICE_LABEL, DEVICE_WIDTH, deviceOf, pageDoc, renderFiles, useStudio, type Device } from '../../store/studio';
import { ICONS } from '../Shell/icons';
import { Icon } from '../common/Fields';
import { commitText, insertSnippet, moveElement } from './actions';
import { BG_TAGS, hasFiles, imageFilesOf, insertImages, replaceImage, setBackground, type ImageSource } from './imageOps';
import { ASSET_DRAG, isAssetDrag } from './assetOps';
import { CropOverlay, dropCrop, ResizeHandle, startCrop, useCrop, useCropKeys } from './ImageTools';
import { toast } from '../common/Toast';
import { useFrame } from './bridge';
import { computeFocus, type FocusResult } from './codeFocus';
import { CanvasMenu, closeCanvasMenu, PressMarks, useCanvasMenu } from './CanvasMenu';
import css from './Canvas.module.css';
import { PlaceHint } from './Add/PlaceHint';
import { friendly } from './words';
import { freeMouseDown } from './Free/freeGestures';
import { useLesson } from './Guide/lessonSteps';
import { mdPathOf, openMd, useWrite } from './Change/mdWrite';
import { areaPathOf, boxIn, dropFresh, innerOf, insertFreeSection, insertImageAt, isAreaEl, isFreeEl, isFreshText, isWrapperEl, overflowOf, setAreaHeight, useFree } from './Free/freeOps';
import { gridFitButton, gridSettle, isGridPath, lineCount } from './Free/gridOps';
import { AreaHandle, FreeHandles, FreeOverlay, useFreeCursor } from './Free/FreeOverlay';
import { insertFreeSnippet, insertSnippetAuto } from './Free/freeSnippets';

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

// 画像ファイルをドラッグしているときの行き先（IM-03〜05）。free：自由配置のエリアの、その場所に置く（UX-02）
type FileDrop = { kind: 'insert'; drop: Drop } | { kind: 'replace'; path: string; box: Box } | { kind: 'background'; path: string; box: Box; name: string } | { kind: 'free'; area: string; at: { x: number; y: number }; box: Box };

// 押した・落とした場所の、自由配置のエリア（中の要素の上でも、そのエリア）
function freeAreaAt(el: Element | null): HTMLElement | null {
  for (let c: Element | null = el; c; c = c.parentElement) {
    if (isAreaEl(c)) return c;
  }
  return null;
}

function fileTargetAt(doc: Document, x: number, y: number, shift: boolean): FileDrop | null {
  const el = peOf(doc.elementFromPoint(x, y));
  if (el?.tagName === 'IMG') return { kind: 'replace', path: el.getAttribute('data-pe')!, box: rectOf(el) };
  const area = !shift ? freeAreaAt(el) : null;
  if (area) {
    const inner = innerOf(area);
    return { kind: 'free', area: area.getAttribute('data-pe')!, at: { x: x - inner.x, y: y - inner.y }, box: { x: x - 4, y: y - 4, w: 8, h: 8 } };
  }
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
  if (t.kind === 'free') {
    await insertImageAt(t.area, { x: t.at.x, y: t.at.y, w: 0, h: 0 }, one);
  } else if (t.kind === 'insert') {
    const parent = pageDoc(useStudio.getState())?.byPath.get(t.drop.parent);
    if (parent) await insertImages({ parent, index: t.drop.index }, files);
  } else if (t.kind === 'replace') {
    if (typeof files !== 'string' && files.length > 1) toast.info('置き換えには1枚目の画像を使いました');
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
export function textEditable(el: Element): boolean {
  if (el.tagName === 'BODY' || /^(IMG|INPUT|TEXTAREA|SELECT|HR|BR|VIDEO|IFRAME|SVG)$/.test(el.tagName)) return false;
  if (![...el.children].every((c) => INLINE.has(c.tagName.toLowerCase()))) return false;
  return !!el.textContent?.trim() || el.children.length === 0;
}

function rectOf(el: Element): Box {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

// Firefox は、ページの外までドラッグすると、できごとの相手（target）を要素ではなく document にする
const elementOf = (t: EventTarget | null): Element | null => (t && typeof (t as Element).closest === 'function' ? (t as Element) : null);

function peOf(t: EventTarget | null): Element | null {
  return elementOf(t)?.closest('[data-pe]') ?? null;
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

// once：「マークダウン」の部品で置いたばかりの文字だけ
const writesMd = (el: Element) => {
  if (useLesson.getState().projectId) return false; // チュートリアルでは、いつも「ふつう」で書く
  const w = useWrite.getState();
  return w.mode === 'md' || (w.once && useFree.getState().fresh === el.getAttribute('data-pe'));
};

// 上部固定ツールバーから文字の編集を始める・終える（UX-02.3-02）。キャンバスが開いている間だけ使える
let textEdit: ((path: string) => void) | null = null;
// 文字の書き換えを始めたとき 1 行だったボタン（書き換えで折り返したら広げる。UX-03）
let oneLineButton: string | null = null;
export function startTextEditAt(path: string) {
  textEdit?.(path);
}
// 編集を終える：編集中の要素からフォーカスを外す（いつもの「ほかの所をクリックした」ときと同じ確定のしかた）
export function finishTextEdit() {
  const path = useStudio.getState().editingText;
  const el = path ? useFrame.getState().doc?.querySelector<HTMLElement>(`[data-pe="${path}"]`) : null;
  el?.blur();
}
// 日本語などを変換している途中か（ツールバーで書くと、未確定の文字が消えたり確定したりするのを防ぐ）
let composing = false;
export const isComposing = () => composing;

// 「要素追加」からのドラッグ（パネルからキャンバスへ）
let externalDrag: ((sn: Snippet, e: PointerEvent, onTap?: () => void) => void) | null = null;
// onTap：動かさずに押したときの動き（なければ、選んでいるものの後ろに足す）
export function startSnippetDrag(sn: Snippet, e: PointerEvent, onTap?: () => void) {
  externalDrag?.(sn, e, onTap);
}

export function StudioCanvas() {
  const project = useStudio((s) => s.project);
  const page = useStudio((s) => s.page);
  const errors = useStudio((s) => s.errors);
  const good = useStudio((s) => s.good);
  const selected = useStudio((s) => s.selected);
  const hover = useStudio((s) => s.hover);
  const viewWidth = useStudio((s) => s.viewWidth);
  const tool = useFree((f) => f.tool);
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
  const [fine, setFine] = useState(false); // 幅を数字で決める操作を出しているか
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
        // 置いたばかりの文字を空のまま確定したら、置かない（UX-02）
        if (useFree.getState().fresh === path && isFreshText(el.textContent ?? '') && dropFresh(path)) return;
        useFree.getState().set({ fresh: null });
        if (isFreeEl(el)) {
          // 文字が増えてエリアの下にはみ出したら、同じ 1 回の操作としてエリアを伸ばす
          // 1 行だったボタンが折り返したら、同じ 1 回の操作として 1 行で入る幅に広げる（UX-03）
          const key = `text:${path}:${Date.now()}`;
          const area = areaPathOf(path);
          const widen = oneLineButton === path && isGridPath(area);
          oneLineButton = null;
          if (commitText(path, el.innerHTML, key)) useFree.getState().set({ autoFit: { area, key }, widen: widen ? { area, path, key } : null });
        } else commitText(path, el.innerHTML);
      }
    };
    d.addEventListener('mousemove', (e) => {
      if (down && !dragging && Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5 && down.el.tagName !== 'BODY' && !st().editingText) dragging = true;
      if (dragging && down) {
        setDrop(dropAt(d, e.clientX, e.clientY, down.el));
        return;
      }
      const el0 = peOf(e.target);
      // 独立した列の入れ物（案D-3 の内部のもの）は、エリアとして扱う
      const el = el0 && isWrapperEl(el0) ? el0.parentElement : el0;
      st().setHover(el?.getAttribute('data-pe') ?? null);
    });
    d.addEventListener('mouseleave', () => st().setHover(null));
    d.addEventListener('mousedown', (e) => {
      closeCanvasMenu();
      const target = elementOf(e.target);
      const editing = st().editingText;
      if (editing && target?.closest('[data-pe-editing]')) return; // 文字の編集中はそのまま
      if (editing) finishEditing();
      e.preventDefault();
      if (e.button === 2) return; // 右クリックは、contextmenu で受ける（動かし始めない）
      const el = peOf(target);
      // 自由配置のエリアの中：動かす・範囲選択・置く（UX-02）
      if (freeMouseDown(d, e, el)) {
        (d.defaultView ?? window).focus();
        return;
      }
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
      if (!elementOf(e.target)?.closest('[data-pe-editing]')) e.preventDefault();
    });
    d.addEventListener('submit', (e) => e.preventDefault());
    // 右クリック：押したものを選んで、できることのメニューを出す（文字の書き換え中・切り抜き中・置く場所を選んでいる間は出さない）
    d.addEventListener('contextmenu', (e) => {
      if (st().editingText) return;
      e.preventDefault();
      if (st().cropping || useFree.getState().tool !== 'select') return;
      let el = peOf(e.target);
      for (let c: Element | null = el; c; c = c.parentElement) if (isFreeEl(c)) { el = c; break; }
      if (el && isWrapperEl(el)) el = el.parentElement;
      const path = el?.getAttribute('data-pe');
      const f = frameRef.current;
      if (!path || !f) return;
      if (!st().selected.includes(path)) st().select([path]);
      const r = f.getBoundingClientRect();
      const z = r.width / f.offsetWidth || 1;
      useCanvasMenu.setState({ at: { x: r.left + e.clientX * z, y: r.top + e.clientY * z } });
    });
    d.addEventListener('dblclick', (e) => {
      const el = peOf(e.target);
      if (el?.tagName === 'IMG') return startCrop(el.getAttribute('data-pe')!); // 画像はダブルクリックで切り抜き（IM-08）
      if (!el || (!textEditable(el) && !(writesMd(el) && mdPathOf(el)))) return;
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
      if (!files.length) return toast.warn('画像のファイルではないため、追加しませんでした（PNG・JPEG・GIF・WebP・SVG・AVIF が使えます）');
      if (t) void dropImages(t, files);
    });
    d.addEventListener('paste', (e) => {
      if (st().editingText) {
        // 文字の編集中は、画像は貼り付けない（文字だけ）
        if (imageFilesOf(e.clipboardData).length) {
          e.preventDefault();
          toast.warn('文字の編集中は画像を貼り付けられません。編集を終えてから貼り付けてください');
        }
        return;
      }
      window.dispatchEvent(new CustomEvent('pe-paste', { detail: e }));
    });
    d.addEventListener('keydown', (e) => {
      if (st().editingText) {
        // 日本語の変換中のキー（変換を決める Enter・取り消す Esc）は、変換のためのもの。書き換えの操作にしない
        if (composing || e.isComposing || e.keyCode === 229) return;
        if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
          e.preventDefault();
          finishEditing();
        } else if (e.key === 'Enter' && !e.shiftKey && /^(A|BUTTON|H[1-6])$/.test(d.querySelector('[data-pe-editing]')?.tagName ?? '')) {
          e.preventDefault(); // ボタン・リンク・見出しは 1 行がふつうなので、Enter で決める（改行は Shift + Enter）
          finishEditing();
        } else if (e.key === 'Enter') {
          e.preventDefault();
          d.execCommand('insertLineBreak');
          // 文章：Enter は段落を分ける（1 行あける）。Shift + Enter は改行だけ
          if (!e.shiftKey && d.querySelector('[data-pe-editing]')?.tagName === 'P') d.execCommand('insertLineBreak');
        }
        return;
      }
      // ショートカットはアプリ側で受ける
      // document に送る（ふつうのキー入力と同じく、window の capture → bubble の順に届く。メニューや切り抜きが先に受け止められる）
      document.dispatchEvent(new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true }));
      // 貼り付け（Ctrl + V）は止めない（paste のできごとで画像・要素を貼り付ける）
      if (['Delete', 'Backspace', 'Escape'].includes(e.key) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() !== 'v')) e.preventDefault();
    });
    composing = false;
    d.addEventListener('compositionstart', () => (composing = true));
    d.addEventListener('compositionend', () => (composing = false));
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
    // 自由配置：置いたばかりの文字の入力を始める・文字が増えたエリアを伸ばす（UX-02）
    const fr = useFree.getState();
    if (fr.editAfter) {
      const el = d.querySelector(`[data-pe="${fr.editAfter}"]`);
      fr.set({ editAfter: null });
      if (el) startTextEdit(el);
    }
    // ボタンを広げたら、エリアの高さは広げたあとの描き直しで確かめる
    let widened = false;
    if (fr.widen) {
      const job = fr.widen;
      fr.set({ widen: null });
      widened = gridFitButton(job.area, job.path, job.key);
    }
    if (fr.autoFit && !widened) {
      const a = d.querySelector(`[data-pe="${fr.autoFit.area}"]`);
      const job = fr.autoFit;
      fr.set({ autoFit: null });
      if (a && overflowOf(a).some((o) => o.side === 'bottom')) setAreaHeight(job.area, 'fit', job.key);
    }
    if (fr.settle) {
      const job = fr.settle;
      fr.set({ settle: null });
      // iframe の中の要素なので instanceof HTMLElement では見分けられない
      const a = d.querySelector<HTMLElement>(`[data-pe="${job.area}"]`);
      if (a) {
        const inner = innerOf(a);
        const fix = job.items.flatMap((it) => {
          const el = a.querySelector(`.${CSS.escape(it.id)}`);
          if (!el) return [];
          const dy = it.vy - boxIn(el, inner).y;
          // 置いた位置より上に出たときだけ直す（入れ物の作り直しで、上の文章の伸びの分が消えたとき）
          // 下に押されたのは、上の文章が伸びた分で、決めたとおりの動き。直すと文章に重なる
          return dy > 0.75 && dy < 400 ? [{ id: it.id, dy }] : [];
        });
        if (fix.length) gridSettle(job.area, fix, job.key, job.label);
      }
    }
  }, [rendered, page, files, assetUrl, attach, measure]);

  useEffect(() => measure(), [viewWidth, zoom, measure]);

  // 文字の直接編集を始める
  const startTextEdit = (el: Element) => {
    // 書き方が「マークダウン」なら、右のパネルで書く（使えない文章は、いつもどおりページの上で）
    if (writesMd(el)) {
      const md = mdPathOf(el);
      useWrite.setState({ once: false });
      if (md) return openMd(md);
    }
    const path = el.getAttribute('data-pe')!;
    // 書き換える前に 1 行のボタンだったか（もともと 2 行以上のボタンは、幅を変えない）
    oneLineButton = isFreeEl(el) && /^(A|BUTTON)$/.test(el.tagName) && lineCount(el) === 1 ? path : null;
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

  useEffect(() => {
    textEdit = (path) => {
      const el = frameRef.current?.contentDocument?.querySelector(`[data-pe="${path}"]`);
      if (el && (textEditable(el) || (writesMd(el) && mdPathOf(el)))) startTextEdit(el);
    };
    return () => {
      textEdit = null;
    };
  });

  // パネルからのドラッグ
  useEffect(() => {
    externalDrag = (sn, e, onTap) => {
      const f = frameRef.current;
      const d = f?.contentDocument;
      if (!f || !d) return;
      const target = e.target as Element;
      target.setPointerCapture?.(e.pointerId);
      let moved = false;
      let last: Drop | null = null;
      let freeTarget: { area: string; at: { x: number; y: number } } | null = null;
      const toFrame = (ev: PointerEvent) => {
        const r = f.getBoundingClientRect();
        const z = r.width / f.offsetWidth || 1;
        return { x: (ev.clientX - r.left) / z, y: (ev.clientY - r.top) / z, inside: ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom };
      };
      const move = (ev: PointerEvent) => {
        if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) > 4) moved = true;
        const p = toFrame(ev);
        // 自由配置のエリアの上なら、その場所に置く（線は出さず、置く場所に枠を出す）
        const area = p.inside ? freeAreaAt(peOf(d.elementFromPoint(p.x, p.y))) : null;
        if (area) {
          const inner = innerOf(area);
          freeTarget = { area: area.getAttribute('data-pe')!, at: { x: p.x - inner.x, y: p.y - inner.y } };
          last = null;
          setDrop(null);
          useFree.getState().set({ draft: { x: p.x, y: p.y, w: 120, h: 32 } });
          return;
        }
        freeTarget = null;
        useFree.getState().set({ draft: null });
        last = p.inside ? dropAt(d, p.x, p.y, null) : null;
        setDrop(last);
      };
      const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('keydown', esc);
        useFree.getState().set({ draft: null });
        setDrop(null);
        const fa = freeTarget;
        if (moved && fa) return insertFreeSnippet(sn, fa.area, fa.at);
        if (!moved) (onTap ?? (() => insertSnippetAuto(sn)))();
        else if (last) {
          const doc = pageDoc(useStudio.getState());
          const parent = doc?.byPath.get(last.parent);
          if (parent && sn.id === 'free-section') insertFreeSection({ parent, index: last.index });
          else if (parent) insertSnippet(sn, { parent, index: last.index });
        }
      };
      const esc = (ev: KeyboardEvent) => {
        if (ev.key !== 'Escape') return;
        last = null;
        freeTarget = null;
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
  useFreeCursor(frameDoc);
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

  // 選んだものの札：ふだんは見て分かる名前（大見出し・ボタン・画像）。コードを開いているときは、h1.title のような名前と文字の大きさ
  const label = (el: Element) => {
    const path = el.getAttribute('data-pe')!;
    const n = doc?.byPath.get(path);
    if (!codeOpen) return n ? friendly(n) : el.tagName.toLowerCase();
    const fs = el.ownerDocument.defaultView?.getComputedStyle(el).fontSize;
    return `${n ? nodeName(n) : el.tagName.toLowerCase()}${n?.hasText && fs ? ` ${Math.round(parseFloat(fs))}px` : ''}`;
  };

  const device = deviceOf(viewWidth);
  const setW = (w: number) => useStudio.getState().setLayout({ viewWidth: Math.min(1920, Math.max(320, Math.round(w) || 320)) });
  const one = selEls.length === 1 && !editingText ? selEls[0] : null;
  const oneImg = one?.tagName === 'IMG' ? (one as HTMLImageElement) : null;
  const cropEl = cropping && oneImg?.getAttribute('data-pe') === cropping ? oneImg : null;
  // 自由配置（UX-02）：エリアの中の要素・エリア・複数選択
  const freeOne = one && isFreeEl(one) ? (one as HTMLElement) : null;
  const placing = tool !== 'select';
  const areaOne = one && isAreaEl(one) ? (one as HTMLElement) : null;

  return (
    <div className={css.wrap}>
      {/* キャンバスの上の帯：表示の操作（ページ・端末・表示幅・倍率）。UX-02.3-02 で 2 段目から移した */}
      {/* 置くものを選んでいる間は、同じ帯に置く案内を出す（ページの上に重ねない。キャンバスの位置も動かさない。UX-03） */}
      {placing ? (
        <PlaceHint />
      ) : (
      <div className={css.head}>
        <select className={css.pageSelect} value={page} onChange={(e) => useStudio.getState().setPage(e.target.value)} aria-label="編集するページ" title={`編集するページ：${project ? pageLabel(project, page) : ''}（${page}）。ページを切り替えます`}>
          {project &&
            pageList(project).map((p) => (
              <option key={p} value={p}>
                {pageLabel(project, p)}
              </option>
            ))}
        </select>
        <span className={css.headSep} />
        <span className={`${css.unit} ${css.viewWord}`}>見る画面</span>
        {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
          <button key={d} type="button" className={css.chip} aria-label={DEVICE_LABEL[d]} aria-pressed={device === d} onClick={() => setW(DEVICE_WIDTH[d])} title={`${DEVICE_LABEL[d]}：${DEVICE_LABEL[d]}での見え方にします。${d === 'pc' ? 'ここで変えた見た目は、すべての画面に効きます' : 'ここで見た目を変えると、この画面の大きさにだけ効きます'}`}>
            <Icon path={d === 'pc' ? ICONS.desktop : d === 'tablet' ? ICONS.tablet : ICONS.mobile} size={14} />
            <span className={css.chipText}>{DEVICE_LABEL[d]}</span>
          </button>
        ))}
        <button type="button" className={css.chip} aria-expanded={fine} onClick={() => setFine(!fine)} title="幅を数字で決める：PC・タブレット・スマホ以外の幅でも、見え方を確かめられます">
          幅 {viewWidth}px {fine ? '▴' : '▾'}
        </button>
        {fine && (
          <>
            <input type="range" className={css.range} min={320} max={1920} value={viewWidth} onChange={(e) => setW(Number(e.target.value))} aria-label="表示の幅" />
            <input type="number" className={css.num} min={320} max={1920} value={viewWidth} onChange={(e) => setW(Number(e.target.value))} aria-label="表示の幅（px）" />
            <span className={css.unit}>px</span>
          </>
        )}
        {errors[page] && <span className={css.warn} title="コードの誤り：コードに直す所があるため、最後に正しかった表示のままです。下の帯から、その行を開けます">コードに直す所があります</span>}
        <span className={css.zoom} title="縮小表示：画面に入るように、自動で縮めて見せています。サイトの大きさは変わりません">
          <span className={css.zoomWord}>縮小表示 </span>
          {Math.round(zoom * 100)}%
        </span>
      </div>
      )}
      <div className={css.scroll} ref={scrollRef} onScroll={() => setTick((t) => t + 1)}>
        <div ref={stageRef} className={css.stage} style={{ width: viewWidth * zoom, height: docH * zoom }} data-tip-page>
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
              <div key={`s${i}`} className={css.sel} style={sz(rectOf(el))} data-tip-avoid>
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
                <span>{fileDrop.kind === 'replace' ? 'この画像を置換' : fileDrop.kind === 'free' ? 'ここに画像を置く' : `背景に設定（${fileDrop.name}）`}</span>
              </div>
            )}
            {cropEl && <CropOverlay el={cropEl} rect={sz(rectOf(cropEl))} zoom={zoom} />}
            <FreeOverlay doc={frameDoc} zoom={zoom} sz={sz} selected={selected} />
          </div>
          {!placing && !cropping && <PressMarks doc={frameDoc} sz={sz} rectOf={rectOf} hover={hover} />}
          {oneImg && !cropping && !freeOne && <ResizeHandle el={oneImg} path={oneImg.getAttribute('data-pe')!} rect={sz(rectOf(oneImg))} zoom={zoom} />}
          {freeOne && !cropping && <FreeHandles el={freeOne} zoom={zoom} sz={sz} />}
          {areaOne && <AreaHandle el={areaOne} zoom={zoom} sz={sz} />}
        </div>
        {offscreen && (
          <button type="button" className={css.offscreen} data-dir={offscreen} onClick={scrollToFocus}>
            {offscreen === 'up' ? '↑' : '↓'} {focus?.elements.length}件の対象が{offscreen === 'up' ? '上' : '下'}にあります（クリックで移動）
          </button>
        )}
      </div>
      <CanvasMenu />
    </div>
  );
}
