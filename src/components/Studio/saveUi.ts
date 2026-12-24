// 保存と、編集画面を離れるときの確認（UF-16・T-15）。
// 保存できたことを確かめてからホームへ移る。保存できないときは編集内容をこの画面に残し、
// 再試行・控えの書き出し・（はっきり確かめたうえで）保存せずに離れる、を選べるようにする。
import { brokenAssets } from '../../doc/assetCheck';
import { useEffect } from 'react';
import { loadProjectBound } from '../../history/historyDB';
import { resetHistoryView, useHistoryView } from '../../store/historyView';
import { projectSaves, useStudio } from '../../store/studio';
import { pendingDrafts, useFlowView } from '../../store/flowView';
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
  if (ok) toast('ブラウザの中に保存しました');
  else toast(`${st().saveError?.message ?? '保存できませんでした'}。入力した内容はこの画面に残っています`);
  return ok;
}

// 控えを書き出す前に、控えでできること・できないことを伝える
export async function backupWithNotice() {
  const p = st().project;
  if (!p) return;
  // データが壊れている素材は、ファイルにできないので控えに入らない。書き出す前に名前と件数を知らせる
  const all = Object.keys(p.assets);
  const bad = Object.keys(brokenAssets(p.assets));
  const assets = bad.length
    ? `素材は ${all.length} 件のうち ${all.length - bad.length} 件が入ります。データが壊れている次の ${bad.length} 件は入りません：\n${bad.slice(0, 8).map((a) => `・${a}`).join('\n')}${bad.length > 8 ? `\n・ほか ${bad.length - 8} 件` : ''}`
    : all.length ? `素材（${all.length} 件）もすべてそのまま入ります。` : '';
  const ok = await confirmDialog({
    title: '控えを zip で書き出します',
    message:
      `今の編集内容のファイル（HTML・CSS・JS）が入ります。保存できていない最新の変更も入ります。${assets}\n` +
      'Map の作業情報（カードの配置・グループ・親子・メモ・構想ページ）とページの並び順は、復旧用の情報として「_pageedit-recovery」フォルダに入ります。\n\n' +
      '控えに入らないもの：元に戻す・やり直すの履歴、パネルの配置やカーソルの位置、素材の改名前の名前の印。\n' +
      'また、今の PageEdit には zip を読み込んで続きを編集する機能がまだありません。控えは「サイトのファイル一式」として残るもので、編集の状態を完全には元に戻せません。',
    ok: '書き出す',
  });
  if (ok) exportBackup();
}

// 編集画面を閉じる。前の制作物の操作のお知らせも消す
// （「選び直す」「元に戻す」などのボタンを、次に開いた制作物で押してしまわないように）
function closeEditor() {
  useToast.getState().hide();
  st().closeEditor();
}

// 編集画面を離れる（ホームへ）。離れたら true
export async function leaveEditor(): Promise<boolean> {
  if (leaving) return false;
  const s = st();
  if (!s.project) return true;
  // 案の切り替えなどの途中は、終わるまで離れない
  if (s.hold) {
    toast(`${s.hold}終わるまでお待ちください`);
    return false;
  }
  // Page Flow の href の下書き（まだ HTML に書き込んでいない入力）は保存されないので、先に聞く
  const drafts = pendingDrafts();
  if (drafts.length) {
    const ok = await confirmDialog({
      title: '未確定の href の変更があります',
      message: `Page Flow のコード欄に、まだ HTML に書き込んでいない変更が ${drafts.length} 件あります（${drafts.map((d) => `「${d.base.text}」→ ${d.value}`).slice(0, 3).join('、')}）。\n離れると、この下書きは消えます。残すときは「編集に戻る」を押し、Map の Page Flow で「適用」してください。`,
      ok: '下書きを捨てて離れる',
      cancel: '編集に戻る',
      danger: true,
    });
    if (!ok) return false;
    useFlowView.getState().set({ drafts: {} });
  }
  leaving = true;
  try {
    // まず最新の変更まで保存する（保存中なら、それが終わるのを待つ）
    if (await projectSaves.flush(s.saveSession)) {
      closeEditor();
      return true;
    }
    for (;;) {
      const err = st().saveError;
      const choice = await choiceDialog({
        title: '保存できなかったため、まだ移動していません',
        message: `${err?.message ?? '保存できませんでした'}\n\n編集した内容はこの画面に残っています。${err?.detail ? `\n（詳しい理由：${err.detail}）` : ''}`,
        ok: '再試行',
        alt: '控えを zip で書き出す',
        cancel: '編集に戻る',
        extra: '保存せずに離れる…',
      });
      if (choice === 'ok') {
        if (await projectSaves.flush(st().saveSession)) {
          toast('保存しました');
          closeEditor();
          return true;
        }
        continue;
      }
      if (choice === 'alt') {
        await backupWithNotice();
        continue;
      }
      if (choice === 'extra') {
        // 取り返しがつかないので、もう一度はっきり確かめる
        const sure = await confirmDialog({
          title: '保存していない変更を捨てて離れますか',
          message: '保存できていない変更は失われ、元に戻せません。\n残しておきたいときは「やめる」を押し、控えを zip で書き出してから離れてください。',
          ok: '変更を捨てて離れる',
          cancel: 'やめる',
          danger: true,
        });
        if (sure) {
          closeEditor();
          return true;
        }
        continue;
      }
      return false; // 編集に戻る
    }
  } finally {
    leaving = false;
  }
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
        toast('保存されている内容を読めませんでした。この画面の編集はそのまま残っています。少し待ってから、もう一度お試しください');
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
          (dirty ? '\n\nこの画面の、保存できていない変更は消えます。残しておきたいときは、先に控えを zip で書き出してください。' : ''),
        ok: '控えを zip で書き出す',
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
          message: 'この画面の保存できていない変更は失われ、元に戻せません。\n残しておきたいときは「やめる」を押し、控えを zip で書き出してください。',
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
        toast('保存されている内容を読めませんでした。この画面の編集はそのまま残っています。少し待ってから、もう一度お試しください');
        return false;
      }
      if (exists !== (latest !== false)) {
        // 確かめているあいだに削除された（または状態が変わった）：古い内容は開かず、改めて聞く
        toast(latest === false ? '確かめているあいだに、ほかの画面でこの制作物が削除されました。この画面の編集はそのまま残っています' : '確かめているあいだに、保存されている内容が変わりました。もう一度確かめてください');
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
        toast('最新の内容を開き直しました');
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
