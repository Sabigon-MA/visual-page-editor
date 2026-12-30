// 保存と、編集画面を離れるときの確認（UF-16・T-15）。
// 保存できたことを確かめてからホームへ移る。保存できないときは編集内容をこの画面に残し、
// 再試行・控えの書き出し・（はっきり確かめたうえで）保存せずに離れる、を選べるようにする。
import { brokenAssets } from '../../doc/assetCheck';
import { useEffect } from 'react';
import { loadProjectBound } from '../../history/historyDB';
import { resetHistoryView, useHistoryView } from '../../store/historyView';
import { projectSaves, useStudio } from '../../store/studio';
import { pendingDrafts, useFlowView, type FlowDraft } from '../../store/flowView';
import { choiceDialog, confirmDialog } from '../Dialog/confirm';
import { toast, useToast } from '../common/Toast';
import { exportBackup } from './actions';

const st = () => useStudio.getState();

let leaving = false;

// 手で保存する（保存のボタン・Ctrl + S）。最新の変更まで保存できたかを返す
export async function saveNow(): Promise<boolean> {
  const s = st();
  if (!s.project) return true;
  const ok = await projectSaves.flush(s.saveSession);
  if (ok) toast.ok('ブラウザの中に保存しました');
  else toast.warn(`${st().saveError?.message ?? '保存できませんでした'}。入力した内容はこの画面に残っています`);
  return ok;
}

// 編集用バックアップ（控え）を書き出す前に、入るもの・入らないものを伝える（K-01・K-04）。
// 通常のメニューからは「編集用バックアップ」、保存できないときは「控え」と呼ぶ。中身は同じ形
export async function backupWithNotice(kind: 'backup' | 'rescue' = 'rescue') {
  const p = st().project;
  if (!p) return;
  // データが壊れている素材は、ファイルにできないので控えに入らない。書き出す前に名前と件数を知らせる
  const all = Object.keys(p.assets);
  const bad = Object.keys(brokenAssets(p.assets));
  const assets = bad.length
    ? `画像は ${all.length} 件のうち ${all.length - bad.length} 件が入ります。データが壊れている次の ${bad.length} 件は入りません：\n${bad.slice(0, 8).map((a) => `・${a}`).join('\n')}${bad.length > 8 ? `\n・ほか ${bad.length - 8} 件` : ''}`
    : all.length ? `画像（${all.length} 件）` : '';
  const drafts = pendingDrafts().length;
  // 最初は、入るもの・入らないもの・開き方だけ。細かい説明は「詳しく見る」（壊れた画像・未確定の下書きの注意は隠さない）
  const ok = await confirmDialog({
    title: kind === 'backup' ? '続きを編集するためのZIPを保存します' : 'バックアップを保存します',
    message:
      `入るもの：今のページとCSS${bad.length ? '' : assets ? `・${assets}` : ''}。まだ保存できていない最新の変更も入ります。\n` +
      (bad.length ? `⚠ ${assets}\n` : '') +
      `入らないもの：記録・ほかの案・「元に戻す」の履歴${drafts ? `・ページのつながりの未確定の下書き（いま ${drafts} 件あります）` : ''}。\n` +
      '開き方：ホームの「バックアップから開く」で、新しい制作物として続きを編集できます。',
    details:
      '「サイト全体」の作業情報（カードの配置・グループ・親子・メモ・構想ページ）・ページの並び順・画像の改名前の名前は、復旧用の情報として「_pageedit-recovery」フォルダーに入ります。\n' +
      `入らないものは、ほかに、パネルの配置やカーソルの位置${drafts ? '' : '・ページのつながりの未確定の下書き'}です。\n` +
      'サイトとして公開するときは、「サイトを書き出す」を使ってください。',
    ok: '保存する',
  });
  if (ok) exportBackup(kind);
}

// 編集画面を閉じる。前の制作物の操作のお知らせも消す
// （「選び直す」「元に戻す」などのボタンを、次に開いた制作物で押してしまわないように）
// 離れると決まったので、Page Flow の未確定の下書きもここで捨てる
function closeEditor() {
  useToast.getState().hide();
  useFlowView.getState().set({ drafts: {} });
  st().closeEditor();
}

