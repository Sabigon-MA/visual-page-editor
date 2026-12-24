import { invoke, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open as openDialog, save as saveDialog } from '@tauri-apps/plugin-dialog';
import { exists, readFile, readTextFile, writeFile, writeTextFile } from '@tauri-apps/plugin-fs';
import { saveAs } from 'file-saver';
import { projectZip } from '../../codegen/project';
import { siteZip, toHTML } from '../../codegen/toHTML';
import { isDirty, projectOf, useEditor } from '../../store/elements';
import { parseProject, serializeProject } from '../../store/projectIO';
import { useRecent } from '../../store/recent';
import type { CodeFormat } from '../../types/element';
import { DEFAULT_SCREEN } from '../../model/screens';
import { buildTemplate, type SiteTemplate } from '../../model/templates';
import { IMAGE_EXTS, loadImage, mimeOf } from '../../utils/image';
import { choiceDialog, confirmDialog, promptDialog } from '../Dialog/confirm';
import { toast } from '../common/Toast';
import { onStudioTitle, openOldEditorOnce, protectStudio, studioTitle, useEngine } from '../Studio/engine';

// デスクトップ版（Tauri）では OS のダイアログでパスを選んで直接書き込む。
// ブラウザ版も保存先を選んで書き込む（File System Access API。Chrome・Edge）。使えないブラウザはダウンロード。
export const desktop = isTauri();

const EXT = 'vpe';
const PROJECT_FILTER = { name: 'visual-page-editor プロジェクト', extensions: [EXT, 'json'] };
const PROJECT_TYPE = 'application/json';

type FileFilter = { name: string; extensions: string[] };
type PickerTypes = { types: { description: string; accept: Record<string, string[]> }[] };
type PickerWindow = Window & {
  showSaveFilePicker?(opts: PickerTypes & { suggestedName?: string }): Promise<FileSystemFileHandle>;
  showOpenFilePicker?(opts: PickerTypes & { multiple?: boolean }): Promise<FileSystemFileHandle[]>;
};
const picker = (typeof window === 'undefined' ? {} : window) as PickerWindow;

// ブラウザ版で開いている・保存したプロジェクトファイル（上書き保存先。ページを読み込み直すと忘れる）
let projectHandle: FileSystemFileHandle | null = null;

const pickerTypes = (filter: FileFilter, type: string): PickerTypes => ({
  types: [{ description: filter.name, accept: { [type.split(';')[0]]: filter.extensions.map((e) => `.${e}`) } }],
});

// 保存先を選ぶ。キャンセルしたら null、保存先を選べないブラウザなら undefined
async function pickSaveFile(name: string, filter: FileFilter, type: string): Promise<FileSystemFileHandle | null | undefined> {
  if (!picker.showSaveFilePicker) return undefined;
  try {
    return await picker.showSaveFilePicker({ suggestedName: name, ...pickerTypes(filter, type) });
  } catch (e) {
    if ((e as DOMException).name === 'AbortError') return null;
    throw e;
  }
}

