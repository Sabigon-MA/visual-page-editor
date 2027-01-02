import { lazy, Suspense, useLayoutEffect } from 'react';
import App from './App';
import { useEngine } from './components/Studio/engine';
import { TuneWorkspace } from './components/Tune/TuneWorkspace';
import { ConfirmDialog } from './components/Dialog/Dialog';
import { clearTheme } from './store/theme';
import { useTune } from './tune/store';

// 新しい PageEdit は、使うときに読み込む
const StudioRoot = lazy(() => import('./components/Studio/StudioRoot'));

export default function Root() {
  const studio = useEngine((s) => s.studio);
  const tuning = useTune((s) => s.active);
  // ダークモードは新しい PageEdit の画面だけ。ほかの画面で起動したときは、index.html で付けた印を外す
  const other = !studio || !!tuning;
  useLayoutEffect(() => {
    if (other) clearTheme();
  }, [other]);
  if (!studio) return <App />;
  // 新しい PageEdit のホームから開いた「見た目の調整」。閉じると新しい PageEdit のホームに戻る
  if (tuning) {
    return (
      <>
        <TuneWorkspace />
        <ConfirmDialog />
      </>
    );
  }
  return (
    <Suspense fallback={null}>
      <StudioRoot />
    </Suspense>
  );
}