// 作業を守ってから先へ進むときの、行き先ごとの言葉
export type LeavePurpose = 'home' | 'quit' | 'switch';
const LEAVE_WORDS: Record<LeavePurpose, { stay: string; go: string; sureTitle: string; discard: string; before: string }> = {
  home: { stay: 'まだ移動していません', go: '離れる', sureTitle: '保存していない変更を捨てて離れますか', discard: '変更を捨てて離れる', before: '離れて' },
  quit: { stay: 'まだ終了していません', go: '終了する', sureTitle: '保存していない変更を捨てて終了しますか', discard: '変更を捨てて終了する', before: '終了して' },
  switch: { stay: 'まだ以前のエディターに移っていません', go: '以前のエディターへ移る', sureTitle: '保存していない変更を捨てて以前のエディターへ移りますか', discard: '変更を捨てて移る', before: '移って' },
};

// 案の切り替え・復元・地点の保存の途中なら、その理由（途中でなければ null）
function busyReason(): string | null {
  const hold = st().hold;
  if (hold) return `${hold}終わるまでお待ちください`;
  if (useHistoryView.getState().saving) return '状態を記録しています…終わるまでお待ちください';
  return null;
}

// 編集中の作業を守る：Page Flow の下書きを確かめ、最新の変更まで保存できたことを確かめてから true を返す。
// 保存できなければ、再試行・控えの書き出し・編集に戻る・（はっきり確かめたうえで）保存せずに進む、を選べる。
// History の切り替え・復元・地点の保存の途中は進まない。確かめている途中にもう一度呼ばれたら、重ねずに false を返す。
// 下書きはここでは捨てない（本当に離れると決まってから、閉じるときに捨てる）。
// 保存を待つ・確認を出すあいだに状態が変わることがあるので、そのたびに最新の状態を確かめ直す
export async function protectWork(purpose: LeavePurpose): Promise<boolean> {
  return guardWork(purpose, new Set());
}

// accepted：捨ててよいと答えてもらった下書き（同じ下書きを何度も聞かない）
async function guardWork(purpose: LeavePurpose, accepted: Set<FlowDraft>): Promise<boolean> {
  if (leaving) return false;
  const s = st();
  if (!s.project) return true;
  const w = LEAVE_WORDS[purpose];
  const projectId = s.project.id;
  const session = s.saveSession;
  leaving = true;
  try {
    let saved = false; // 最新の変更まで保存できた（または、保存せずに進むとはっきり決めた）
    let discard = false;
    let resaves = 0; // 保存し終えたのに、また編集が増えていた回数
    let retried = false; // 保存できずに「再試行」を選んだ
    for (let round = 0; ; round++) {
      // 確かめているあいだに、ほかの操作で制作物が閉じた・切り替わった：何もせずにやめる
      if (st().project?.id !== projectId || st().saveSession !== session) {
        toast.warn(`編集中の制作物が変わったため、${w.stay}`);
        return false;
      }
      // 案の切り替え・復元などの途中は、終わるまで進まない
      const busy = busyReason();
      if (busy) {
        toast.info(round ? `${w.stay}。${busy}` : busy);
        return false;
      }
      // Page Flow の href の下書き（まだ HTML に書き込んでいない入力）は保存されないので、先に聞く。待っているあいだに増えたものも聞く
      const drafts = pendingDrafts();
      if (drafts.some((d) => !accepted.has(d))) {
        const ok = await confirmDialog({
          title: '未確定の href の変更があります',
          message: `ページのつながりのコード欄に、まだ HTML に書き込んでいない変更が ${drafts.length} 件あります（${drafts.map((d) => `「${d.base.text}」→ ${d.value}`).slice(0, 3).join('、')}）。\n${w.go}と、この下書きは消えます。残すときは「編集に戻る」を押し、「サイト全体」の「ページのつながり」で「適用」してください。`,
          ok: purpose === 'home' ? '下書きを捨てて離れる' : `下書きを捨てて${w.go}`,
          cancel: '編集に戻る',
          danger: true,
        });
        if (!ok) return false;
        drafts.forEach((d) => accepted.add(d));
        if (!discard) saved = false; // 確認のあいだの編集も保存する
        continue;
      }
      if (saved && (discard || !projectSaves.dirty(session))) {
        if (retried && !discard) toast.ok('保存しました');
        return true;
      }
      if (saved && ++resaves > 20) {
        toast.warn(`編集が続いているため、${w.stay}。少し待ってから、もう一度お試しください`);
        return false;
      }
      // 最新の変更まで保存する（保存中なら、それが終わるのを待つ）。終わったら、状態をもう一度確かめる
      if (await projectSaves.flush(session)) {
        saved = true;
        continue;
      }
      saved = false;
      const choice = await askAfterFailure(w);
      if (choice === 'back') return false;
      if (choice === 'retry') {
        retried = true;
        continue; // もう一度保存する（状態も確かめ直す）
      }
      // 保存せずに進むと、はっきり決めた
      saved = true;
      discard = true;
    }
  } finally {
    leaving = false;
  }
}

