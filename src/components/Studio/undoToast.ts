// 通知の「元に戻す」。通知を出した操作を覚えておき、その操作がまだ履歴のいちばん新しいものであるときだけ戻す。
// そのあとに別の編集（Editor・Map・Page Flow のどれでも）をしたら、ボタンを消す。
// ズーム・選択・画面の切り替えのように履歴に入らない操作では消さない。別の制作物に移ったら使えない
import { useStudio } from '../../store/studio';
import { toast, useToast, type ToastAction } from '../common/Toast';

const st = () => useStudio.getState();

// 操作のすぐあとに呼ぶ（その操作を履歴のいちばん新しいものとして覚える）
export function undoAction(): ToastAction {
  const { saveSession, editRev } = st();
  const alive = () => {
    const s = st();
    return !!s.project && s.saveSession === saveSession && s.editRev === editRev && s.past.length > 0;
  };
  return {
    label: '元に戻す',
    alive,
    run: () => {
      const s = st();
      if (!s.project || s.saveSession !== saveSession) return toast.warn('別の制作物や案に移ったため、元に戻せません');
      if (!alive()) return toast.warn('このあとに別の編集をしたため、この知らせからは戻せません（上の「元に戻す」で順に戻せます）');
      s.undo();
    },
  };
}

// 編集や制作物が変わったら、使えなくなったボタンを消す
useStudio.subscribe((s, prev) => {
  if (s.editRev !== prev.editRev || s.saveSession !== prev.saveSession || s.project !== prev.project) useToast.getState().checkAction();
});

// 元に戻す／やり直すのボタンの説明：次に戻す（やり直す）操作の名前と、どの画面の操作か
export function useHistoryTip(dir: 'undo' | 'redo'): string {
  const e = useStudio((s) => (dir === 'undo' ? s.past[s.past.length - 1] : s.future[0]));
  const head = dir === 'undo' ? '元に戻す（Ctrl + Z）' : 'やり直す（Ctrl + Y）';
  if (!e) return `${head}：${dir === 'undo' ? '戻せる操作はありません' : 'やり直せる操作はありません'}`;
  const where = e.ws === 'map' ? '「サイト全体」の操作' : '「ページを作る」の操作';
  return `${head}：${e.label ?? '編集'}（${where}）。「ページを作る」と「サイト全体」で共通の履歴です`;
}
