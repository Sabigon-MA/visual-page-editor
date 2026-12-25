// Map（サイトの構成を見渡す画面）の作業情報。DocMeta.map に任意の項目として保存する。
// - 正本はあくまで HTML・CSS・JS のファイル。実際のリンクはここに持たず、毎回 HTML から読み取る
// - ここに持つのは、カードの配置・グループ・論理的な親子・メモ・構想ページ・仮接続だけ
// - サイトの書き出しには入れない。HTML・CSS にも埋め込まない
// キー：実際のページ＝ファイルのパス（about.html）、構想ページ＝'c:<id>'
import { isHtml, pageList, resolvePath, type DocProject } from './types';
import { parseHtml } from './html';

export const MAP_VERSION = 1;

export interface MapPos {
  x: number;
  y: number;
}
export interface MapGroup {
  id: string;
  name: string;
  members: string[];
}
export interface MapMemo {
  id: string;
  text: string;
  x: number;
  y: number;
}
export interface MapConcept {
  id: string;
  name: string;
  note?: string;
}
// 構想ページへの仮接続。from はリンク元のページ、to は構想（'c:…'）。
// src はページの中のどのリンクからか（表示の文字と、同じ文字のリンクの何番目か）。古い形（src なし）はページ全体からの仮接続。
// HTML に印は書かないので、文字が変わると見つからなくなる。そのときも消さずに「リンク元が見つからない」として残す
export interface MapTentative {
  from: string;
  to: string;
  src?: { text: string; nth: number };
  [extra: string]: unknown; // この版が知らない項目は消さずに残す
}

export interface MapData {
  v: number;
  pos: Record<string, MapPos>;
  parent: Record<string, string>; // 子 → 親（ファイルやリンクは変えない）
  groups: MapGroup[];
  memos: MapMemo[];
  concepts: MapConcept[];
  tentative: MapTentative[]; // 構想への仮接続（Page Flow。HTML には書かない）
  [extra: string]: unknown; // この版が知らない項目（新しい版で足されたもの）は消さずに残す
}

// 保存してある Map 情報の状態
// none：まだない（初期状態を画面の中だけで作る）／ok：読める／future：新しい版の情報（表示だけにして書き換えない）
// broken：形が読めない（勝手に上書きしない。利用者がはっきり選んだときだけ作り直す）
export type MapKind = 'none' | 'ok' | 'future' | 'broken';
export interface MapRead {
  kind: MapKind;
  data: MapData;
  dropped: number; // 読めずに外した項目の数（ok のとき）
}

export const conceptKey = (id: string) => `c:${id}`;
export const isConceptKey = (k: string) => k.startsWith('c:');