// 保存できなかったときに、どうするかを聞く。「控え」は書き出してからもう一度聞く
async function askAfterFailure(w: (typeof LEAVE_WORDS)[LeavePurpose]): Promise<'retry' | 'back' | 'discard'> {
  for (;;) {
    const err = st().saveError;
    const choice = await choiceDialog({
      title: `保存できなかったため、${w.stay}`,
      message: `${err?.message ?? '保存できませんでした'}\n\n編集した内容はこの画面に残っています。${err?.detail ? `\n（詳しい理由：${err.detail}）` : ''}`,
      ok: '再試行',
      alt: 'バックアップ（ZIP）を保存する',
      cancel: '編集に戻る',
      extra: `保存せずに${w.go}…`,
    });
    if (choice === 'ok') return 'retry';
    if (choice === 'alt') {
      await backupWithNotice();
      continue;
    }
    if (choice === 'extra') {
      // 取り返しがつかないので、もう一度はっきり確かめる
      const sure = await confirmDialog({
        title: w.sureTitle,
        message: `保存できていない変更は失われ、元に戻せません。\n残しておきたいときは「やめる」を押し、バックアップ（続きを編集するためのZIP）を保存してから${w.before}ください。`,
        ok: w.discard,
        cancel: 'やめる',
        danger: true,
      });
      if (sure) return 'discard';
      continue;
    }
    return 'back'; // 編集に戻る
  }
}

// 編集画面を離れる（ホームへ）。離れたら true
export async function leaveEditor(): Promise<boolean> {
  if (!st().project) return true;
  if (!(await protectWork('home'))) return false;
  closeEditor();
  return true;
}

// 以前のエディターへ移る（デスクトップ版で旧 .vpe を開いたとき）。移ってよければ true。
// 作業を守れたら open（ファイルを開く）を呼び、開けたときだけ編集画面を閉じる。
// 開けなかった・以前のエディター側でやめたときは、編集画面も下書きもそのまま残す
export async function leaveForOldEditor(open?: () => Promise<boolean>): Promise<boolean> {
  if (!st().project) return open ? open() : true;
  const accepted = new Set<FlowDraft>();
  if (!(await guardWork('switch', accepted))) return false;
  if (open && !(await open())) return false;
  // ファイルを開いているあいだに、編集や下書きが増えていたら、もう一度守る
  if (st().project && (projectSaves.dirty(st().saveSession) || pendingDrafts().some((d) => !accepted.has(d)) || busyReason())) {
    if (!(await guardWork('switch', accepted))) return false;
  }
  closeEditor();
  return true;
}

// デスクトップ版のウィンドウのタイトル：制作物の名前と、保存できていない変更があるか
export function studioWindowTitle(): string {
  const s = st();
  if (!s.project) return 'PageEdit';
  const unsaved = s.saveState !== 'saved' || !!s.saveError;
  return `${unsaved ? '● ' : ''}${s.project.name} — PageEdit`;
}

