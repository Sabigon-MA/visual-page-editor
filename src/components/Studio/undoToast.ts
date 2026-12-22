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
      if (!s.project || s.saveSession !== saveSession) return toast('別の制作物に移ったため、元に戻せません');
      if (!alive()) return toast('このあとに別の編集をしたため、この知らせからは戻せません（上の「元に戻す」で順に戻せます）');
      s.undo();
    },
  };
}

// 編集や制作物が変わったら、使えなくなったボタンを消す
useStudio.subscribe((s, prev) => {
  if (s.editRev !== prev.editRev || s.saveSession !== prev.saveSession || s.project !== prev.project) useToast.getState().checkAction();
});
