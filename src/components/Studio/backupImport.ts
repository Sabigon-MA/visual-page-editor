// ホームの「バックアップから開く」：編集用バックアップ（控えの zip）を確かめて、新しい制作物として保存してから開く（K-01・K-02）。
// 元の制作物の ID は使わず、いまある制作物は書き換えない。読めない・保存できないときは何も残さない
import { readBackup, type BackupContent } from '../../doc/backup';
import { newId } from '../../doc/samples';
import type { DocProject } from '../../doc/types';
import { logActivity, putProject } from '../../store/docStorage';
import { classifySaveError } from '../../store/saveQueue';
import { useStudio } from '../../store/studio';
import { confirmDialog, promptDialog } from '../Dialog/confirm';
import { toast } from '../common/Toast';

const list = (items: string[], max = 5) => `${items.slice(0, max).map((x) => `・${x}`).join('\n')}${items.length > max ? `\n・ほか ${items.length - max} 件` : ''}`;

// ファイルを選ぶ（選ばなければ null）
function pickZip(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.zip,application/zip';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

// 読み込む前に見せる内容
export function backupSummary(c: BackupContent): string {
  const lines = [
    `元の制作物：${c.name}${c.planName ? `（${c.planName}）` : ''}`,
    c.exportedAt ? `書き出した日時：${new Date(c.exportedAt).toLocaleString('ja-JP')}` : '',
    `ページ ${c.pages.length} 件・ファイル ${Object.keys(c.files).length} 件・画像 ${Object.keys(c.assets).length} 件`,
  ].filter(Boolean);
  if (c.missing.length) lines.push('', `ページで使っているのに、バックアップに入っていない画像が ${c.missing.length} 件あります（書き出したときに壊れていて除いたものを含みます）。画像は表示されません。あとで画像を選び直してください：`, list(c.missing));
  if (c.broken.length) lines.push('', `データが壊れている画像が ${c.broken.length} 件あります。そのまま入れるので、画像置き場で選び直せます：`, list(c.broken));
  if (c.binary.length) lines.push('', `文字として読めないファイル ${c.binary.length} 件は、画像としてそのまま残します：`, list(c.binary));
  lines.push('', '新しい制作物として保存します。いまある制作物は変わりません。', '入っていないもの：記録（別案と履歴の過去の記録）・ほかの制作案・元に戻す／やり直すの履歴・画面の表示の状態・ページのつながりの未確定の下書き。');
  return lines.join('\n');
}

// バックアップの中身から、新しい制作物を作る（ID は新しく作る）
export function projectFromBackup(c: BackupContent, name: string, now = Date.now()): DocProject {
  return { version: 2, id: newId(), name, files: { ...c.files }, assets: { ...c.assets }, meta: { ...c.meta, updatedAt: now } };
}

let busy = false;

// 選んだバックアップを開く。開いたら true（保存はできたが、ほかの制作物を開いていたため開かなかったときは false）
export async function openBackup(file?: File | null): Promise<boolean> {
  if (busy) return false;
  busy = true;
  try {
    const f = file === undefined ? await pickZip() : file;
    if (!f) return false;
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await f.arrayBuffer());
    } catch {
      await confirmDialog({ title: 'バックアップを読めませんでした', message: `「${f.name}」を読めませんでした。`, ok: '閉じる' });
      return false;
    }
    const r = readBackup(bytes);
    if (!r.ok) {
      await confirmDialog({ title: 'このファイルは開けません', message: `「${f.name}」：${r.reason}\n\n何も保存していません。いまある制作物は変わりません。`, ok: '閉じる' });
      return false;
    }
    const name = await promptDialog({
      title: '続きを編集するためのZIPから開きます',
      message: backupSummary(r.content),
      input: { label: '新しい制作物の名前', value: r.content.name },
      ok: '新しい制作物として開く',
      cancel: 'やめる',
    });
    if (name === null) return false;
    const p = projectFromBackup(r.content, name.trim() || r.content.name);
    try {
      // 1 回の書き込みで保存する（失敗したら、制作物は作られない）
      await putProject(p);
    } catch (e) {
      await confirmDialog({ title: '保存できなかったため、開いていません', message: `${classifySaveError(e).message}\n\n新しい制作物は作っていません。いまある制作物は変わりません。`, ok: '閉じる' });
      return false;
    }
    logActivity({ kind: 'create', projectId: p.id, name: p.name, detail: '編集用バックアップから' });
    // 保存を待っているあいだに、ほかの制作物を開いていたら、その編集画面は切り替えない（作った制作物はホームの一覧に残る）
    const s = useStudio.getState();
    if (s.project || s.screen !== 'home') {
      toast.ok(`バックアップから新しい制作物「${p.name}」を作りました。編集中の画面はそのままです。ホームの一覧から開けます`);
      return false;
    }
    s.openProject(p);
    toast[r.content.missing.length || r.content.broken.length ? 'warn' : 'ok'](r.content.missing.length || r.content.broken.length ? `バックアップから開きました。見つからない・壊れた画像が ${r.content.missing.length + r.content.broken.length} 件あります` : 'バックアップから、新しい制作物として開きました');
    return true;
  } finally {
    busy = false;
  }
}
