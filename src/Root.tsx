import { lazy, Suspense } from 'react';
import App from './App';
import { useEngine } from './components/Studio/engine';

// 新しい編集基盤は、使うときに読み込む
const StudioRoot = lazy(() => import('./components/Studio/StudioRoot'));

export default function Root() {
  const studio = useEngine((s) => s.studio);
  if (!studio) return <App />;
  return (
    <Suspense fallback={null}>
      <StudioRoot />
    </Suspense>
  );
}
