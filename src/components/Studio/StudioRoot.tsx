// 新しい編集基盤の入口：ホームか編集画面（Editor／Map）
import { useEffect, useLayoutEffect } from 'react';
import { useMapView } from '../../store/mapView';
import { mountTheme } from '../../store/theme';
import { useStudio } from '../../store/studio';
import { ConfirmDialog } from '../Dialog/Dialog';
import { Toast, toast } from '../common/Toast';
import { Editor } from './Editor';
import { Home } from './Home';
import { MapWorkspace } from './Map/MapWorkspace';
import { HistoryWorkspace } from './History/HistoryWorkspace';
import { SavePointDialog } from './History/SavePointDialog';
import { BranchDialog } from './History/BranchDialog';
import { ExportDialog } from './History/ExportDialog';
import { MainDialog } from './History/MainDialog';
import { RestoreDialog } from './History/RestoreDialog';
import { CapacityDialog, DeleteDialog } from './History/ManageDialogs';
import h from './History/History.module.css';
import s from './Studio.module.css';
import { resetPointData } from './History/pointData';
import { resetHistoryView, useHistoryView } from '../../store/historyView';
import { clearHashCache } from '../../history/hash';
import { setStudioGuard, setStudioTitle } from './engine';
import { leaveForOldEditor, protectWork, studioWindowTitle } from './saveUi';
import { requestPersist } from './persist';
import { TipLayer } from './Guide/TipLayer';
import { HelpPanel } from './Guide/Help';
import { Lesson } from './Guide/Lesson';
import { useLesson } from './Guide/lessonSteps';
import { Tour } from './Guide/Tour';
import { TERM } from './words';

// 元に戻した／やり直した操作を知らせる。別の画面で行った操作を戻したときは、どちらの画面の何かを伝える。
// 自動整列を元に戻したときは、整列の前の表示位置と倍率も戻す
function useHistoryNotice() {
  const note = useStudio((s) => s.historyNote);
  useEffect(() => {
    if (!note) return;
    const ws = useStudio.getState().workspace;
    const verb = note.dir === 'undo' ? '元に戻しました' : 'やり直しました';
    if (note.ws && note.ws !== ws) toast.ok(`${note.ws === 'map' ? '「サイト全体」' : '「ページを作る」'}で行った「${note.label ?? '変更'}」を${verb}`);
    else if (ws === 'map') toast.ok(`${verb}：${note.label ?? '変更'}`);
    if (note.dir === 'undo' && note.view) useMapView.getState().patch({ view: note.view });
  }, [note]);
}

let persistNoted = false;

export default function StudioRoot() {
  useLayoutEffect(() => mountTheme(), []);
  const screen = useStudio((s) => s.screen);
  const workspace = useStudio((s) => s.workspace);
  const projectId = useStudio((s) => s.project?.id ?? null);
  const dialog = useHistoryView((s) => s.dialog);
  const branchFrom = useHistoryView((s) => s.branchFrom);
  const exportOpen = useHistoryView((s) => s.exportOpen);
  const mainAsk = useHistoryView((s) => s.mainAsk);
  const restoreAsk = useHistoryView((s) => s.restoreAsk);
  const delAsk = useHistoryView((s) => s.delAsk);
  const capOpen = useHistoryView((s) => s.capOpen);
  const hold = useStudio((s) => s.hold);
  useHistoryNotice();
  // デスクトップ版：ウィンドウを閉じる前・以前のエディターへ移る前に、作業を守る処理と、ウィンドウのタイトルを渡す
  useEffect(() => setStudioGuard((purpose, open) => (purpose === 'quit' ? protectWork('quit') : leaveForOldEditor(open))), []);
  useEffect(() => setStudioTitle({ get: studioWindowTitle, subscribe: (fn) => useStudio.subscribe(fn) }), []);
  // 制作物を初めて開いたときに、保存した制作物を消さないようブラウザに頼む（1 回の起動で 1 回）。
  // 断られても編集と保存は続ける。そのときは 1 回だけ、編集用バックアップを勧める
  useEffect(() => {
    if (!projectId) return;
    void requestPersist().then((r) => {
      if (r === 'denied' && !persistNoted && !useLesson.getState().projectId) {
        persistNoted = true;
        toast.warn(`このブラウザは、容量が足りないときに保存した制作物を消すことがあります。大切な制作物は、制作物の名前のメニューの「${TERM.backupZip}を保存」で手元に残してください`);
      }
    });
  }, [projectId]);
  // 制作物を閉じた・別の制作物を開いたら、History の状態と、地点の表示に使ったデータ・URL を捨てる
  useEffect(
    () => () => {
      resetHistoryView();
      resetPointData();
      clearHashCache();
    },
    [projectId],
  );
  return (
    <>
      {screen === 'home' ? (
        <Home />
      ) : (
        <>
          {/* Editor は Map を開いている間も残しておく（コードの入力途中・カーソル・キャンバスの状態を保つ） */}
          <div style={{ display: workspace !== 'editor' ? 'none' : 'contents' }}>
            <Editor />
          </div>
          {workspace === 'map' && <MapWorkspace />}
          {workspace === 'history' && <HistoryWorkspace />}
          {workspace === 'editor' && <Tour />}
          {workspace === 'editor' && <HelpPanel />}
          <Lesson />
          {dialog && projectId && <SavePointDialog />}
          {branchFrom && projectId && <BranchDialog />}
          {exportOpen && projectId && <ExportDialog />}
          {mainAsk && projectId && <MainDialog />}
          {restoreAsk && projectId && <RestoreDialog />}
          {delAsk && projectId && <DeleteDialog />}
          {capOpen && projectId && <CapacityDialog />}
          {/* 案の切り替えなどの途中：終わるまで編集を止めていることを見せる（作業の画面は縮めない）。復元は、復元の画面に進み具合を出す */}
          {hold && !restoreAsk && (
            <div className={`${s.studio} ${h.holdOverlay}`} role="status" aria-live="polite">
              <div className={h.holdBox}>
                <span className={h.spinner} aria-hidden />
                <b>{hold}</b>
                <small>いまの案を保存してから切り替えます。終わるまで編集はできません。</small>
              </div>
            </div>
          )}
        </>
      )}
      {/* 確認の画面のボタンも、ほかの画面と同じ紺色にする（UX-03。以前のエディターの確認はそのまま） */}
      <div className={s.dialogTone}>
        <ConfirmDialog />
      </div>
      <Toast kinds />
      {screen !== 'home' && <TipLayer />}
    </>
  );
}
