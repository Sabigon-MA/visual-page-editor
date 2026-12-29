// 自由配置（UX-02）の計算と、CSS の書き方。画面（DOM）には触らない、形と文字だけの計算。
// - 自由配置のエリア：クラス pe-free と、エリア専用のクラス pe-<id> を付けた要素（section など）。共通のルールは .pe-free { position: relative; } だけ
// - エリアの中の要素：要素専用のクラス pe-<id> のルールに、位置（横は %、縦は px）・幅・重なりの順（z-index）を書く。もとのクラスのルールは書き換えない
// - スマホ（〜767px）：エリアを 1 列のグリッドにして、上から順に縦に並べる。画像や図形の上に置いた文字は、同じ行（同じマス）に重ねたまま残す
// 書き出したサイトでも同じに見えるように、ふつうの CSS（position・%・px・z-index・grid・@media）だけを使う
import { appendRule, insertDecl, parseCss, removeDecl, setDeclValue, type CssSheet } from './css';
import { classList, type HNode } from './html';

export const FREE_CLASS = 'pe-free';
export const SP_MEDIA = '(max-width: 767px)';
export const AREA_PAD = 40; // エリアの高さ：中身のいちばん下＋この余白
export const NEW_AREA_HEIGHT = 520;
export const SP_GAP = 16;

const PE_RE = /^pe-[a-z0-9]{4,}$/;
export const isPeClass = (c: string) => PE_RE.test(c) && c !== FREE_CLASS;
export const peClassOf = (n: HNode): string | null => classList(n).find(isPeClass) ?? null;
export const isFreeArea = (n: HNode | null | undefined): boolean => !!n && classList(n).includes(FREE_CLASS);
export const isFreeChild = (n: HNode | null | undefined): boolean => !!n && isFreeArea(n.parent);

export type FreeDevice = 'pc' | 'tablet' | 'sp';
export const TABLET_MEDIA = '(max-width: 1023px)';
export const mediaOf = (d: FreeDevice): string | null => (d === 'pc' ? null : d === 'tablet' ? TABLET_MEDIA : SP_MEDIA);

// 画面幅ごとのセレクター。CSS の中の順番に関係なく「スマホ ＞ タブレット ＞ PC」の順に効くように、少しずつ強くする
// （既にある @media のかたまりに足すので、ファイルの中の順番は決められないため）
export function childSel(cls: string, d: FreeDevice, areaCls: string): string {
  return d === 'pc' ? `.${cls}` : d === 'tablet' ? `.${FREE_CLASS} > .${cls}` : `.${FREE_CLASS}.${areaCls} > .${cls}`;
}
export function areaSel(areaCls: string, d: FreeDevice): string {
  return d === 'pc' ? `.${areaCls}` : d === 'tablet' ? `.${FREE_CLASS}.${areaCls}` : `body .${FREE_CLASS}.${areaCls}`;
}

// まだ使われていない pe-<id>。taken：プロジェクトのすべての HTML・CSS に出てくる名前
export function newPeClass(taken: Set<string>, rand: () => number = Math.random): string {
  for (;;) {
    const id = `pe-${Math.floor(rand() * 36 ** 5).toString(36).padStart(5, '0')}`;
    if (!taken.has(id) && isPeClass(id)) {
      taken.add(id);
      return id;
    }
  }
}

// HTML と CSS に出てくる pe- の名前（名前がぶつからないように）
export function takenPeClasses(files: Record<string, string>): Set<string> {
  const out = new Set<string>();
  for (const src of Object.values(files)) for (const m of src.matchAll(/pe-[a-z0-9]{4,}/g)) out.add(m[0]);
  return out;
}

// --- CSS のルールを書く ---

