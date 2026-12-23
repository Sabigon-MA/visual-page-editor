// 素材（画像ファイル）がどこで使われているかを調べる（設計書 AS-03〜08）。画面には依存しない。
// 素材そのもの（ファイル）と、ページに置いた場所（参照）を分けて扱う。
// 置いた場所ごとの見え方（切り抜き・角丸など）と説明（alt）は、その要素の CSS・属性に書くので、
// 同じ素材を別の場所で別々に調整できる。素材を消す・名前を変えるときは、ここで調べた参照を見て判断する。
import { parseCss } from './css';
import { nodeName, parseHtml, type HNode } from './html';
import { isImagePath } from './images';
import { isCss, isHtml, isJs, relativePath, resolvePath, urlPath } from './types';

export type RefKind = 'src' | 'srcset' | 'attr' | 'style' | 'css';

// 確かに分かる参照（書き換えられる）
export interface AssetRef {
  asset: string; // プロジェクトのルートからのパス（images/a.png）
  file: string; // 参照を書いてあるファイル
  start: number; // パスの文字の範囲（ファイルの中）
  end: number;
  text: string; // 書いてあるパス（../images/a.png）
  kind: RefKind;
  path: string | null; // ページの要素の道筋（HTML のとき）
  label: string; // 要素の名前（img.photo）や CSS のセレクター（.hero）
  tag: string | null; // 要素のタグ（img・section など。CSS のときは null）
  place: string; // 置いた場所の単位（同じ要素の src と srcset、同じ CSS のルールの中は1つの場所）
}

// 書いてあるが、どう使われるか分からない参照（スクリプトの中・コメントなど）。未使用とは言い切らない
export interface UnknownRef {
  asset: string;
  file: string;
  offset: number;
  line: number;
  snippet: string;
}

export interface RefScan {
  refs: AssetRef[]; // 素材への参照
  broken: AssetRef[]; // 見つからないファイルへの参照（AS-08）
  unknown: UnknownRef[];
}

const URL_ATTRS: Record<string, string[]> = { img: ['src'], source: ['src'], video: ['src', 'poster'], audio: ['src'], input: ['src'], image: ['href'], use: ['href'] };
const LINK_ATTRS = ['href']; // <a href="images/a.png"> や <link rel="icon">（素材を指しているときだけ）
const CSS_URL = /url\(\s*(['"]?)([^'")]*?)\1\s*\)/g;

// 属性の値の範囲（name="value" の value の部分）
function attrValueRange(src: string, n: HNode, name: string): [number, number] | null {
  const loc = n.attrLoc[name];
  if (!loc) return null;
  const raw = src.slice(loc[0], loc[1]);
  const eq = raw.indexOf('=');
  if (eq < 0) return null;
  let i = eq + 1;
  while (/\s/.test(raw[i] ?? '')) i++;
  const q = raw[i];
  if (q === '"' || q === "'") {
    const close = raw.indexOf(q, i + 1);
    return [loc[0] + i + 1, loc[0] + (close < 0 ? raw.length : close)];
  }
  return [loc[0] + i, loc[1]];
}

// srcset="a.png 1x, b.png 2x" の各パスの範囲
function srcsetParts(value: string): [number, number][] {
  const out: [number, number][] = [];
  const re = /\s*([^\s,]+)(?:\s+[^,]*)?(?:,|$)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(value)) && m[0]) {
    const at = m.index + m[0].indexOf(m[1]);
    out.push([at, at + m[1].length]);
  }
  return out;
}

const lineAt = (src: string, offset: number) => src.slice(0, offset).split('\n').length;

// CSS の文字の中の url()。shift は文字の位置のずれ（HTML の中の <style> など）。パスは file から見た相対パス
function cssRefs(file: string, css: string, shift: number, rule: (offset: number) => { label: string; place: string }, path: string | null, kind: RefKind, tag: string | null): Omit<AssetRef, 'asset'>[] {
  const out: Omit<AssetRef, 'asset'>[] = [];
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => ' '.repeat(m.length)); // コメントの中は数えない
  for (const m of clean.matchAll(CSS_URL)) {
    const url = m[2].trim();
    if (!url) continue;
    const at = m.index! + m[0].indexOf(m[2]) + (m[2].length - m[2].trimStart().length);
    const r = rule(at);
    out.push({ file, start: shift + at, end: shift + at + url.length, text: url, kind, path, label: r.label, tag, place: r.place });
  }
  return out;
}