// 保存先を選べないブラウザ（Firefox・Safari など）：ダウンロードする前にファイル名を決めてもらう。キャンセルなら null
const lastNames: Record<string, string> = {}; // 拡張子ごとに、前回付けた名前
async function askDownloadName(name: string, ext: string): Promise<string | null> {
  const where = /firefox/i.test(navigator.userAgent)
    ? '保存先を毎回選ぶには、Firefox の設定 →「一般」→「ファイルとプログラム」の「ダウンロード」で「ファイルごとに保存先を指定する」をオンにしてください。'
    : '保存先を毎回選ぶには、ブラウザのダウンロードの設定で「保存前に保存先を確認する」をオンにしてください。';
  const input = await promptDialog({
    title: 'ファイル名を付けて保存',
    message: `このブラウザでは、ファイルはダウンロードフォルダに保存されます。${where}`,
    ok: '保存',
    input: { label: 'ファイル名', value: lastNames[ext] ?? name },
  });
  if (input === null) return null;
  const clean = input.replace(/[\\/:*?"<>|]/g, '').trim() || name;
  const file = clean.toLowerCase().endsWith(`.${ext}`) ? clean : `${clean}.${ext}`;
  lastNames[ext] = file;
  return file;
}

async function writeHandle(handle: FileSystemFileHandle, data: Uint8Array | string) {
  const w = await handle.createWritable();
  await w.write(data as FileSystemWriteChunkType);
  await w.close();
}

export const baseName = (path: string) => path.split(/[\\/]/).pop() ?? path;

// タイトルやダイアログに出すプロジェクト名（保存していなければ「無題」）
export function projectName(path = useEditor.getState().filePath): string {
  return path ? baseName(path).replace(/\.vpe(\.json)?$|\.json$/i, '') : '無題';
}

async function showError(title: string, e: unknown) {
  await confirmDialog({ title, message: e instanceof Error ? e.message : String(e), ok: '閉じる' });
}

async function saveBytes(name: string, data: Uint8Array | string, type: string, filter: FileFilter) {
  if (!desktop) {
    try {
      const handle = await pickSaveFile(name, filter, type);
      if (handle === null) return;
      if (handle) {
        await writeHandle(handle, data);
        toast(`「${handle.name}」に書き出しました`);
        return;
      }
    } catch (e) {
      await showError('書き出せませんでした', e);
      return;
    }
    const file = await askDownloadName(name, filter.extensions[0]);
    if (!file) return;
    saveAs(new Blob([data as BlobPart], { type }), file);
    toast(`「${file}」を書き出しました`);
    return;
  }
  try {
    const path = await saveDialog({ defaultPath: name, filters: [filter] });
    if (!path) return;
    if (typeof data === 'string') await writeTextFile(path, data);
    else await writeFile(path, data);
    toast(`「${baseName(path)}」に書き出しました`);
  } catch (e) {
    await showError('書き出せませんでした', e);
  }
}

export function exportHTML() {
  const project = projectOf(useEditor.getState());
  void saveBytes('craft-export.html', toHTML(project), 'text/html;charset=utf-8', { name: 'HTML', extensions: ['html'] });
}

// 静的サイト（index.html・ページごとの HTML・画像）の zip。そのまま Web サーバーに置いて公開できる
export function exportSite() {
  const data = siteZip(projectOf(useEditor.getState()));
  void saveBytes('site.zip', data, 'application/zip', { name: 'zip', extensions: ['zip'] });
}

export function exportZip(format: CodeFormat = useEditor.getState().codeFormat) {
  const data = projectZip(projectOf(useEditor.getState()), format);
  void saveBytes(`craft-export-${format}.zip`, data, 'application/zip', { name: 'zip', extensions: ['zip'] });
}

// 上書き保存。保存先が決まっていなければ「名前を付けて保存」になる。保存できたら true。
export async function saveProjectFile(): Promise<boolean> {
  if (!desktop) return projectHandle ? writeProjectHandle(projectHandle) : saveProjectFileAs();
  const path = useEditor.getState().filePath;
  return path ? writeProject(path) : saveProjectFileAs();
}

export async function saveProjectFileAs(): Promise<boolean> {
  if (!desktop) {
    let handle: FileSystemFileHandle | null | undefined;
    try {
      handle = await pickSaveFile(projectHandle?.name ?? `project.${EXT}`, PROJECT_FILTER, PROJECT_TYPE);
    } catch (e) {
      await showError('保存できませんでした', e);
      return false;
    }
    if (handle === null) return false;
    if (handle) return writeProjectHandle(handle);
    const file = await askDownloadName(`project.${EXT}`, EXT);
    if (!file) return false;
    const json = serializeProject(projectOf(useEditor.getState()));
    saveAs(new Blob([json], { type: 'application/json;charset=utf-8' }), file);
    useEditor.getState().markSaved(null);
    toast(`「${file}」を保存しました（ダウンロード）`);
    return true;
  }
  try {
    const current = useEditor.getState().filePath;
    const path = await saveDialog({ defaultPath: current ?? `${projectName()}.${EXT}`, filters: [PROJECT_FILTER] });
    return path ? await writeProject(path) : false;
  } catch (e) {
    await showError('保存できませんでした', e);
    return false;
  }
}

async function writeProjectHandle(handle: FileSystemFileHandle): Promise<boolean> {
  try {
    await writeHandle(handle, serializeProject(projectOf(useEditor.getState())));
    projectHandle = handle;
    useEditor.getState().markSaved(null);
    toast(`「${handle.name}」に保存しました`);
    return true;
  } catch (e) {
    await showError(`「${handle.name}」に保存できませんでした`, e);
    return false;
  }
}

async function writeProject(path: string): Promise<boolean> {
  try {
    await writeTextFile(path, serializeProject(projectOf(useEditor.getState())));
    useEditor.getState().markSaved(path);
    useRecent.getState().add(path);
    toast(`「${baseName(path)}」に保存しました`);
    return true;
  } catch (e) {
    await showError(`「${baseName(path)}」に保存できませんでした`, e);
    return false;
  }
}

// 保存していない変更があれば、保存するか尋ねる。続けてよければ true（キャンセルなら false）。
export async function askSaveChanges(): Promise<boolean> {
  if (!isDirty(useEditor.getState())) return true;
  const choice = await choiceDialog({
    title: `「${projectName()}」への変更を保存しますか？`,
    message: '保存しないと、前回の保存からの変更は失われます。',
    ok: '保存',
    alt: '保存しない',
  });
  if (choice === 'ok') return saveProjectFile();
  return choice === 'alt';
}

// 新しいプロジェクト：保存していない変更を確かめてから、空白のページ（テンプレートを選んだらそのページ構成）で作る。
// ページの幅は PC の標準の幅（書き出したページは画面の幅に合わせて伸び縮みし、スマホ用のレイアウトも作る）
export async function newProject(template?: SiteTemplate) {
  if (!(await askSaveChanges())) return;
  projectHandle = null;
  if (template) useEditor.getState().loadProject(buildTemplate(template, DEFAULT_SCREEN));
  else useEditor.getState().newProject(DEFAULT_SCREEN);
}

// handle はブラウザ版で開いたファイル（上書き保存先にする）
async function loadProjectText(name: string, read: () => Promise<string>, path: string | null, handle: FileSystemFileHandle | null = null): Promise<boolean> {
  try {
    const project = parseProject(await read());
    if (!(await askSaveChanges())) return false;
    projectHandle = handle;
    useEditor.getState().loadProject(project, path);
    if (path) useRecent.getState().add(path);
    return true;
  } catch (e) {
    await showError('プロジェクトを開けませんでした', new Error(`${name}: ${(e as Error).message}`));
    return false;
  }
}

// デスクトップ版：パスを指定して開く（最近使ったファイル・関連付けから起動）
export async function openProjectPath(path: string): Promise<boolean> {
  if (!(await exists(path).catch(() => false))) {
    useRecent.getState().remove(path);
    await showError('プロジェクトを開けませんでした', new Error(`「${path}」が見つかりません。移動または削除された可能性があります。`));
    return false;
  }
  return loadProjectText(baseName(path), () => readTextFile(path), path);
}

// 関連付け（ダブルクリック）・2 回目の起動から旧 .vpe を開く。.vpe は以前のエディターで開く（新しい PageEdit への変換は段階 10）。
// 新しい PageEdit を使っているときは、先に今の作業を保存して守り、開けたときだけ以前のエディターへ移る（選んだことは覚えない）
async function openFromOs(path: string) {
  if (useEngine.getState().studio) {
    // 作業を守れたあとでファイルを開き、開けたときだけ編集画面を閉じる（開けない・やめたときは、編集も下書きもそのまま）
    let tried = false;
    const moved = await protectStudio('switch', () => ((tried = true), openProjectPath(path)));
    if (moved) openOldEditorOnce();
    else if (!tried) toast('今の作業を保存できなかったため、ファイルはまだ開いていません。編集を続けられます');
    return;
  }
  await openProjectPath(path);
}

export function openProjectFile() {
  if (desktop) {
    void (async () => {
      const path = await openDialog({ multiple: false, directory: false, filters: [PROJECT_FILTER] });
      if (path) await loadProjectText(baseName(path), () => readTextFile(path), path);
    })();
    return;
  }
  if (picker.showOpenFilePicker) {
    void (async () => {
      let handle: FileSystemFileHandle;
      try {
        [handle] = await picker.showOpenFilePicker!({ multiple: false, ...pickerTypes(PROJECT_FILTER, PROJECT_TYPE) });
      } catch (e) {
        if ((e as DOMException).name !== 'AbortError') await showError('プロジェクトを開けませんでした', e);
        return;
      }
      const file = await handle.getFile();
      await loadProjectText(file.name, () => file.text(), null, handle);
    })();
    return;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = `.${EXT},.json,application/json`;
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) void loadProjectText(file.name, () => file.text(), null);
  };
  input.click();
}

// 画像ファイルを埋め込んで追加する（id を指定するとその画像要素の画像を差し替える）
export async function insertImageBlob(blob: Blob, opts: { pos?: { x: number; y: number }; id?: string } = {}) {
  try {
    useEditor.getState().addImage(await loadImage(blob), opts);
  } catch (e) {
    await showError('画像を挿入できませんでした', e);
  }
}

// 画像ファイルを選ぶ（キャンセルしたら null）
export function pickImageFile(): Promise<Blob | null> {
  if (desktop) {
    return (async () => {
      const path = await openDialog({ multiple: false, directory: false, filters: [{ name: '画像', extensions: IMAGE_EXTS }] });
      if (!path) return null;
      try {
        return new Blob([await readFile(path)], { type: mimeOf(path) });
      } catch (e) {
        await showError('画像を読み込めませんでした', e);
        return null;
      }
    })();
  }
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/png,image/jpeg,image/gif,image/webp,image/svg+xml';
    input.onchange = () => resolve(input.files?.[0] ?? null);
    input.oncancel = () => resolve(null);
    input.click();
  });
}

