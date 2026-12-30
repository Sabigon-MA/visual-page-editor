// 置くものを選んだあと、次に何をすればよいかをページの上に出す（Esc か「やめる」でやめる）
import { useFree } from '../Free/freeOps';
import { GUIDE, PLACE_NAME } from '../words';
import a from './Add.module.css';

export function PlaceHint() {
  const tool = useFree((f) => f.tool);
  if (tool === 'select') return null;
  return (
    <div className={a.placeHint} role="status">
      <b>{PLACE_NAME[tool]}</b>を{GUIDE.pickHint}
      <button type="button" onClick={() => useFree.getState().set({ tool: 'select' })}>
        {GUIDE.pickCancel}
      </button>
    </div>
  );
}