// プロジェクト全体の参照を調べる
export function scanRefs(files: Record<string, string>, assets: Iterable<string>): RefScan {
  const assetSet = new Set(assets);
  const refs: AssetRef[] = [];
  const broken: AssetRef[] = [];
  const add = (r: Omit<AssetRef, 'asset'>, base: string, mustBeImage: boolean) => {
    const p = resolvePath(base, r.text);
    if (!p) return;
    if (assetSet.has(p)) refs.push({ ...r, asset: p });
    else if (files[p] === undefined && (mustBeImage || isImagePath(p))) broken.push({ ...r, asset: p });
  };

  for (const [file, src] of Object.entries(files)) {
    if (isHtml(file)) {
      const doc = parseHtml(src);
      for (const n of doc.all) {
        if (n.implied) continue;
        const label = nodeName(n);
        const place = `${file}#${n.path}`;
        for (const a of URL_ATTRS[n.tag] ?? []) {
          const r = attrValueRange(src, n, a);
          if (r && r[1] > r[0]) add({ file, start: r[0], end: r[1], text: src.slice(r[0], r[1]).trim(), kind: 'src', path: n.path, label, tag: n.tag, place }, file, n.tag === 'img');
        }
        if (n.attrs.srcset !== undefined) {
          const r = attrValueRange(src, n, 'srcset');
          if (r) for (const [s, e] of srcsetParts(src.slice(r[0], r[1]))) add({ file, start: r[0] + s, end: r[0] + e, text: src.slice(r[0] + s, r[0] + e), kind: 'srcset', path: n.path, label, tag: n.tag, place }, file, true);
        }
        for (const a of LINK_ATTRS) {
          if (URL_ATTRS[n.tag]?.includes(a)) continue;
          const r = attrValueRange(src, n, a);
          if (!r) continue;
          const text = src.slice(r[0], r[1]).trim();
          const p = resolvePath(file, text);
          if (p && assetSet.has(p)) add({ file, start: r[0], end: r[1], text, kind: 'attr', path: n.path, label, tag: n.tag, place }, file, false);
        }
        if (n.attrs.style !== undefined) {
          const r = attrValueRange(src, n, 'style');
          if (r) for (const x of cssRefs(file, src.slice(r[0], r[1]), r[0], () => ({ label, place }), n.path, 'style', n.tag)) add(x, file, false);
        }
        if (n.tag === 'style' && n.closeStart !== null) {
          const css = src.slice(n.tagEnd, n.closeStart);
          const sheet = parseCss(css);
          const sel = (at: number) => {
            const r = sheet.rules.find((x) => x.open <= at && at <= x.close);
            return { label: r?.selector ?? '<style>', place: `${file}@${n.tagEnd + (r?.open ?? 0)}` };
          };
          for (const x of cssRefs(file, css, n.tagEnd, sel, null, 'css', null)) add(x, file, false);
        }
      }
    } else if (isCss(file)) {
      const sheet = parseCss(src);
      const sel = (at: number) => {
        const r = sheet.rules.find((x) => x.selStart <= at && at <= x.close);
        return { label: r?.selector ?? '', place: `${file}@${r?.open ?? at}` };
      };
      for (const x of cssRefs(file, src, 0, sel, null, 'css', null)) add(x, file, false);
    }
  }

  // 確かな参照のほかに、素材の名前が書いてある所（スクリプト・コメント・独自の属性など）は「不明」
  const unknown: UnknownRef[] = [];
  const known = new Map<string, [number, number][]>();
  for (const r of [...refs, ...broken]) known.set(r.file, [...(known.get(r.file) ?? []), [r.start, r.end]]);
  const elsewhere = elsewhereChecker(files, (p) => assetSet.has(p) || files[p] !== undefined);
  for (const asset of assetSet) {
    const base = asset.split('/').pop()!;
    if (!base) continue;
    for (const name of new Set([base, urlPath(base)])) for (const [file, src] of Object.entries(files)) {
      if (!isHtml(file) && !isCss(file) && !isJs(file) && !/\.(json|txt|md|xml|svg)$/i.test(file)) continue;
      let at = src.indexOf(name);
      while (at >= 0) {
        const inKnown = (known.get(file) ?? []).some(([s, e]) => at >= s && at < e);
        // 同じ名前の別のファイル（photos/a.png と images/a.png）への確かな参照なら数えない。
        // 確かな参照の外でも、名前の前のフォルダから別のファイルだとはっきり分かるなら数えない
        if (!inKnown && !elsewhere(file, at, name.length, asset)) {
          const ls = src.lastIndexOf('\n', at) + 1;
          const le = src.indexOf('\n', at);
          unknown.push({ asset, file, offset: at, line: lineAt(src, at), snippet: src.slice(ls, le < 0 ? undefined : le).trim().slice(0, 120) });
        }
        at = src.indexOf(name, at + name.length);
      }
    }
  }
  return { refs, broken, unknown };
}