const norm = (s: string | null) => (s ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const sameSel = (a: string, b: string) => a.replace(/\s+/g, '') === b.replace(/\s+/g, '');

function findRule(sheet: CssSheet, selector: string, media: string | null) {
  return [...sheet.rules].reverse().find((r) => sameSel(r.selector, selector) && norm(r.media) === norm(media)) ?? null;
}

// selector のルール（media の中）に値を書く。同じルールがあればそこを書き換え、なければ足す。
// 同じ値なら何も変えない（同じ操作を繰り返しても CSS が増えない）
export function upsertRule(css: string, selector: string, media: string | null, entries: [string, string][]): string {
  if (!entries.length) return css;
  const first = findRule(parseCss(css), selector, media);
  if (!first) return appendRule(css, selector, entries, media).css;
  let out = css;
  for (const [prop, value] of entries) {
    const rule = parseCss(out).rules.find((r) => r.selStart === first.selStart);
    if (!rule) break;
    const d = [...rule.decls].reverse().find((x) => x.prop === prop && !x.disabled);
    if (d) {
      if (d.value.trim() !== value || d.important) out = setDeclValue(out, d, value);
    } else out = insertDecl(out, rule, prop, value);
  }
  return out;
}

// ルールの値を読む（なければ null）
export function ruleValue(sheet: CssSheet, selector: string, media: string | null, prop: string): string | null {
  const r = findRule(sheet, selector, media);
  const d = r ? [...r.decls].reverse().find((x) => x.prop === prop && !x.disabled) : null;
  return d ? d.value.trim() : null;
}

// 範囲を消す。その行に何も残らなければ行ごと、前の空行も 1 つ詰める
export function cutRange(src: string, start: number, end: number): string {
  const ls = src.lastIndexOf('\n', start - 1) + 1;
  const le = src.indexOf('\n', end);
  const lineEnd = le < 0 ? src.length : le + 1;
  if (!src.slice(ls, start).trim() && !src.slice(end, le < 0 ? src.length : le).trim()) {
    let from = ls;
    // 直前の空行を 1 つ詰める
    if (from >= 2 && src[from - 1] === '\n' && /^\s*$/.test(src.slice(src.lastIndexOf('\n', from - 2) + 1, from - 1))) from = src.lastIndexOf('\n', from - 2) + 1;
    return src.slice(0, from) + src.slice(lineEnd);
  }
  return src.slice(0, start) + src.slice(end);
}

// --- 位置の値 ---

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FreeKind = 'text' | 'image' | 'shape' | 'button' | 'other';

export const kindOf = (tag: string, hasText: boolean): FreeKind =>
  tag === 'img' || tag === 'picture' || tag === 'video' ? 'image' : tag === 'a' || tag === 'button' ? 'button' : /^(h[1-6]|p|span|small|strong|em|label|li|blockquote|figcaption)$/.test(tag) || hasText ? 'text' : tag === 'div' ? 'shape' : 'other';

const r2 = (n: number) => Math.round(n * 100) / 100;
export const pct = (px: number, total: number) => `${r2((px / Math.max(1, total)) * 100)}%`;
export const px = (n: number) => `${Math.round(n)}px`;

// エリアの中の位置（px。エリアの内側の左上から）→ 書く値。横は %、縦は px
// width：null なら書かない（文字の長さに合わせる）。height：文字は書かない（中身に合わせる。はみ出さない）
export function placeEntries(b: Box, areaW: number, o: { width: boolean; height: 'none' | 'min' | 'fixed'; z?: number }): [string, string][] {
  const out: [string, string][] = [
    ['position', 'absolute'],
    ['left', pct(b.x, areaW)],
    ['top', px(b.y)],
    ['margin', '0'],
  ];
  if (o.width) out.push(['width', pct(b.w, areaW)]);
  if (o.height === 'fixed') out.push(['height', px(b.h)]);
  else if (o.height === 'min') out.push(['min-height', px(b.h)]);
  if (o.z !== undefined) out.push(['z-index', String(o.z)]);
  return out;
}

// --- 揃える・等間隔 ---

export type AlignMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';

// 1 つならエリアに、複数なら選んだ範囲に揃える
export function alignBoxes(boxes: Box[], mode: AlignMode, area: { w: number; h: number }): Box[] {
  const one = boxes.length === 1;
  const l = one ? 0 : Math.min(...boxes.map((b) => b.x));
  const t = one ? 0 : Math.min(...boxes.map((b) => b.y));
  const r = one ? area.w : Math.max(...boxes.map((b) => b.x + b.w));
  const bt = one ? area.h : Math.max(...boxes.map((b) => b.y + b.h));
  return boxes.map((b) => {
    switch (mode) {
      case 'left': return { ...b, x: l };
      case 'hcenter': return { ...b, x: (l + r) / 2 - b.w / 2 };
      case 'right': return { ...b, x: r - b.w };
      case 'top': return { ...b, y: t };
      case 'vcenter': return { ...b, y: (t + bt) / 2 - b.h / 2 };
      case 'bottom': return { ...b, y: bt - b.h };
    }
  });
}

// 等間隔（3 つ以上）。両端はそのまま、間の隙間をそろえる
export function distributeBoxes(boxes: Box[], axis: 'x' | 'y'): Box[] {
  if (boxes.length < 3) return boxes;
  const pos = (b: Box) => (axis === 'x' ? b.x : b.y);
  const size = (b: Box) => (axis === 'x' ? b.w : b.h);
  const order = boxes.map((b, i) => ({ b, i })).sort((p, q) => pos(p.b) - pos(q.b));
  const first = order[0].b;
  const last = order[order.length - 1].b;
  const total = pos(last) + size(last) - pos(first);
  const sum = order.reduce((a, o) => a + size(o.b), 0);
  const gap = (total - sum) / (order.length - 1);
  const out = [...boxes];
  let at = pos(first);
  for (const o of order) {
    out[o.i] = axis === 'x' ? { ...o.b, x: at } : { ...o.b, y: at };
    at += size(o.b) + gap;
  }
  return out;
}

// --- 前面・背面 ---

export type ZAction = 'front' | 'forward' | 'backward' | 'back';

// ids：今の重なりの順（背面 → 前面）。選んだものを動かした新しい順を返す（z-index は 1 から振り直す）
export function reorderZ(ids: string[], selected: Set<string>, action: ZAction): string[] {
  const sel = ids.filter((x) => selected.has(x));
  const rest = ids.filter((x) => !selected.has(x));
  if (!sel.length) return ids;
  if (action === 'front') return [...rest, ...sel];
  if (action === 'back') return [...sel, ...rest];
  const out = [...ids];
  if (action === 'forward') {
    for (let i = out.length - 2; i >= 0; i--) if (selected.has(out[i]) && !selected.has(out[i + 1])) [out[i], out[i + 1]] = [out[i + 1], out[i]];
  } else {
    for (let i = 1; i < out.length; i++) if (selected.has(out[i]) && !selected.has(out[i - 1])) [out[i], out[i - 1]] = [out[i - 1], out[i]];
  }
  return out;
}

// --- 読む順（新しい要素を HTML のどこに入れるか） ---

// 上から、同じ高さ（重なる行）なら左から。boxes：今の子の位置（HTML の順）
export function readingIndex(boxes: Box[], b: Box): number {
  for (let i = 0; i < boxes.length; i++) {
    const o = boxes[i];
    const sameRow = b.y < o.y + o.h / 2 && o.y < b.y + b.h / 2;
    if (sameRow ? b.x < o.x : b.y < o.y) return i;
  }
  return boxes.length;
}

// --- スマホの並べ方 ---

export interface SpItem {
  cls: string; // pe-<id>
  kind: FreeKind;
  box: Box; // PC（または今の画面幅）の位置
  z: number;
  split?: boolean; // 利用者が「ばらして縦に並べる」にした（スマホのルールに min-height: auto がある）
}

export interface SpCluster {
  base: SpItem | null; // 下に敷く画像・図形
  members: SpItem[]; // 上に重ねるもの
}

const area = (b: Box) => Math.max(0, b.w) * Math.max(0, b.h);
function overlapRatio(a: Box, b: Box): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  return (w * h) / Math.max(1, Math.min(area(a), area(b)));
}