// ほかの画面で保存・削除されたため自動保存を止めたとき（conflict）：保存されている最新を開き直す。
// この画面の保存していない変更は消えるので、控えの書き出しを先に勧め、捨てることをはっきり確かめてから行う。
// 最新は、利用者が最後に確かめたあとで読み直す（確認のあいだの保存・削除を取りこぼさない）。読めるまでは、今の編集も下書きも捨てない
let reopening = false;
export async function reopenLatest(): Promise<boolean> {
  const s = st();
  const p = s.project;
  if (!p || leaving || reopening) return false;
  reopening = true;
  try {
    const session = s.saveSession;
    const projectId = p.id;
    // 操作のあいだに制作物・編集の回が変わったら（ほかの操作で閉じた・開き直した）、何もしない
    const same = () => st().saveSession === session && st().project?.id === projectId;
    // 中身と、それがどの案の作業かを一緒に読む（false：削除された／null：読めない）
    const read = () => loadProjectBound(projectId).then((x) => x ?? false, () => null);
    let seen = await read();
    for (;;) {
      if (seen === null) {
        toast.warn('保存されている内容を読めませんでした。この画面の編集はそのまま残っています。少し待ってから、もう一度お試しください');
        return false;
      }
      if (!same()) return false;
      const exists = seen !== false;
      const dirty = projectSaves.dirty(session) || pendingDrafts().length > 0;
      const choice = await choiceDialog({
        title: exists ? 'ほかの画面で保存された最新の内容を開き直しますか' : 'この制作物は、ほかの画面で削除されています',
        message:
          (exists
            ? 'ほかのタブ（または画面）で、この制作物が保存されました。開き直すと、その最新の内容で編集を続けられます。'
            : 'ほかのタブ（または画面）で、この制作物は削除されました。この画面の内容は、もう保存できません。') +
          (dirty ? '\n\nこの画面の、保存できていない変更は消えます。残しておきたいときは、先にバックアップ（続きを編集するためのZIP）を保存してください。' : ''),
        ok: 'バックアップ（ZIP）を保存する',
        cancel: '編集に戻る',
        extra: exists ? (dirty ? '変更を捨てて開き直す…' : '開き直す') : dirty ? '変更を捨ててホームへ…' : 'ホームへ戻る',
      });
      if (!same()) return false;
      if (choice === 'ok') {
        await backupWithNotice();
        seen = await read();
        continue;
      }
      if (choice !== 'extra') return false;
      if (dirty) {
        // 取り返しがつかないので、もう一度はっきり確かめる
        const sure = await confirmDialog({
          title: '保存していない変更を捨てますか',
          message: 'この画面の保存できていない変更は失われ、元に戻せません。\n残しておきたいときは「やめる」を押し、バックアップ（続きを編集するためのZIP）を保存してください。',
          ok: '変更を捨てる',
          cancel: 'やめる',
          danger: true,
        });
        if (!same()) return false;
        if (!sure) {
          seen = await read();
          continue;
        }
      }
      // 最後に確かめたあとで、最新を読み直す
      const latest = await read();
      if (!same()) return false;
      if (latest === null) {
        toast.warn('保存されている内容を読めませんでした。この画面の編集はそのまま残っています。少し待ってから、もう一度お試しください');
        return false;
      }
      if (exists !== (latest !== false)) {
        // 確かめているあいだに削除された（または状態が変わった）：古い内容は開かず、改めて聞く
        toast.warn(latest === false ? '確かめているあいだに、ほかの画面でこの制作物が削除されました。この画面の編集はそのまま残っています' : '確かめているあいだに、保存されている内容が変わりました。もう一度確かめてください');
        seen = latest;
        continue;
      }
      // 読めたので、ここで初めて今の編集と下書きを捨てる
      useFlowView.getState().set({ drafts: {} });
      closeEditor();
      if (latest) {
        st().openProject(latest.project, latest.bind);
        // 同じ制作物を開き直したので、History の表示（古い案の記録）も読み直す
        resetHistoryView();
        void useHistoryView.getState().load(projectId);
        toast.ok('最新の内容を開き直しました');
      }
      return true;
    }
  } finally {
    reopening = false;
  }
}

// 保存していない変更があるままタブを閉じる・再読み込みするときは、ブラウザの確認を出す
export function useUnsavedGuard() {
  useEffect(() => {
    const onBefore = (e: BeforeUnloadEvent) => {
      const s = st();
      if (!s.project || (!projectSaves.dirty(s.saveSession) && !pendingDrafts().length)) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBefore);
    return () => window.removeEventListener('beforeunload', onBefore);
  }, []);
}
