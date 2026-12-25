import { lazy, Suspense } from 'react';
import App from './App';
import { useEngine } from './components/Studio/engine';
import { TuneWorkspace } from './components/Tune/TuneWorkspace';
import { ConfirmDialog } from './components/Dialog/Dialog';
import { useTune } from './tune/store';

// 新しい PageEdit は、使うときに読み込む
const StudioRoot = lazy(() => import('./components/Studio/StudioRoot'));

export default function Root() {
  const studio = useEngine((s) => s.studio);
  const tuning = useTune((s) => s.active);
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