// 意図した重なり（画像・図形の上に、半分以上が載っているもの）だけを、同じ行にまとめる。少し重なっているだけのものは、まとめない
export function spClusters(items: SpItem[]): SpCluster[] {
  const bases = items.filter((i) => i.kind === 'image' || i.kind === 'shape').sort((a, b) => area(b.box) - area(a.box));
  const owner = new Map<SpItem, SpItem>();
  for (const it of items) {
    // いちばん大きな、半分以上重なっている下地（自分より大きく、後ろにあるもの）
    const base = bases.find((b) => b !== it && area(b.box) > area(it.box) && b.z <= it.z && overlapRatio(it.box, b.box) >= 0.5 && !owner.has(b));
    if (base) owner.set(it, base);
  }
  const clusters: SpCluster[] = [];
  const byBase = new Map<SpItem, SpCluster>();
  for (const it of items) {
    if (owner.has(it)) continue;
    const c: SpCluster = { base: null, members: [] };
    if (items.some((x) => owner.get(x) === it)) {
      c.base = it;
      byBase.set(it, c);
    } else c.members.push(it);
    clusters.push(c);
  }
  for (const [it, b] of owner) byBase.get(b)?.members.push(it);
  // 利用者が「ばらして縦に並べる」にした重なりは、PC で動かしても、ばらしたままにする
  const out: SpCluster[] = [];
  for (const c of clusters) {
    const all = [c.base, ...c.members].filter((x): x is SpItem => !!x);
    if (c.base && c.members.length && all.some((x) => x.split)) {
      for (const x of all.sort((a, b) => a.box.y - b.box.y || a.box.x - b.box.x)) out.push({ base: null, members: [x] });
    } else out.push(c);
  }
  const top = (c: SpCluster) => Math.min(...[c.base, ...c.members].filter((x): x is SpItem => !!x).map((x) => x.box.y));
  const left = (c: SpCluster) => Math.min(...[c.base, ...c.members].filter((x): x is SpItem => !!x).map((x) => x.box.x));
  return out.sort((a, b) => top(a) - top(b) || left(a) - left(b));
}

