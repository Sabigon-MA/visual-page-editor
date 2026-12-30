// 「要素追加」の部品を、自由配置のエリアに置く（UX-02）。エリアの外は今までどおり、HTML の流れに入れる
import { parseCss } from '../../../doc/css';
import { FREE_CLASS, isFreeArea, newPeClass, takenPeClasses } from '../../../doc/free';
import { insertNode, type HNode } from '../../../doc/html';
import { missingCss, type Snippet } from '../../../doc/snippets';
import { docOf, pageDoc, useStudio } from '../../../store/studio';
import { toast } from '../../common/Toast';
import { canEditPage, defaultTarget, insertSnippet, mainSheet } from '../actions';
import { areaPathOf, boxIn, device, elOf, gridWidthOk, innerOf, insertFreeSection, insertImageAt, isAreaEl, writeFree } from './freeOps';
import { gridInsert, isGridPath } from './gridOps';

const st = () => useStudio.getState();

// 自由配置のエリアの中に入れないもの（セクションは、エリアのあとに足す）
const OUTSIDE = new Set(['section', 'cards', 'free-section']);

// クリックで足したとき：選んでいるのが自由配置の要素・エリアなら、そのエリアの空いている場所に置く
export function insertSnippetAuto(sn: Snippet) {
  const t = defaultTarget();
  if (sn.id === 'free-section') return insertFreeSection(sectionTarget(t));
  if (t && isFreeArea(t.parent) && !OUTSIDE.has(sn.id)) {
    const area = t.parent.path;
    const sel = st().selected[0];
    const el = sel ? elOf(sel) : null;
    const a = elOf(area);
    if (a) {
      const inner = innerOf(a);
      const at = el && !isAreaEl(el) ? (() => { const b = boxIn(el, inner); return { x: b.x + 20, y: b.y + b.h + 20 }; })() : { x: 40, y: 40 };
      return insertFreeSnippet(sn, area, at);
    }
  }
  if (t && isFreeArea(t.parent) && OUTSIDE.has(sn.id)) return insertSnippet(sn, sectionTarget(t));
  insertSnippet(sn, t);
}

// セクションを足す場所：自由配置のエリアの中なら、エリアのあと
function sectionTarget(t: { parent: HNode; index: number } | null): { parent: HNode; index: number } | null {
  if (!t) return t;
  if (isFreeArea(t.parent) && t.parent.parent) return { parent: t.parent.parent, index: t.parent.parent.children.indexOf(t.parent) + 1 };
  return t;
}

// ドラッグで落としたとき・クリックで足したとき：エリアの at（エリアの内側の左上から）に置く
export function insertFreeSnippet(sn: Snippet, areaPath: string, at: { x: number; y: number }) {
  if (!canEditPage()) return;
  if (device() === 'sp') return toast.info('スマホの幅では、自由に置いたものは自動で並びます。PC かタブレットの幅で置いてください');
  const s = st();
  const area = pageDoc(s)?.byPath.get(areaPath);
  if (!area) return;
  if (OUTSIDE.has(sn.id)) {
    const t = sectionTarget({ parent: area, index: 0 });
    return sn.id === 'free-section' ? insertFreeSection(t) : insertSnippet(sn, t);
  }
  if (sn.pick === 'image') return void insertImageAt(areaPath, { x: at.x, y: at.y, w: 0, h: 0 });
  const files: Record<string, string> = {};
  // いちばん外の要素に pe-<id> を足す（もとのクラスはそのまま）
  const withCls = (cls: string) => sn.html.trim().replace(/^<([a-z0-9]+)((?:\s[^>]*?)?)>/i, (_m, tag: string, attrs: string) => {
    if (/\sclass="/.test(attrs)) return `<${tag}${attrs.replace(/\sclass="([^"]*)"/, (_x, c: string) => ` class="${c} ${cls}"`)}>`;
    return `<${tag} class="${cls}"${attrs}>`;
  });
  // 部品の見た目（.button など）が、まだスタイルシートになければ足す
  const addLook = () => {
    const sheet = mainSheet();
    if (!sn.css || !sheet) return;
    const css = s.project!.files[sheet];
    const add = missingCss(css, sn.css);
    if (add.trim() && !parseCss(css).error) files[sheet] = `${css.replace(/\s*$/, '')}${css.trim() ? '\n\n' : ''}${add}\n`;
  };
  // 案D-3 のエリア：配置の CSS（pageedit-layout.css）に、線で位置を書く（案C の書き方は使わない）
  if (isGridPath(areaPath)) {
    if (!gridWidthOk()) return;
    const tag = /^<([a-z0-9]+)/i.exec(sn.html.trim())?.[1]?.toLowerCase() ?? 'p';
    const kind = /^h[1-6]$/.test(tag) ? 'heading' : tag === 'a' || tag === 'button' ? 'button' : 'text';
    const a0 = elOf(areaPath);
    const w0 = sn.group === 'layout' && a0 ? innerOf(a0).w * 0.4 : 0;
    addLook();
    const path = gridInsert(areaPath, kind, { x: Math.max(0, at.x), y: Math.max(0, at.y), w: w0, h: 0 }, withCls, undefined, `insert:${Date.now()}`, files);
    if (path) toast.ok(`${sn.name}を置きました`);
    return;
  }
  const cls = newPeClass(takenPeClasses(s.project!.files));
  const html = withCls(cls);
  const a = elOf(areaPath);
  const inner = a ? innerOf(a) : { x: 0, y: 0, w: 1080, h: 520 };
  const kids = area.children.filter((c) => !c.implied);
  // 読む順（上から、同じ高さなら左から）の位置に入れる
  const boxes = kids.map((k) => {
    const el = elOf(k.path);
    return el ? boxIn(el, inner) : { x: 0, y: 0, w: 0, h: 0 };
  });
  let index = boxes.findIndex((b) => (at.y < b.y + b.h / 2 && b.y < at.y + 20 ? at.x < b.x : at.y < b.y));
  if (index < 0) index = kids.length;
  const r = insertNode(s.project!.files[s.page], area, index, html);
  if (!r) return;
  addLook();
  const path = docOf(r.html).byPath.get(`${areaPath}.${index}`)?.path ?? `${areaPath}.${index}`;
  const layout = sn.group === 'layout';
  const w = layout ? inner.w * 0.4 : 0;
  const box = { x: Math.max(0, Math.min(at.x, inner.w - Math.max(w, 40))), y: Math.max(0, at.y), w, h: layout ? 120 : 40 };
  writeFree(areaPath, [{ path, box, width: w > 0 }], { html: r.html, files, select: [path], newBoxes: { [path]: box }, key: `insert:${cls}` });
  toast.ok(`${sn.name}を置きました`);
}

export { areaPathOf, FREE_CLASS };
