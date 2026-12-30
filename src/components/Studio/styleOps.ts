// 画面（Style Trace・操作ボタン）からスタイルを変える操作。
// 選んでいる画面幅（PC・タブレット・スマホ）と状態（Default・Hover など）の範囲にだけ書く（ST-10・ST-11）。
import { lineOf, type CssDecl } from '../../doc/css';
import { classList, parseHtml } from '../../doc/html';
import { renderPage } from '../../doc/render';
import { autoScope, classUsage, removeStyle, setInline, setStyle, sharedTarget, singleClass, toggleStyle, type Scope, type StyleContext } from '../../doc/styleEdit';
import { pageList } from '../../doc/types';
import { blockedBy, DEVICE_MEDIA, deviceOf, docOf, pageDoc, useStudio } from '../../store/studio';
import { toast } from '../common/Toast';
import { traceOf, useFrame } from './bridge';

const st = () => useStudio.getState();

export function styleContext(path: string): StyleContext | null {
  const s = st();
  const doc = pageDoc(s);
  const node = doc?.byPath.get(path);
  const t = traceOf(path, s.styleState);
  if (!node || !t || !s.project) return null;
  return { files: s.project.files, page: s.page, node, trace: t.trace, sheets: useFrame.getState().sheets, state: s.styleState, media: DEVICE_MEDIA[deviceOf(s.viewWidth)] };
}

const domCache = new Map<string, Document>();
function countIn(html: string, sel: string): number {
  let d = domCache.get(html);
  if (!d) {
    d = new DOMParser().parseFromString(html, 'text/html');
    if (domCache.size > 20) domCache.delete(domCache.keys().next().value as string);
    domCache.set(html, d);
  }
  try {
    return d.querySelectorAll(sel).length;
  } catch {
    return 0;
  }
}

export interface SharedInfo {
  selector: string; // 共通で書き換えるセレクター（'' = 共通の定義がない）
  base: string;
  count: number; // プロジェクト全体で当てはまる要素の数
  file: string | null;
  line: number | null;
  hasSingle: boolean; // すでにこの要素だけのクラスがある
  tag: string;
}

// 「共通（.title 3件）」の表示用
export function sharedInfo(path: string): SharedInfo | null {
  const ctx = styleContext(path);
  if (!ctx) return null;
  const t = sharedTarget(ctx, null);
  const base = t.rule?.base ?? t.selector.replace(/:(hover|active|focus|disabled)\b/g, '');
  let count = 0;
  if (base) {
    const s = st();
    for (const pg of pageList(s.project!)) {
      if (pg === s.page) count += useFrame.getState().doc?.querySelectorAll(base).length ?? 0;
      else count += countIn(renderPage(s.project!.files, pg, { mode: 'thumb', assetUrl: () => null }).html, base);
    }
  }
  const usage = classUsage(ctx.files);
  return {
    selector: t.selector,
    base,
    count,
    file: t.rule?.file ?? null,
    line: t.rule ? lineOf(ctx.files[t.rule.file], t.rule.rule.selStart) : null,
    hasSingle: !!singleClass(ctx.node, usage) && classList(ctx.node).length > 1,
    tag: ctx.node.tag,
  };
}

// 共通・この要素だけの、今の選択（自動のときは、ほかの要素に影響しない方）
export function effectiveScope(info: SharedInfo | null): Scope {
  const s = st().scope;
  if (s) return s;
  return autoScope(info, info?.tag ?? '');
}

function canWrite(files: string[]): boolean {
  const s = st();
  for (const f of files) {
    const e = blockedBy(s, f);
    if (e) {
      toast.warn(`${f} にエラーがあるため書き換えられません。コードを直すと続けられます（ST-15）`);
      return false;
    }
  }
  return true;
}

// 値を変える。key が同じ間は、元に戻すときに1回にまとめる（ドラッグ・入力中。ST-16）
export function setStyleValue(path: string, prop: string, value: string, opts: { key?: string; scope?: Scope } = {}) {
  const paths = st().selected.includes(path) && st().selected.length > 1 ? st().selected : [path];
  let files: Record<string, string> = {};
  let at: { file: string; offset: number } | undefined;
  let before = '';
  for (const p of paths) {
    const ctx = styleContext(p);
    if (!ctx) continue;
    ctx.files = { ...ctx.files, ...files };
    // 前の要素の書き換えで HTML が変わったら、要素を読み直す
    if (files[ctx.page]) ctx.node = parseHtml(ctx.files[ctx.page]).byPath.get(p) ?? ctx.node;
    if (!before) before = ctx.trace.props.get(prop)?.find((d) => d.status === 'applied' || d.status === 'inherited')?.value ?? '';
    const scope = opts.scope ?? effectiveScope(sharedInfo(p));
    const r = setStyle(ctx, prop, value, scope);
    if (!canWrite(Object.keys(r.files))) return;
    files = { ...files, ...r.files };
    at = r.at ?? at;
  }
  if (!Object.keys(files).length) return;
  st().applyFiles(files, { origin: 'canvas', key: opts.key ?? `style:${paths.join(',')}:${prop}` });
  st().set({ lastChange: { prop, before, after: value } });
  if (at && st().codeOpen) st().revealAt(at.file, at.offset);
}

// 書くと HTML も書き換わるか（クラスを足す・style 属性に書くとき）。
// 文字の編集中に HTML が変わると、キャンバスが書き直されて編集中の文字が消えるので、そのときは書かない（UX-02.3-02）
export function styleChangesHtml(path: string, prop: string, value: string): boolean {
  const ctx = styleContext(path);
  if (!ctx) return true;
  const r = setStyle(ctx, prop, value, effectiveScope(sharedInfo(path)));
  return Object.keys(r.files).some((f) => !f.endsWith('.css'));
}

export function removeDeclaration(file: string | null, decl: CssDecl, path: string) {
  if (file === null) {
    const s = st();
    const n = pageDoc(s)?.byPath.get(path);
    if (!n || !canWrite([s.page])) return;
    s.applyFiles({ [s.page]: setInline(s.project!.files[s.page], n, decl.prop, null) }, { origin: 'canvas' });
    return;
  }
  if (!canWrite([file])) return;
  st().applyFiles(removeStyle(st().project!.files, file, decl), { origin: 'canvas' });
}

export function toggleDeclaration(file: string, decl: CssDecl) {
  if (!canWrite([file])) return;
  st().applyFiles(toggleStyle(st().project!.files, file, decl), { origin: 'canvas' });
}

export function goToCode(file: string, offset: number) {
  const s = st();
  s.openCode();
  s.openFile(file, offset);
}

export function nodeLine(path: string): number | null {
  const s = st();
  const n = pageDoc(s)?.byPath.get(path);
  return n ? lineOf(s.project!.files[s.page], n.start) : null;
}

export { docOf };