// 左・中央・右のどれに寄っているか（全体の幅の 3 分の 1 ずつ）
function side(b: Box, w: number): 'start' | 'center' | 'end' {
  const c = (b.x + b.w / 2) / Math.max(1, w);
  return c < 0.38 ? 'start' : c > 0.62 ? 'end' : 'center';
}

// スマホの CSS（〜767px）。エリアの共通のルールと、要素ごとの行・揃え方。文字の大きさは変えない
export function spRules(areaCls: string, areaW: number, clusters: SpCluster[]): { selector: string; entries: [string, string][] }[] {
  const out: { selector: string; entries: [string, string][] }[] = [];
  out.push({
    selector: areaSel(areaCls, 'sp'),
    entries: [['display', 'grid'], ['grid-template-columns', 'minmax(0, 1fr)'], ['row-gap', `${SP_GAP}px`], ['align-content', 'start'], ['min-height', '0'], ['padding', '24px 16px']],
  });
  clusters.forEach((c, i) => {
    const row = String(i + 1);
    const common: [string, string][] = [['position', 'relative'], ['left', 'auto'], ['top', 'auto'], ['margin', '0'], ['grid-row', row], ['grid-column', '1']];
    if (c.base) {
      const b = c.base;
      const ext: [string, string][] = b.kind === 'image'
        ? [['width', '100%'], ['max-width', '100%'], ['height', 'auto'], ['min-height', '100%'], ['object-fit', 'cover'], ['justify-self', 'stretch'], ['align-self', 'stretch']]
        : [['width', 'auto'], ['max-width', '100%'], ['height', 'auto'], ['min-height', px(Math.min(b.box.h, 480))], ['justify-self', 'stretch'], ['align-self', 'stretch']];
      out.push({ selector: childSel(b.cls, 'sp', areaCls), entries: [...common, ...ext] });
      for (const m of c.members) {
        const v = (m.box.y + m.box.h / 2 - b.box.y) / Math.max(1, b.box.h);
        const wide = m.box.w >= b.box.w * 0.6;
        out.push({
          selector: childSel(m.cls, 'sp', areaCls),
          entries: [...common.filter(([p]) => p !== 'margin'), ['margin', '16px'], ['width', 'auto'], ['max-width', 'calc(100% - 32px)'], ['height', 'auto'], ['justify-self', wide ? 'stretch' : side({ ...m.box, x: m.box.x - b.box.x }, b.box.w)], ['align-self', v < 0.38 ? 'start' : v > 0.62 ? 'end' : 'center']],
        });
      }
      return;
    }
    const m = c.members[0];
    const ext: [string, string][] = m.kind === 'text'
      ? [['width', 'auto'], ['max-width', '100%'], ['height', 'auto'], ['justify-self', 'stretch'], ['align-self', 'start']]
      : [['width', px(m.box.w)], ['max-width', '100%'], ...(m.kind === 'image' ? ([['height', 'auto']] as [string, string][]) : []), ['justify-self', side(m.box, areaW)], ['align-self', 'start']];
    out.push({ selector: childSel(m.cls, 'sp', areaCls), entries: [...common, ...ext] });
  });
  return out;
}