export function emptyMap(): MapData {
  return { v: MAP_VERSION, pos: {}, parent: {}, groups: [], memos: [], concepts: [], tentative: [] };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === 'string';

// 保存してある値を読む。壊れた項目は 1 つずつ外し、読める項目は残す
export function readMap(raw: unknown): MapRead {
  if (raw === undefined || raw === null) return { kind: 'none', data: emptyMap(), dropped: 0 };
  if (!isObj(raw) || !num(raw.v)) return { kind: 'broken', data: emptyMap(), dropped: 0 };
  if (raw.v > MAP_VERSION) return { kind: 'future', data: emptyMap(), dropped: 0 };
  let dropped = 0;
  const keep = <T>(ok: boolean, v: T): T | null => {
    if (ok) return v;
    dropped++;
    return null;
  };
  const pos: Record<string, MapPos> = {};
  if (isObj(raw.pos)) for (const [k, p] of Object.entries(raw.pos)) {
    const v = keep(isObj(p) && num(p.x) && num(p.y), p as MapPos);
    if (v) pos[k] = { x: v.x, y: v.y };
  } else if (raw.pos !== undefined) dropped++;
  const parent: Record<string, string> = {};
  if (isObj(raw.parent)) for (const [k, p] of Object.entries(raw.parent)) {
    if (keep(str(p) && p !== k, p) !== null) parent[k] = p as string;
  } else if (raw.parent !== undefined) dropped++;
  const list = <T>(v: unknown, ok: (x: Record<string, unknown>) => boolean, make: (x: Record<string, unknown>) => T): T[] => {
    if (!Array.isArray(v)) {
      if (v !== undefined) dropped++;
      return [];
    }
    const out: T[] = [];
    for (const x of v) if (keep(isObj(x) && ok(x), x) !== null) out.push(make(x as Record<string, unknown>));
    return out;
  };
  const groups = list(raw.groups, (g) => str(g.id) && str(g.name) && Array.isArray(g.members), (g) => ({ id: g.id as string, name: g.name as string, members: (g.members as unknown[]).filter(str) }));
  const memos = list(raw.memos, (m) => str(m.id) && str(m.text) && num(m.x) && num(m.y), (m) => ({ id: m.id as string, text: m.text as string, x: m.x as number, y: m.y as number }));
  const concepts = list(raw.concepts, (c) => str(c.id) && str(c.name), (c) => ({ id: c.id as string, name: c.name as string, ...(str(c.note) && c.note ? { note: c.note } : {}) }));
  const tentative = list(raw.tentative, (t) => str(t.from) && str(t.to), (t) => {
    const out: MapTentative = { ...t, from: t.from as string, to: t.to as string };
    const sv = t.src;
    if (sv !== undefined && !(isObj(sv) && typeof sv.text === 'string' && typeof sv.nth === 'number' && Number.isInteger(sv.nth) && sv.nth >= 0)) {
      delete out.src; // 読めない手がかりは外す（ページ全体からの仮接続として残す）
      dropped++;
    }
    return out;
  });
  // 1 つのページは、多くても 1 つのグループに入る（重なっていたら先のグループを残す）
  const seen = new Set<string>();
  for (const g of groups) g.members = g.members.filter((m) => !seen.has(m) && (seen.add(m), true));
  const known = new Set(['v', 'pos', 'parent', 'groups', 'memos', 'concepts', 'tentative']);
  const extra = Object.fromEntries(Object.entries(raw).filter(([k]) => !known.has(k)));
  return { kind: 'ok', data: { ...extra, v: MAP_VERSION, pos, parent, groups, memos, concepts, tentative }, dropped };
}

// 書き換えてよいか（新しい版の情報・壊れた情報は、利用者がはっきり選ぶまで書き換えない）
export const writable = (kind: MapKind) => kind === 'none' || kind === 'ok';

// --- ノード（カードになるもの） ---

export interface MapNode {
  key: string;
  kind: 'page' | 'concept';
  name: string;
  file?: string;
}

export function mapNodes(p: DocProject, map: MapData, label: (path: string) => string): MapNode[] {
  return [
    ...pageList(p).map((f) => ({ key: f, kind: 'page' as const, name: label(f), file: f })),
    ...map.concepts.map((c) => ({ key: conceptKey(c.id), kind: 'concept' as const, name: c.name })),
  ];
}

// 今あるカードだけに絞る（なくなったページの配置・所属・親子を外す）。正常な情報は変えない
export function pruneMap(map: MapData, keys: Set<string>): MapData {
  const has = (k: string) => keys.has(k);
  return {
    ...map,
    pos: Object.fromEntries(Object.entries(map.pos).filter(([k]) => has(k))),
    parent: Object.fromEntries(Object.entries(map.parent).filter(([k, p]) => has(k) && has(p))),
    groups: map.groups.map((g) => ({ ...g, members: g.members.filter(has) })).filter((g) => g.members.length),
    tentative: map.tentative.filter((t) => has(t.from) && has(t.to)),
  };
}

// 指定したカードの情報を取り除く（ページの削除・同じ名前で作り直したときの古い情報の掃除）
export function removeKeys(map: MapData, keys: string[]): MapData {
  if (!keys.length) return map;
  const gone = new Set(keys);
  const touched = keys.some((k) => map.pos[k] || map.parent[k] || Object.values(map.parent).includes(k) || map.groups.some((g) => g.members.includes(k)) || map.tentative.some((t) => t.from === k || t.to === k));
  if (!touched) return map;
  return {
    ...map,
    pos: Object.fromEntries(Object.entries(map.pos).filter(([k]) => !gone.has(k))),
    parent: Object.fromEntries(Object.entries(map.parent).filter(([k, p]) => !gone.has(k) && !gone.has(p))),
    groups: map.groups.map((g) => ({ ...g, members: g.members.filter((m) => !gone.has(m)) })).filter((g) => g.members.length),
    tentative: map.tentative.filter((t) => !gone.has(t.from) && !gone.has(t.to)),
  };
}

// カードのキーを付け替える（ページの改名）
export function renameKey(map: MapData, from: string, to: string): MapData {
  const r = (k: string) => (k === from ? to : k);
  return {
    ...map,
    pos: Object.fromEntries(Object.entries(map.pos).map(([k, v]) => [r(k), v])),
    parent: Object.fromEntries(Object.entries(map.parent).map(([k, p]) => [r(k), r(p)])),
    groups: map.groups.map((g) => ({ ...g, members: g.members.map(r) })),
    tentative: map.tentative.map((t) => ({ ...t, from: r(t.from), to: r(t.to) })),
  };
}

// 複製したページを、元のページの隣・同じグループ・同じ親に置く
export function placeCopy(map: MapData, from: string, to: string): MapData {
  const base = map.pos[from];
  const groups = map.groups.map((g) => (g.members.includes(from) ? { ...g, members: [...g.members.filter((m) => m !== to), to] } : g));
  return {
    ...map,
    pos: base ? { ...map.pos, [to]: { x: base.x + 32, y: base.y + 32 } } : map.pos,
    parent: map.parent[from] ? { ...map.parent, [to]: map.parent[from] } : map.parent,
    groups,
  };
}

// 子孫（親を決めるときの候補から外す。循環させないため）
export function descendants(map: MapData, key: string): Set<string> {
  const out = new Set<string>();
  const walk = (k: string) => {
    for (const [c, p] of Object.entries(map.parent)) if (p === k && !out.has(c)) {
      out.add(c);
      walk(c);
    }
  };
  walk(key);
  return out;
}

export function setParent(map: MapData, child: string, parent: string | null): MapData {
  const next = { ...map.parent };
  if (!parent || parent === child || descendants(map, child).has(parent)) delete next[child];
  else next[child] = parent;
  return { ...map, parent: next };
}

// グループへの所属を変える（カードの配置は変えない）。null で外す。空になったグループは消す
export function setGroup(map: MapData, key: string, groupId: string | null): MapData {
  const groups = map.groups
    .map((g) => ({ ...g, members: g.id === groupId ? [...g.members.filter((m) => m !== key), key] : g.members.filter((m) => m !== key) }))
    .filter((g) => g.members.length);
  return { ...map, groups };
}

export const groupOf = (map: MapData, key: string) => map.groups.find((g) => g.members.includes(key)) ?? null;

// --- 実際のリンク（HTML から読み取る。Map には持たない） ---

export interface PageLink {
  from: string;
  to: string; // 行き先のファイル（プロジェクトのルートから）
  count: number;
  broken: boolean; // 行き先の HTML がない
}

export function readLinks(files: Record<string, string>, docOf: (src: string) => ReturnType<typeof parseHtml> = parseHtml): PageLink[] {
  const out = new Map<string, PageLink>();
  for (const f of Object.keys(files).filter(isHtml)) {
    for (const n of docOf(files[f]).all) {
      if (n.tag !== 'a' || !n.attrs.href) continue;
      const to = resolvePath(f, n.attrs.href);
      if (!to || !isHtml(to) || to === f) continue;
      const k = `${f}\n${to}`;
      const cur = out.get(k);
      if (cur) cur.count++;
      else out.set(k, { from: f, to, count: 1, broken: files[to] === undefined });
    }
  }
  return [...out.values()];
}

// 改名したページを指すリンクの href を書き換える。?plan=summer や #price はそのまま残す
export function renameHref(href: string, newName: string): string {
  const m = /^([^?#]*?)([^/?#]*)([?#].*)?$/.exec(href);
  if (!m) return href;
  return `${m[1]}${newName}${m[3] ?? ''}`;
}

export const dirOf = (path: string) => path.split('/').slice(0, -1).join('/');

// --- 配置 ---

export const CARD_W = 196;
export const CARD_H = 172;
export const CONCEPT_H = 112;
export const MEMO_W = 176;
export const MEMO_H = 96;
const GAP_X = 72;
const GAP_Y = 36;

export const cardH = (key: string) => (isConceptKey(key) ? CONCEPT_H : CARD_H);

// トップページからリンクをたどった深さ（つながっていないページは最後の列）
function depths(nodes: MapNode[], links: PageLink[], map: MapData): Map<string, number> {
  const d = new Map<string, number>();
  const start = nodes.find((n) => n.key === 'index.html') ?? nodes[0];
  if (!start) return d;
  d.set(start.key, 0);
  const queue = [start.key];
  const next = (k: string) => [
    ...links.filter((l) => l.from === k && !l.broken).map((l) => l.to),
    ...Object.entries(map.parent).filter(([, p]) => p === k).map(([c]) => c),
  ];
  while (queue.length) {
    const k = queue.shift()!;
    for (const t of next(k)) if (!d.has(t) && nodes.some((n) => n.key === t)) {
      d.set(t, d.get(k)! + 1);
      queue.push(t);
    }
  }
  return d;
}

// 全体を並べ直す（初回と「自動整列」）。グループは 1 列ずつ、グループに入っていないカードはリンクの深さで列にする
export function arrange(nodes: MapNode[], links: PageLink[], map: MapData): MapData {
  const pos: Record<string, MapPos> = {};
  const inGroup = new Set(map.groups.flatMap((g) => g.members));
  const order = new Map(nodes.map((n, i) => [n.key, i]));
  const free = nodes.filter((n) => !inGroup.has(n.key));
  const d = depths(free, links, map);
  const cols: MapNode[][] = [];
  const last = Math.max(0, ...[...d.values()]) + 1;
  for (const n of free) (cols[d.get(n.key) ?? last] ||= []).push(n);
  let x = 0;
  const place = (col: string[], top: number) => {
    let y = top;
    for (const k of col) {
      pos[k] = { x, y };
      y += cardH(k) + GAP_Y;
    }
  };
  for (const col of cols.filter(Boolean)) {
    place(col.map((n) => n.key), 0);
    x += CARD_W + GAP_X;
  }
  for (const g of map.groups) {
    const members = g.members.filter((m) => order.has(m)).sort((a, b) => order.get(a)! - order.get(b)!);
    if (!members.length) continue;
    place(members, 40); // グループの見出しの分だけ下げる
    x += CARD_W + GAP_X;
  }
  // メモは右の列にまとめる
  let my = 0;
  const memos = map.memos.map((m) => {
    const out = { ...m, x, y: my };
    my += MEMO_H + GAP_Y;
    return out;
  });
  return { ...map, pos, memos };
}

// 配置のないカード（コードや Editor で増えたページ）を、今の配置を動かさずに空いている場所へ置く
export function fillMissing(nodes: MapNode[], links: PageLink[], map: MapData): MapData {
  const missing = nodes.filter((n) => !map.pos[n.key]);
  if (!missing.length) return map;
  const placed = Object.keys(map.pos).filter((k) => nodes.some((n) => n.key === k));
  if (!placed.length && !map.memos.length) return arrange(nodes, links, map);
  const right = Math.max(...placed.map((k) => map.pos[k].x + CARD_W), ...map.memos.map((m) => m.x + MEMO_W), 0);
  const top = Math.min(...placed.map((k) => map.pos[k].y), 0);
  const pos = { ...map.pos };
  let y = top;
  for (const n of missing) {
    pos[n.key] = { x: right + GAP_X, y };
    y += cardH(n.key) + GAP_Y;
  }
  return { ...map, pos };
}

// グループの枠（メンバーのカードを囲む。保存はしない）
export function groupBox(map: MapData, g: MapGroup): { x: number; y: number; w: number; h: number } | null {
  const ps = g.members.map((m) => (map.pos[m] ? { ...map.pos[m], h: cardH(m) } : null)).filter((p): p is MapPos & { h: number } => !!p);
  if (!ps.length) return null;
  const x = Math.min(...ps.map((p) => p.x)) - 14;
  const y = Math.min(...ps.map((p) => p.y)) - 44;
  return { x, y, w: Math.max(...ps.map((p) => p.x + CARD_W)) + 14 - x, h: Math.max(...ps.map((p) => p.y + p.h)) + 14 - y };
}

type Rect = { x: number; y: number; w: number; h: number };
const overlaps = (a: Rect, b: Rect, pad = 16) => a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad;

// 置いてあるカード・メモの範囲（skip に入れたものは除く）
function occupied(map: MapData, skip: Set<string> = new Set()): Rect[] {
  const cards = Object.entries(map.pos).filter(([k]) => !skip.has(k)).map(([k, p]) => ({ x: p.x, y: p.y, w: CARD_W, h: cardH(k) }));
  const memos = map.memos.filter((m) => !skip.has(`m:${m.id}`)).map((m) => ({ x: m.x, y: m.y, w: MEMO_W, h: MEMO_H }));
  return [...cards, ...memos];
}

// 何とも重ならない場所を、at の近くから順に探す（右へ、次に下へ）
export function freeSpot(map: MapData, at: MapPos, w: number, h: number, skip?: Set<string>): MapPos {
  const taken = occupied(map, skip);
  const step = 40;
  for (let ring = 0; ring < 60; ring++) {
    for (let i = 0; i <= ring; i++) {
      // ring 番目の段：右に ring 歩・下に i 歩、または右に i 歩・下に ring 歩
      for (const [dx, dy] of [[ring, i], [i, ring]]) {
        const r = { x: at.x + dx * step, y: at.y + dy * step, w, h };
        if (!taken.some((t) => overlaps(r, t))) return { x: r.x, y: r.y };
      }
    }
  }
  const right = Math.max(at.x, ...taken.map((t) => t.x + t.w));
  return { x: right + GAP_X, y: at.y };
}

// このカードが、ほかのカード・メモと重なっているか（すき間なしで比べる）
export function overlapsOthers(map: MapData, key: string): boolean {
  const p = map.pos[key];
  if (!p) return false;
  const me = { x: p.x, y: p.y, w: CARD_W, h: cardH(key) };
  return occupied(map, new Set([key])).some((t) => overlaps(me, t, 0));
}

// グループの枠の中に入って見える、メンバーではないカード・メモ（メモは 'm:id'）
export function intrudersOf(map: MapData, members: string[]): string[] {
  const ps = members.filter((k) => map.pos[k]);
  if (!ps.length) return [];
  const g = groupBox(map, { id: '', name: '', members: ps })!;
  const mine = new Set(ps);
  const cards = Object.entries(map.pos).filter(([k, p]) => !mine.has(k) && overlaps(g, { x: p.x, y: p.y, w: CARD_W, h: cardH(k) }, 0)).map(([k]) => k);
  const memos = map.memos.filter((m) => overlaps(g, { x: m.x, y: m.y, w: MEMO_W, h: MEMO_H }, 0)).map((m) => `m:${m.id}`);
  return [...cards, ...memos];
}

// グループのメンバーを、ほかのカードと重ならない場所に詰めて並べる。
// メンバーの枠にほかのカードが入って見えるときだけ動かす（動かしたときは true）
export function packGroup(map: MapData, members: string[]): { map: MapData; moved: boolean } {
  const ps = members.filter((k) => map.pos[k]);
  if (!ps.length) return { map, moved: false };
  const g = groupBox(map, { id: '', name: '', members: ps })!;
  const mine = new Set(ps);
  if (!occupied(map, mine).some((t) => overlaps(g, t, 0))) return { map, moved: false };
  const cols = Math.ceil(Math.sqrt(ps.length));
  const rows = Math.ceil(ps.length / cols);
  const rowH = Math.max(...ps.map(cardH)) + GAP_Y;
  const colW = CARD_W + GAP_X / 2;
  const ordered = [...ps].sort((a, b) => map.pos[a].y - map.pos[b].y || map.pos[a].x - map.pos[b].x);
  // 枠（見出しと余白を含む）ごと空いている場所を探す
  const box = freeSpot(map, { x: g.x, y: g.y }, cols * colW + 28, rows * rowH + 58, mine);
  const pos = { ...map.pos };
  ordered.forEach((k, i) => {
    pos[k] = { x: box.x + 14 + (i % cols) * colW, y: box.y + 44 + Math.floor(i / cols) * rowH };
  });
  return { map: { ...map, pos }, moved: true };
}

let seq = 0;
export const mapId = (pre: string) => `${pre}${Date.now().toString(36)}${(seq++).toString(36)}`;
