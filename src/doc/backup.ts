// 編集用バックアップ（控えの zip）を読んで、新しい制作物の中身を作る（K-01〜K-03）。
// 受け付けるのは、PageEdit の復旧情報（_pageedit-recovery/recovery.json）が入った zip だけ。ふつうのサイトの zip は読まない。
// ファイルは文字として読むだけで、HTML の表示や JavaScript の実行はしない。どこにも保存しない（保存は呼ぶ側が 1 回で行う）
import { unzipSync } from 'fflate';
import { brokenAssets } from './assetCheck';
import { scanRefs } from './assetRefs';
import { isImagePath } from './images';
import { isHtml, type DocMeta } from './types';

export const RECOVERY_FORMAT = 'pageedit-recovery';
export const RECOVERY_VERSION = 1;

// 読み込める大きさの上限（壊れた zip や、展開すると極端に大きくなる zip を止める）
export const BACKUP_LIMITS = { files: 5000, total: 512 * 1024 * 1024, entry: 256 * 1024 * 1024, ratio: 200 };

// 復旧情報の置き場所。サイトのファイルと名前がぶつかるときは _pageedit-recovery-2 のように番号が付く
const RECOVERY_PATH = /^_pageedit-recovery(?:-(\d+))?\/recovery\.json$/;

export interface BackupContent {
  name: string; // 元の制作物の名前
  exportedAt: string | null; // 書き出した日時（ISO）
  planName: string | null; // 書き出したときに編集していた案
  files: Record<string, string>;
  assets: Record<string, string>; // data URL
  meta: Omit<DocMeta, 'updatedAt'>;
  pages: string[];
  missing: string[]; // ページから参照されているのに、zip に入っていない素材（書き出しのときに除いたものを含む）
  broken: string[]; // データが壊れている素材（そのまま入れて、素材トレイで選び直せるようにする）
  binary: string[]; // 画像ではないのに文字として読めないファイル（素材として、そのまま残す）
  recoveryDir: string; // 復旧情報のフォルダー（制作物には入れない）
}

export type BackupRead = { ok: true; content: BackupContent } | { ok: false; reason: string };

const fail = (reason: string): BackupRead => ({ ok: false, reason });

// zip の中のパスとして使えるか（外へ出るパス・絶対パス・ドライブ名・おかしな文字を断る）
export function safeEntryPath(path: string): boolean {
  if (!path || path.length > 500) return false;
  if (path.includes('\\') || path.includes('\0') || /[\u0000-\u001f]/.test(path)) return false;
  if (path.startsWith('/') || /^[a-z]:/i.test(path)) return false;
  const parts = path.split('/');
  return parts.every((p) => p !== '' && p !== '.' && p !== '..');
}

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const MIME: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', png: 'image/png', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif' };
const mimeFor = (path: string) => MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