export type SpRule = { selector: string; entries: [string, string][] };
const sameVal = (a: string, b: string) => a.replace(/\s+/g, ' ').trim().toLowerCase() === b.replace(/\s+/g, ' ').trim().toLowerCase();

// スマホの並びを、変わった宣言だけ書き直す（不具合 4：手で直した CSS を残す）。
// old：動かす前の配置から計算した結果、next：動かしたあとの計算。どちらも同じ時点に測った寸法から計算する。
// - 宣言がなければ書く
// - 今の値が old と同じなら（PageEdit が書いたままなら）next の値に書き換える
// - 違えば（利用者が手で直した値）、!important・無効にした宣言があれば、そのまま残す
// - old にあって next にない宣言は、PageEdit が書いたままなら消す
// wrote：この作業中に PageEdit が最後に書いた値（「選択子|プロパティ」→ 値。保存はしない）。文字を打つなどで寸法が変わり、
// old と今の値が合わなくなっても、PageEdit が書いたままの値なら書き換えられるようにする。呼んだあと、書いた値で更新する
export function writeSpDiff(css: string, old: SpRule[], next: SpRule[], wrote?: Map<string, string>): string {
  const key = (sel: string) => sel.replace(/\s+/g, '');
  const oldBy = new Map(old.map((r) => [key(r.selector), new Map(r.entries)]));
  let out = css;
  for (const r of next) {
    const sk = key(r.selector);
    const o = oldBy.get(sk) ?? new Map<string, string>();
    const rule = findRule(parseCss(out), r.selector, SP_MEDIA);
    const write: [string, string][] = [];
    const ours = (p: string, cur: string) => {
      const ov = o.get(p);
      const wv = wrote?.get(`${sk}|${p}`);
      return (ov !== undefined && sameVal(cur, ov)) || (wv !== undefined && sameVal(cur, wv));
    };
    for (const [p, v] of r.entries) {
      const ds = rule ? rule.decls.filter((d) => d.prop === p) : [];
      if (!ds.length) {
        write.push([p, v]);
        continue;
      }
      if (ds.some((d) => d.disabled || d.important)) continue;
      const cur = ds[ds.length - 1].value;
      if (sameVal(cur, v)) {
        if (ours(p, cur)) wrote?.set(`${sk}|${p}`, v);
        continue;
      }
      if (ours(p, cur)) write.push([p, v]);
    }
    if (write.length) out = upsertRule(out, r.selector, SP_MEDIA, write);
    for (const [p, v] of write) wrote?.set(`${sk}|${p}`, v);
    for (const [p] of o) {
      if (r.entries.some(([q]) => q === p)) continue;
      const r2 = findRule(parseCss(out), r.selector, SP_MEDIA);
      const ds = r2 ? r2.decls.filter((d) => d.prop === p) : [];
      if (ds.length === 1 && !ds[0].disabled && !ds[0].important && ours(p, ds[0].value)) {
        out = removeDecl(out, ds[0]);
        wrote?.delete(`${sk}|${p}`);
      }
    }
  }
  return out;
}

// writeSpDiff の wrote の置き場所（画面を開いている間だけ。保存しない）。
// 記録を使ってよいのは、同じ制作物・同じ案・同じ回（切り替え・復元・開き直しで変わる）で、CSS ファイルが PageEdit の書いたあとから
// 1 文字も変わっていないときだけ（文字を打つ・画像を差し替えるなど、HTML だけが変わったとき）。
// コードの編集・元に戻す・やり直す・復元・バックアップ・ほかの操作で CSS が変われば、記録を捨てて、前の計算との比較だけにする
export interface SpScope { project: string; plan: string | null; epoch: number; session: number }
export class SpMemory {
  private by = new Map<string, { scope: string; css: string; vals: Map<string, string> }>();
  // 書く前に、このファイルの記録を取り出す（使えなければ空の記録）
  take(scope: SpScope, file: string, css: string): Map<string, string> {
    const sk = `${scope.project}\n${scope.plan ?? ''}\n${scope.epoch}\n${scope.session}`;
    const e = this.by.get(file);
    const vals = e && e.scope === sk && e.css === css ? e.vals : new Map<string, string>();
    this.by.set(file, { scope: sk, css: '\0', vals }); // keep を呼ぶまでは使えない
    return vals;
  }
  // 書いたあとの CSS を覚える（take のあとに呼ぶ）
  keep(file: string, css: string, vals: Map<string, string>) {
    const e = this.by.get(file);
    if (e && e.vals === vals) e.css = css;
  }
}

