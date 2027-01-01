// 置くものを選んだあと、次に何をすればよいかを、キャンバスの上の帯に出す（Esc か「やめる」でやめる）
// ページの上には重ねない（置く場所を隠さない・「やめる」を間違えて押さない。UX-03）
import { useFree } from '../Free/freeOps';
import { GUIDE, placeName } from '../words';
import a from './Add.module.css';

export function PlaceHint() {
  const tool = useFree((f) => f.tool);
  const shape = useFree((f) => f.shape);
  if (tool === 'select') return null;
  return (
    <div className={a.placeHint} role="status">
      <b>{placeName(tool, shape)}</b>を{GUIDE.pickHint}
      <button type="button" className={a.placeCancel} onClick={() => useFree.getState().set({ tool: 'select' })}>
        {GUIDE.pickCancel}
      </button>
    </div>
  );
}
