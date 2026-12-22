// 新しい編集基盤の入口：ホームか編集画面（Editor／Map）
import { useEffect } from 'react';
import { useMapView } from '../../store/mapView';
import { useStudio } from '../../store/studio';
import { ConfirmDialog } from '../Dialog/Dialog';
import { Toast, toast } from '../common/Toast';
import { Editor } from './Editor';
import { Home } from './Home';
import { MapWorkspace } from './Map/MapWorkspace';

// 元に戻した／やり直した操作を知らせる。別の画面で行った操作を戻したときは、どちらの画面の何かを伝える。
// 自動整列を元に戻したときは、整列の前の表示位置と倍率も戻す
function useHistoryNotice() {
  const note = useStudio((s) => s.historyNote);
  useEffect(() => {
    if (!note) return;
    const ws = useStudio.getState().workspace;
    const verb = note.dir === 'undo' ? '元に戻しました' : 'やり直しました';
    if (note.ws && note.ws !== ws) toast(`${note.ws === 'map' ? 'Map' : 'Editor'} で行った「${note.label ?? '変更'}」を${verb}`);
    else if (ws === 'map') toast(`${verb}：${note.label ?? '変更'}`);
    if (note.dir === 'undo' && note.view) useMapView.getState().patch({ view: note.view });
  }, [note]);
}

export default function StudioRoot() {
  const screen = useStudio((s) => s.screen);
  const workspace = useStudio((s) => s.workspace);
  useHistoryNotice();
  return (
    <>
      {screen === 'home' ? (
        <Home />
      ) : (
        <>
          {/* Editor は Map を開いている間も残しておく（コードの入力途中・カーソル・キャンバスの状態を保つ） */}
          <div style={{ display: workspace === 'map' ? 'none' : 'contents' }}>
            <Editor />
          </div>
          {workspace === 'map' && <MapWorkspace />}
        </>
      )}
      <ConfirmDialog />
      <Toast />
    </>
  );
}
