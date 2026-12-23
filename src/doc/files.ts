// Files（ファイルと参照関係）の読み取り。HTML・CSS・JS と素材から、どのファイルがどのファイルを読んでいるかを調べる。
// 読むだけで、何も書き換えない。画像の参照は素材トレイと同じ scanRefs で調べ、判定をそろえる。
// 確かな参照：<link rel="stylesheet">・<script src>・<a href>（ページ・ファイル）・画像（src・srcset・style・CSS の url()）・CSS の @import
// 参照不明：確かな参照ではないが、名前が書いてある・JavaScript が名前を組み立てて読むかもしれないもの（未使用とは分ける）
import { elsewhereChecker, scanRefs, type RefScan } from './assetRefs';
import { lineOf } from './css';
import { parseHtml, type HDoc } from './html';
import { isImagePath } from './images';
import { readFlow, sectionOf } from './links';
import { isCss, isHtml, isJs, resolvePath } from './types';

export type FileType = 'html' | 'css' | 'js' | 'image' | 'other';
export type FileStatus = 'used' | 'unused' | 'missing' | 'unknown';
export type FileRefKind = 'page' | 'file' | 'style' | 'script' | 'image' | 'import';

export const TYPE_LABEL: Record<FileType, string> = { html: 'HTML', css: 'CSS', js: 'JavaScript', image: '画像', other: 'そのほか' };
export const TYPE_MARK: Record<FileType, string> = { html: 'H', css: 'C', js: 'J', image: '画', other: '・' };
export const STATUS_TEXT: Record<FileStatus, string> = { used: '使用中', unused: '未使用', missing: '見つかりません', unknown: '参照不明' };
export const KIND_TEXT: Record<FileRefKind, string> = { page: 'リンク', file: 'リンク', style: 'CSS の読み込み', script: 'JavaScript の読み込み', image: '画像', import: '@import' };

// 確かな参照（from のファイルの start..end に、to を指す書き方がある）
export interface FileRef {
  id: string;
  from: string;
  to: string;
  kind: FileRefKind;
  start: number;
  end: number;
  line: number;
  text: string; // 書いてあるとおりのパス
  label: string; // どこに書いてあるか（要素・セレクター）
  place: string; // 使用箇所の数え方（同じ要素の src と srcset は 1 か所）
  missing: boolean; // 行き先のファイルがない
}

// 確かではない参照（名前が書いてある・名前を組み立てて読むかもしれない）
export interface Mention {
  id: string;
  file: string; // 書いてあるファイル
  target: string;
  start: number;
  end: number;
  line: number;
  snippet: string;
  built: boolean; // 名前を組み立てている（'images/season-' + name など）
}

// ファイルの中の、確定できない読み込み（fetch・import()・src への代入など）
export interface DynamicLoad {
  id: string;
  file: string;
  start: number;
  end: number;
  line: number;
  snippet: string;
}

export interface FileNode {
  path: string;
  name: string;
  type: FileType;
  exists: boolean;
  asset: boolean; // 素材（画像など、中身は文字ではない）
  entry: boolean; // トップページ（index.html）
  status: FileStatus;
  refsIn: FileRef[]; // このファイルを読んでいる
  refsOut: FileRef[]; // このファイルが読んでいる
  mentions: Mention[]; // このファイルの名前が、確かではない形で出てくる所
  dynamic: DynamicLoad[]; // このファイルの中の、確定できない読み込み
  pages: string[]; // 直接使うページ（このファイルを直接読んでいる HTML）
  indirect: { page: string; via: string }[]; // CSS を通して使うページ（1 段だけ）
  places: number; // 使用箇所の数
  brokenOut: number; // 見つからないファイルを読んでいる数
}

export interface FileData {
  nodes: FileNode[];
  byPath: Map<string, FileNode>;
  refs: FileRef[];
  counts: Record<FileType, number> & { all: number; missing: number; unknown: number; unused: number };
}

export const typeOf = (path: string): FileType => (isHtml(path) ? 'html' : isCss(path) ? 'css' : isJs(path) ? 'js' : isImagePath(path) ? 'image' : 'other');
const baseName = (path: string) => path.split('/').pop() ?? path;

