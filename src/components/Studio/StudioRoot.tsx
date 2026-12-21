// 新しい編集基盤の入口：ホームか編集画面
import { useStudio } from '../../store/studio';
import { ConfirmDialog } from '../Dialog/Dialog';
import { Toast } from '../common/Toast';
import { Editor } from './Editor';
import { Home } from './Home';

export default function StudioRoot() {
  const screen = useStudio((s) => s.screen);
  return (
    <>
      {screen === 'home' ? <Home /> : <Editor />}
      <ConfirmDialog />
      <Toast />
    </>
  );
}