// ファイルを選んで画像を挿入する
export function insertImage(id?: string) {
  void pickImageFile().then((blob) => blob && insertImageBlob(blob, { id }));
}

// ファビコン（ブラウザのタブに出るアイコン）を選ぶ
// サイトの画像（ファビコン・SNS で共有したときの画像）を選ぶ
export async function chooseSiteImage(key: 'favicon' | 'ogImage') {
  const blob = await pickImageFile();
  if (!blob) return;
  try {
    const { dataUrl, ext } = await loadImage(blob, { optimize: false });
    const s = useEditor.getState();
    s.setSite({ [key]: s.addAsset(dataUrl, ext) });
  } catch (e) {
    await showError('画像を読み込めませんでした', e);
  }
}

// デスクトップ版の初期化：ウィンドウのタイトル、閉じるときの確認、関連付けから開いたファイル
export function initDesktop() {
  if (!desktop) return;
  const win = getCurrentWindow();

  // タイトルにファイル名（新しい PageEdit では制作物の名前）を出す。保存していない変更があれば先頭に ● を付ける。
  let title = '';
  const updateTitle = () => {
    const s = useEditor.getState();
    const next = useEngine.getState().studio ? (studioTitle() ?? 'PageEdit') : `${isDirty(s) ? '● ' : ''}${projectName(s.filePath)} — visual-page-editor`;
    if (next !== title) void win.setTitle((title = next));
  };
  updateTitle();
  useEditor.subscribe(updateTitle);
  useEngine.subscribe(updateTitle);
  onStudioTitle(updateTitle);

  // 閉じる前に、新しい PageEdit の作業を保存して守る（自動保存の待ちがあればすぐ保存し、保存中なら終わるのを待つ）。
  // 次に、以前のエディターの保存していない変更を確かめる。どちらかで「編集に戻る」を選んだら閉じない。
  // 確かめている途中にもう一度閉じる操作をしても、確認や保存を重ねない
  let closing = false;
  void win.onCloseRequested(async (e) => {
    e.preventDefault();
    if (closing) return;
    closing = true;
    try {
      if (useEngine.getState().studio && !(await protectStudio('quit'))) return;
      if (!(await askSaveChanges())) return;
      await win.destroy();
    } finally {
      closing = false;
    }
  });

  void invoke<string | null>('startup_file').then((path) => {
    if (path) void openFromOs(path);
  });
  void listen<string>('open-file', (e) => void openFromOs(e.payload));
}