// spRules の結果のクラスの名前を付け替える（複製で独立させた要素の、前の計算を今の名前で比べるため）
export function renameSpRules(rules: SpRule[], renames: Map<string, string>): SpRule[] {
  if (!renames.size) return rules;
  return rules.map((r) => ({ ...r, selector: r.selector.replace(/\.(pe-[a-z0-9-]+)/g, (all, c: string) => (renames.has(c) ? `.${renames.get(c)}` : all)) }));
}

// 今の CSS に書いてある、スマホの行（grid-row）
export function spRowOf(sheet: CssSheet, areaCls: string, cls: string): number | null {
  const v = ruleValue(sheet, childSel(cls, 'sp', areaCls), SP_MEDIA, 'grid-row');
  const n = v ? parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : null;
}

// 「ばらして縦に並べる」にした要素か（そのときだけ、スマホのルールに min-height: auto を書く。自動の並べ方では書かない）
export const SPLIT_MARK: [string, string] = ['min-height', 'auto'];
export function spSplitOf(sheet: CssSheet, areaCls: string, cls: string): boolean {
  return ruleValue(sheet, childSel(cls, 'sp', areaCls), SP_MEDIA, SPLIT_MARK[0]) === SPLIT_MARK[1];
}

// 白紙の制作物の最初のエリア（HTML と CSS）。見出しと文章を自由に置いた状態
export function blankFreeSection(ids: { area: string; title: string; lead: string }, indent = '  '): { html: string; css: string } {
  const i2 = indent + indent;
  const html = `${indent}<main>\n${i2}<section class="${FREE_CLASS} ${ids.area}">\n${i2}${indent}<h1 class="${ids.title}">見出しを入力</h1>\n${i2}${indent}<p class="${ids.lead}">ここに文章を入力します。上の「テキスト」や「画像」を選んで、置きたい場所をクリックすると追加できます。</p>\n${i2}</section>\n${indent}</main>`;
  const W = 1080;
  let css = '';
  css = upsertRule(css, `.${FREE_CLASS}`, null, FREE_BASE);
  css = upsertRule(css, `.${ids.area}`, null, areaEntries(NEW_AREA_HEIGHT));
  css = upsertRule(css, `.${ids.title}`, null, placeEntries({ x: 64, y: 120, w: 620, h: 0 }, W, { width: true, height: 'none', z: 1 }));
  css = upsertRule(css, `.${ids.lead}`, null, placeEntries({ x: 64, y: 230, w: 520, h: 0 }, W, { width: true, height: 'none', z: 2 }));
  const items: SpItem[] = [
    { cls: ids.title, kind: 'text', box: { x: 64, y: 120, w: 620, h: 80 }, z: 1 },
    { cls: ids.lead, kind: 'text', box: { x: 64, y: 230, w: 520, h: 60 }, z: 2 },
  ];
  for (const r of spRules(ids.area, W, spClusters(items))) css = upsertRule(css, r.selector, SP_MEDIA, r.entries);
  return { html, css };
}

// すべてのエリアに共通のルール（中の重なりの順を、エリアの外の要素と混ぜない）
export const FREE_BASE: [string, string][] = [['position', 'relative'], ['isolation', 'isolate']];

// 新しいエリアのルール（幅は 1080px まで・中央寄せ・高さ）
export function areaEntries(h: number): [string, string][] {
  return [['max-width', '1080px'], ['margin', '0 auto'], ['min-height', px(h)]];
}

// 削除のあとの片付け（cleanupRemoved）と、複製（cloneFragment）は freeCopy.ts