export function readBackup(bytes: Uint8Array): BackupRead {
  // 1 回目：中身を展開せずに、ファイルの一覧と大きさだけを確かめる
  const seen = new Set<string>();
  const entries: string[] = [];
  let total = 0;
  let problem: string | null = null;
  try {
    unzipSync(bytes, {
      filter(f) {
        if (problem) return false;
        if (f.name.endsWith('/')) return false; // フォルダー
        if (seen.has(f.name)) problem = `同じ名前のファイルが 2 つ入っています（${f.name}）`;
        else if (!safeEntryPath(f.name)) problem = `使えない場所を指すファイルがあります（${f.name}）`;
        else if (f.originalSize > BACKUP_LIMITS.entry) problem = `大きすぎるファイルがあります（${f.name}）`;
        else if (f.size > 0 && f.originalSize > 10 * 1024 * 1024 && f.originalSize / f.size > BACKUP_LIMITS.ratio) problem = `展開すると極端に大きくなるファイルがあります（${f.name}）`;
        seen.add(f.name);
        entries.push(f.name);
        total += f.originalSize;
        if (!problem && entries.length > BACKUP_LIMITS.files) problem = `ファイルが多すぎます（${BACKUP_LIMITS.files} 件まで）`;
        if (!problem && total > BACKUP_LIMITS.total) problem = '展開すると大きすぎます（512 MB まで）';
        return false;
      },
    });
  } catch {
    return fail('zip ファイルとして読めませんでした。ファイルが壊れているか、zip ではありません');
  }
  if (problem) return fail(problem);

  // 復旧情報を探す。番号の大きいものから（小さい番号は、サイト自身のファイルが使っていた場所）
  const candidates = entries
    .map((name) => ({ name, m: RECOVERY_PATH.exec(name) }))
    .filter((x): x is { name: string; m: RegExpExecArray } => !!x.m)
    .sort((a, b) => Number(b.m[1] ?? 1) - Number(a.m[1] ?? 1));
  if (!candidates.length) return fail('PageEdit の「続きを編集するためのZIP」（バックアップ）ではありません（復旧用の情報 _pageedit-recovery/recovery.json が入っていません）。ふつうのサイトの zip は読み込めません');

  // 2 回目：展開する
  let unzipped: Record<string, Uint8Array>;
  try {
    unzipped = unzipSync(bytes);
  } catch {
    return fail('zip の中身を展開できませんでした。ファイルが壊れている可能性があります');
  }
  let real = 0;
  for (const f of Object.values(unzipped)) real += f.length;
  if (real > BACKUP_LIMITS.total) return fail('展開すると大きすぎます（512 MB まで）');

  const text = new TextDecoder('utf-8', { fatal: true });
  let info: Record<string, unknown> | null = null;
  let recoveryPath = '';
  let newer = false;
  for (const c of candidates) {
    try {
      const j: unknown = JSON.parse(text.decode(unzipped[c.name]));
      if (!isObj(j) || j.format !== RECOVERY_FORMAT) continue;
      if (typeof j.version !== 'number' || j.version > RECOVERY_VERSION) {
        newer = true;
        continue;
      }
      info = j;
      recoveryPath = c.name;
      break;
    } catch {
      // 読めない復旧情報は飛ばす（サイト自身のファイルかもしれない）
    }
  }
  if (!info) return fail(newer ? 'このバックアップは、新しい版の PageEdit で作られたため読み込めません。PageEdit を新しくしてからお試しください' : '復旧用の情報（recovery.json）を読めませんでした。ファイルが壊れている可能性があります');
  const recoveryDir = recoveryPath.slice(0, recoveryPath.lastIndexOf('/'));

  const files: Record<string, string> = {};
  const assets: Record<string, string> = {};
  const binary: string[] = [];
  for (const [name, data] of Object.entries(unzipped)) {
    if (name.endsWith('/') || name === recoveryPath) continue;
    if (name.startsWith(`${recoveryDir}/`)) continue; // 復旧情報のフォルダーは制作物に入れない
    if (isImagePath(name)) {
      assets[name] = `data:${mimeFor(name)};base64,${toBase64(data)}`;
      continue;
    }
    try {
      files[name] = text.decode(data);
    } catch {
      // 文字として読めないファイル（フォントなど）：消さずに素材として残す
      assets[name] = `data:application/octet-stream;base64,${toBase64(data)}`;
      binary.push(name);
    }
  }
  const htmls = Object.keys(files).filter(isHtml);
  if (!htmls.length) return fail('バックアップの中にページ（HTML のファイル）がありません');

  const project = isObj(info.project) ? info.project : {};
  const name = typeof project.name === 'string' && project.name.trim() ? project.name.trim() : 'バックアップから開いた制作物';
  const order = Array.isArray(info.pageOrder) ? info.pageOrder.filter((p): p is string => typeof p === 'string' && files[p] !== undefined && isHtml(p)) : [];
  const pageOrder = [...new Set(order)];
  const lastPage = typeof info.lastPage === 'string' && files[info.lastPage] !== undefined ? info.lastPage : undefined;
  const retired: Record<string, string> = {};
  if (isObj(info.retiredAssets)) for (const [k, v] of Object.entries(info.retiredAssets)) if (typeof v === 'string') retired[k] = v;
  const createdAt = typeof info.createdAt === 'number' && Number.isFinite(info.createdAt) && info.createdAt > 0 ? info.createdAt : Date.now();
  const plan = isObj(info.plan) && typeof info.plan.name === 'string' ? info.plan.name : null;

  const meta: Omit<DocMeta, 'updatedAt'> = {
    createdAt,
    ...(lastPage ? { lastPage } : {}),
    ...(pageOrder.length ? { pageOrder } : {}),
    ...(Object.keys(retired).length ? { retiredAssets: retired } : {}),
    ...(info.map !== undefined && info.map !== null ? { map: info.map } : {}),
  };
  const missing = [...new Set(scanRefs(files, Object.keys(assets)).broken.map((r) => r.asset))].sort();
  const broken = Object.keys(brokenAssets(assets)).sort();
  const pages = pageOrder.length ? [...pageOrder, ...htmls.filter((p) => !pageOrder.includes(p)).sort()] : htmls.sort();
  return {
    ok: true,
    content: { name, exportedAt: typeof info.exportedAt === 'string' ? info.exportedAt : null, planName: plan, files, assets, meta, pages, missing, broken, binary, recoveryDir },
  };
}