// 名前（images/room.png の room.png）が、書いてあるファイルの場所からたどると target とは別の、確かにあるファイルを
// 指すとはっきり分かるか調べる関数を返す（同じ名前の別のファイルの話なので、target の参照不明には数えない）。
// 迷うときはすべて false（参照不明のまま）にする：
// ・HTML・CSS・SVG 以外（JavaScript は読み込むページで道筋が変わる）
// ・<script> の中、onclick などの属性、javascript: の中（文字をつないだり、別の場所を基準にしたりできる）。<head> の中。<base href> のあるページ全体
// ・属性の値が名前で終わるパスそのものでないとき（"images/客室/room.png" を途中で切らない）
// ・本文やコメントで、パスの前後が空白や記号ではっきり区切られていないとき（日本語や空白を含むパスかもしれない）
// ・フォルダが書いていない・たどった先がない・target 自身を指すとき
export function elsewhereChecker(files: Record<string, string>, exists: (path: string) => boolean): (file: string, at: number, len: number, target: string) => boolean {
  const zones = new Map<string, { blocked: [number, number][]; attrs: [number, number][] }>();
  const zoneOf = (file: string, src: string) => {
    let z = zones.get(file);
    if (z) return z;
    z = { blocked: [], attrs: [] };
    if (!isCss(file)) {
      const doc = parseHtml(src);
      if (/<base\b[^>]*\bhref\s*=/i.test(src)) z.blocked.push([0, src.length + 1]); // 相対パスの基準が変わる
      if (doc.head) z.blocked.push([doc.head.start, doc.head.closeStart ?? src.length + 1]); // <meta content> などは基準がはっきりしない
      for (const s of doc.scripts) z.blocked.push([s.start, s.end]);
      for (const n of doc.all) {
        if (n.implied) continue;
        if (n.tag === 'script') z.blocked.push([n.start, n.end < 0 ? src.length + 1 : n.end]);
        for (const a of Object.keys(n.attrLoc)) {
          const r = attrValueRange(src, n, a);
          if (!r) continue;
          if (/^on/i.test(a) || /^\s*javascript:/i.test(src.slice(r[0], r[1]))) z.blocked.push(r);
          else z.attrs.push(r);
        }
      }
    }
    zones.set(file, z);
    return z;
  };
  const inside = (list: [number, number][], at: number) => list.find(([s, e]) => at >= s && at < e);
  const PATH = /[\w.\-/%~]/;
  const BEFORE = /["'(=>]/;
  const AFTER = /["')<>?#,;]/;
  return (file, at, len, target) => {
    const src = files[file];
    if (src === undefined || (!isHtml(file) && !isCss(file) && !/\.svg$/i.test(file))) return false;
    const z = zoneOf(file, src);
    if (inside(z.blocked, at)) return false;
    let written: string;
    const attr = inside(z.attrs, at);
    if (attr) {
      // 属性の値は、値そのもの全体が名前で終わるパスのときだけ
      const raw = src.slice(attr[0], attr[1]);
      const start = attr[0] + (raw.length - raw.trimStart().length);
      const value = raw.trim();
      if (start + value.length !== at + len) return false;
      written = value;
    } else {
      let i = at;
      while (i > 0 && PATH.test(src[i - 1])) i--;
      const before = src[i - 1];
      const after = src[at + len];
      if (before !== undefined && !BEFORE.test(before)) {
        if (!/\s/.test(before)) return false; // 日本語などの文字に続いている：パスの途中かもしれない
        let k = i - 1;
        while (k > 0 && /\s/.test(src[k - 1])) k--;
        if (k > 0 && PATH.test(src[k - 1])) return false; // 空白の前も英数字：空白を含むパスかもしれない
      }
      if (after !== undefined && !/\s/.test(after) && !AFTER.test(after)) return false;
      written = src.slice(i, at + len);
    }
    if (!written.slice(0, written.length - len).includes('/')) return false;
    const to = resolvePath(file, written);
    return !!to && to !== target && exists(to);
  };
}

// CSS ファイルを読み込んでいるページ
export function pagesUsingCss(files: Record<string, string>, css: string): string[] {
  return Object.keys(files).filter((f) => isHtml(f) && parseHtml(files[f]).stylesheets.some((s) => resolvePath(f, s.href) === css));
}

// 置いた場所の数（同じ要素の src と srcset、同じ CSS のルールの中の url() は1か所と数える）
export function placeCount(refs: AssetRef[]): number {
  return new Set(refs.map((r) => r.place)).size;
}

// 素材の使われ方
// retired：名前を変えたときに、元に戻すために残した古い名前（meta.retiredAssets）
export type AssetStatus = 'used' | 'unknown' | 'history' | 'retired' | 'unused';
export const STATUS_LABEL: Record<AssetStatus, string> = { used: '使用中', unknown: '参照不明', history: '履歴で使用', retired: '改名前の名前', unused: '未使用' };
export type Retired = Record<string, string>;

// 元に戻す／やり直すの履歴（それぞれの時点のファイルを調べたもの）で使っているか
export function inHistory(asset: string, history: RefScan[]): boolean {
  return history.some((h) => h.refs.some((r) => r.asset === asset) || h.unknown.some((u) => u.asset === asset));
}

// 今のファイルで使っていれば「使用中」、名前だけ見つかれば「参照不明」、履歴の中だけなら「履歴で使用」、
// 使っていない改名前の名前なら「改名前の名前」。どれでもなければ「未使用」（ユーザーが保管している素材）
export function assetStatus(asset: string, scan: RefScan, history: RefScan[], retired: Retired = {}): AssetStatus {
  if (scan.refs.some((r) => r.asset === asset)) return 'used';
  if (scan.unknown.some((u) => u.asset === asset)) return 'unknown';
  if (inHistory(asset, history)) return 'history';
  if (retired[asset] !== undefined) return 'retired';
  return 'unused';
}

// 同じ中身の素材がいくつかあるとき（名前を変える前の古い名前が残っているときなど）、どれを使うか。
// 今使っている素材を優先し、改名前の名前（今使っていないもの）は最後にする
export function preferredAsset(candidates: string[], scan: RefScan, history: RefScan[], retired: Retired = {}): string | null {
  const rank: Record<AssetStatus, number> = { used: 0, unknown: 1, unused: 2, history: 3, retired: 4 };
  const key = (a: string) => {
    const st = assetStatus(a, scan, history, retired);
    // 履歴で使っている改名前の名前も、新しい名前より後ろ
    return rank[st] + (retired[a] !== undefined && st === 'history' ? 2 : 0);
  };
  return [...candidates].sort((a, b) => key(a) - key(b))[0] ?? null;
}

// サイトとして書き出す素材。履歴にだけ残っている素材と、使っていない改名前の名前は入れない。
// 参照不明・未使用（ユーザーが保管している）素材は勝手に外さない
export function exportAssets(assets: string[], scan: RefScan, history: RefScan[], retired: Retired = {}): string[] {
  return assets.filter((a) => {
    const st = assetStatus(a, scan, history, retired);
    return st !== 'history' && st !== 'retired';
  });
}

// 改名前の名前から、名前を変えた先をたどる（A→B→C なら C）。途中で途切れる・輪になるときは null
export function finalName(old: string, retired: Retired): string | null {
  const seen = new Set([old]);
  let cur = retired[old];
  while (cur !== undefined && retired[cur] !== undefined) {
    if (seen.has(cur)) return null;
    seen.add(cur);
    cur = retired[cur];
  }
  return cur ?? null;
}

export interface Cleanup {
  assets: Record<string, string>;
  retired: Retired;
  removed: string[]; // 整理した古い名前
  restored: string[]; // 使っているので、普通の素材に戻した名前
}

// 開き直したときに、不要になった改名前の名前を整理する。次の条件をすべて満たすときだけ消す。
// - 今のファイルから参照されていない（参照不明にも当たらない）
// - 元に戻す／やり直すの履歴から参照されていない
// - 名前を変えた先（A→B→C なら C）の素材があり、中身が完全に同じ
// 判断できないときは消さない。今使っている改名前の名前は、普通の素材に戻す
export function cleanupRetired(files: Record<string, string>, assets: Record<string, string>, retired: Retired | undefined, history: RefScan[]): Cleanup {
  const map: Retired = { ...(retired ?? {}) };
  const out = { ...assets };
  const removed: string[] = [];
  const restored: string[] = [];
  if (!Object.keys(map).length) return { assets: out, retired: map, removed, restored };
  const scan = scanRefs(files, Object.keys(assets));
  for (const old of Object.keys(map)) {
    if (assets[old] === undefined) {
      delete map[old]; // もう無い名前の印だけ外す
      continue;
    }
    if (scan.refs.some((r) => r.asset === old) || scan.unknown.some((u) => u.asset === old)) {
      delete map[old];
      restored.push(old);
    }
  }
  for (const old of Object.keys(map)) {
    if (inHistory(old, history)) continue;
    const to = finalName(old, retired ?? {});
    if (!to || map[to] !== undefined || assets[to] === undefined || assets[to] !== assets[old]) continue;
    if (scan.refs.some((r) => r.asset === old) || scan.unknown.some((u) => u.asset === old)) continue;
    removed.push(old);
  }
  for (const old of removed) {
    delete out[old];
    delete map[old];
  }
  return { assets: out, retired: map, removed, restored };
}

// 素材の名前を変える（データだけ）。新しい名前で登録し、確かな参照を書き換え、古い名前は「改名前の名前」として残す
// （元に戻すと古い名前の参照に戻るため。素材は履歴に入れないので消さない）
export function renamePlan(files: Record<string, string>, assets: Record<string, string>, retired: Retired | undefined, from: string, to: string, refs: AssetRef[]) {
  return {
    assets: { ...assets, [to]: assets[from] },
    retired: { ...(retired ?? {}), [from]: to },
    files: retarget(files, refs.filter((r) => r.asset === from), to),
  };
}

// 参照を、新しいパスに書き換える（後ろから。前の位置がずれないように）。to はプロジェクトのルートからのパス
export function retarget(files: Record<string, string>, refs: AssetRef[], to: string): Record<string, string> {
  const out: Record<string, string> = {};
  const byFile = new Map<string, AssetRef[]>();
  for (const r of refs) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  for (const [file, list] of byFile) {
    let src = files[file];
    for (const r of [...list].sort((a, b) => b.start - a.start)) {
      // パスの後ろの ?v=1 や #id はそのまま残す
      const tail = /[?#].*$/.exec(r.text)?.[0] ?? '';
      src = src.slice(0, r.start) + urlPath(relativePath(file, to)) + tail + src.slice(r.end);
    }
    out[file] = src;
  }
  return out;
}