// JavaScript の中の、確定できない読み込み
const DYNAMIC = /\bfetch\s*\(|\bimport\s*\(|XMLHttpRequest|\.(?:src|href)\s*=(?!=)|setAttribute\(\s*['"](?:src|href)['"]|createElement\(\s*['"](?:script|img|link|iframe)['"]|\blocation(?:\.href)?\s*=(?!=)|window\.open\s*\(|\.load\s*\(/g;
// 名前を組み立てている文字（'images/season-' + x、`images/season-${x}.webp`）
const BUILT = /(['"`])((?:(?!\1)[^\\\n]|\\.)*?)\1\s*\+|`([^`$\n]*)\$\{[^}]*\}([^`\n]*)`/g;

interface JsText {
  file: string;
  src: string; // ファイル全体の文字
  from: number;
  to: number; // JavaScript の部分（HTML の <script> の中・onclick など）
}

const snippetAt = (src: string, at: number) => {
  const ls = src.lastIndexOf('\n', at - 1) + 1;
  const le = src.indexOf('\n', at);
  return src.slice(ls, le < 0 ? undefined : le).trim().slice(0, 120);
};

// 名前がほかの名前の一部ではないか（about.html は old-about.html の一部としては数えない）
const boundary = (src: string, at: number, len: number) => !/[\w.-]/.test(src[at - 1] ?? '') && !/[\w-]/.test(src[at + len] ?? '');

export function readFiles(files: Record<string, string>, assets: Iterable<string>, docOf: (s: string) => HDoc = parseHtml, scan?: RefScan): FileData {
  const assetSet = new Set(assets);
  const refScan = scan ?? scanRefs(files, assetSet);
  const exists = (p: string) => files[p] !== undefined || assetSet.has(p);
  const refs: FileRef[] = [];
  const add = (r: Omit<FileRef, 'id' | 'line' | 'missing'>) => refs.push({ ...r, id: `${r.from}@${r.start}:${r.to}`, line: lineOf(files[r.from], r.start), missing: !exists(r.to) });
  const js: JsText[] = [];

  for (const [file, src] of Object.entries(files)) {
    if (isHtml(file)) {
      const doc = docOf(src);
      for (const l of doc.stylesheets) {
        const to = resolvePath(file, l.href.trim());
        if (to) add({ from: file, to, kind: 'style', start: l.start, end: l.end, text: l.href.trim(), label: '<link rel="stylesheet">', place: `${file}@${l.start}` });
      }
      for (const x of doc.scripts) {
        if (x.src === null) continue;
        const to = resolvePath(file, x.src.trim());
        if (to) add({ from: file, to, kind: 'script', start: x.start, end: x.end, text: x.src.trim(), label: '<script src>', place: `${file}@${x.start}` });
      }
      for (const n of doc.all) {
        if (n.implied || n.start < 0) continue;
        if (n.tag === 'script' && n.attrs.src === undefined && n.closeStart !== null) js.push({ file, src, from: n.tagEnd, to: n.closeStart });
        for (const [k, v] of Object.entries(n.attrs)) if (/^on/i.test(k) && n.attrLoc[k] && v) js.push({ file, src, from: n.attrLoc[k][0], to: n.attrLoc[k][1] });
      }
    } else if (isCss(file)) {
      const clean = src.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length));
      for (const m of clean.matchAll(/@import\s+(?:url\(\s*)?(['"]?)([^'")\s;]+)\1/g)) {
        const to = resolvePath(file, m[2]);
        if (to) add({ from: file, to, kind: 'import', start: m.index!, end: m.index! + m[0].length, text: m[2], label: '@import', place: `${file}@${m.index}` });
      }
    } else if (isJs(file)) js.push({ file, src, from: 0, to: src.length });
  }

  // ページ・ファイルへのリンク（素材へのリンクは画像の参照として数える）
  for (const l of readFlow(files, docOf, Object.fromEntries([...assetSet].map((a) => [a, 1])))) {
    if ((l.kind !== 'page' && l.kind !== 'file') || !l.to || l.to === l.file) continue;
    if (assetSet.has(l.to) || (l.kind === 'file' && isImagePath(l.to))) continue;
    add({ from: l.file, to: l.to, kind: l.kind, start: l.start, end: l.start + l.openTag.length, text: l.href ?? '', label: `「${l.text}」`, place: `${l.file}@${l.start}` });
  }

  // 画像（素材トレイと同じ判定）。HTML の要素なら、ページの中の場所（ヘッダー・見出しなど）と代替テキストを添える
  for (const r of [...refScan.refs, ...refScan.broken]) {
    const base = r.label || (r.tag ? `<${r.tag}>` : '');
    const src = files[r.file];
    const el = r.path && isHtml(r.file) && src !== undefined ? docOf(src).byPath.get(r.path) : undefined;
    const alt = el?.attrs.alt?.trim();
    const label = el ? `${base}（${sectionOf(src, el)}${alt ? `・「${alt.slice(0, 20)}」` : ''}）` : base;
    add({ from: r.file, to: r.asset, kind: 'image', start: r.start, end: r.end, text: r.text, label, place: r.place });
  }

  const known = new Map<string, [number, number][]>();
  for (const r of refs) known.set(r.from, [...(known.get(r.from) ?? []), [r.start, r.end]]);
  const inKnown = (file: string, at: number) => (known.get(file) ?? []).some(([s, e]) => at >= s && at < e);

  // ファイルの一覧（ある・見つからない）
  const paths = new Set<string>([...Object.keys(files), ...assetSet]);
  for (const r of refs) paths.add(r.to);
  const byPath = new Map<string, FileNode>();
  for (const p of [...paths].sort((a, b) => a.localeCompare(b))) {
    const has = exists(p);
    byPath.set(p, { path: p, name: baseName(p), type: typeOf(p), exists: has, asset: assetSet.has(p), entry: p === 'index.html', status: has ? 'unused' : 'missing', refsIn: [], refsOut: [], mentions: [], dynamic: [], pages: [], indirect: [], places: 0, brokenOut: 0 });
  }
  for (const r of refs) {
    byPath.get(r.to)!.refsIn.push(r);
    const from = byPath.get(r.from)!;
    from.refsOut.push(r);
    if (r.missing) from.brokenOut++;
  }

  // 確かではない参照：素材は素材トレイと同じ（名前が書いてある所）。ほかのファイルも、名前が書いてある所を数える
  let mid = 0;
  const mention = (target: string, file: string, start: number, end: number, built: boolean) => {
    const src = files[file];
    byPath.get(target)?.mentions.push({ id: `u${mid++}`, file, target, start, end, line: lineOf(src, start), snippet: snippetAt(src, start), built });
  };
  const elsewhere = elsewhereChecker(files, exists);
  for (const u of refScan.unknown) mention(u.asset, u.file, u.offset, u.offset + baseName(u.asset).length, false);
  for (const node of byPath.values()) {
    if (!node.exists || node.asset) continue;
    const name = node.name;
    for (const [file, src] of Object.entries(files)) {
      if (file === node.path || (!isHtml(file) && !isCss(file) && !isJs(file) && !/\.(json|txt|md|xml|svg)$/i.test(file))) continue;
      for (let at = src.indexOf(name); at >= 0; at = src.indexOf(name, at + name.length)) if (boundary(src, at, name.length) && !inKnown(file, at) && !elsewhere(file, at, name.length, node.path)) mention(node.path, file, at, at + name.length, false);
    }
  }

  // JavaScript：確定できない読み込みと、組み立てた名前
  let did = 0;
  for (const t of js) {
    const part = t.src.slice(t.from, t.to);
    for (const m of part.matchAll(DYNAMIC)) {
      const at = t.from + m.index!;
      byPath.get(t.file)!.dynamic.push({ id: `d${did++}`, file: t.file, start: at, end: at + m[0].length, line: lineOf(t.src, at), snippet: snippetAt(t.src, at) });
    }
    for (const m of part.matchAll(BUILT)) {
      const head = (m[2] ?? m[3] ?? '').replace(/^(?:\.{1,2}\/)+|^\//, '');
      const tail = m[4] ?? '';
      const last = head.split('/').pop() ?? '';
      if (last.length < 3 || /\s/.test(head)) continue; // 短すぎる・文章らしいものは名前とみなさない
      const at = t.from + m.index!;
      for (const node of byPath.values()) {
        if (!node.exists || node.path === t.file) continue;
        const hit = (head.includes('/') ? node.path.endsWith(head) || node.path.includes(`/${head}`) || node.path.startsWith(head) : node.name.startsWith(head)) && (!tail || node.path.endsWith(tail));
        if (hit && !node.mentions.some((x) => x.file === t.file && x.start === at)) mention(node.path, t.file, at, at + m[0].length, true);
      }
    }
  }

  // CSS を読んでいるページ（間接の使用ページのため）
  const cssPages = new Map<string, string[]>();
  for (const r of refs) if (r.kind === 'style' && !r.missing) cssPages.set(r.to, [...new Set([...(cssPages.get(r.to) ?? []), r.from])]);

  for (const n of byPath.values()) {
    const live = n.refsIn.filter((r) => byPath.get(r.from)?.exists);
    n.pages = [...new Set(live.filter((r) => isHtml(r.from)).map((r) => r.from))];
    const ind = new Map<string, string>();
    for (const r of live) if (isCss(r.from)) for (const p of cssPages.get(r.from) ?? []) if (!n.pages.includes(p) && !ind.has(p)) ind.set(p, r.from);
    n.indirect = [...ind].map(([page, via]) => ({ page, via }));
    n.places = new Set(live.map((r) => r.place)).size;
    if (!n.exists) n.status = 'missing';
    else if (live.length || n.entry) n.status = 'used';
    else if (n.mentions.length) n.status = 'unknown';
    else n.status = 'unused';
  }

  const nodes = [...byPath.values()];
  const real = nodes.filter((n) => n.exists);
  const counts = { all: real.length, html: 0, css: 0, js: 0, image: 0, other: 0, missing: 0, unknown: 0, unused: 0 };
  for (const n of real) counts[n.type]++;
  for (const n of nodes) {
    if (isBroken(n)) counts.missing++;
    if (isUnknown(n)) counts.unknown++;
    if (n.status === 'unused') counts.unused++;
  }
  return { nodes, byPath, refs, counts };
}

// 絞り込みの「参照切れ」：見つからないファイルと、見つからないファイルを読んでいるファイル
export const isBroken = (n: FileNode) => n.status === 'missing' || n.brokenOut > 0;
// 絞り込みの「参照不明」：確かではない参照だけのファイルと、確定できない読み込みがあるファイル
export const isUnknown = (n: FileNode) => n.exists && (n.status === 'unknown' || n.dynamic.length > 0);

// 同じ名前のファイルがほかにもあるときは、フォルダを付けて出す（index.html と rooms/index.html など）
const dupNames = new WeakMap<FileData, Set<string>>();
export function shownName(d: FileData, path: string): string {
  let dup = dupNames.get(d);
  if (!dup) {
    const count = new Map<string, number>();
    for (const n of d.nodes) count.set(n.name, (count.get(n.name) ?? 0) + 1);
    dup = new Set([...count].filter(([, c]) => c > 1).map(([k]) => k));
    dupNames.set(d, dup);
  }
  const name = path.split('/').pop()!;
  return dup.has(name) ? path : name;
}

// 名前・パスで探す
export function matchesFile(n: FileNode, q: string): boolean {
  const t = q.trim().toLowerCase();
  return !t || n.path.toLowerCase().includes(t);
}

// 判定の根拠（ことばで）。as：絞り込みの見出しに合わせて、その理由を先に言う
export function reasonOf(n: FileNode, as?: 'unknown'): string {
  if (as === 'unknown' && n.status !== 'unknown' && n.dynamic.length) return '確定できない読み込みがあります（JavaScript）';
  if (n.status === 'missing') {
    const r = n.refsIn[0];
    return r ? `${r.from} の ${r.line} 行で読んでいますが、このファイルが見つかりません${n.refsIn.length > 1 ? `（ほか ${n.refsIn.length - 1} か所）` : ''}` : 'このファイルが見つかりません';
  }
  if (n.brokenOut) {
    const r = n.refsOut.find((x) => x.missing)!;
    return `${r.line} 行で ${r.to} を読んでいますが、見つかりません${n.brokenOut > 1 ? `（ほか ${n.brokenOut - 1} か所）` : ''}`;
  }
  if (n.status === 'unknown') {
    const b = n.mentions.find((x) => x.built);
    return b ? `${b.file} が名前を組み立てて読むかもしれません` : `${n.mentions[0].file} の ${n.mentions[0].line} 行に名前が書いてあります（読み込みかは確かめられません）`;
  }
  if (n.dynamic.length) return '確定できない読み込みがあります（JavaScript）';
  if (n.status === 'unused') return n.type === 'html' ? 'ほかのページからのリンクがありません（直接 URL で開くページかもしれません）' : 'どのファイルからも参照されていません（自動では消しません）';
  if (n.entry && !n.refsIn.length) return 'サイトのトップページです';
  return `${n.pages.length + n.indirect.length} ページ・${n.places} か所で使っています`;
}
