// 図形の「形を変える」と、線の太さ（UX-06）
import { SHAPES, type Shape } from '../../../doc/shapes';
import { reshape, setLineWidth } from '../Free/freeOps';
import { Seg, type Sel } from './controls';
import c from './Change.module.css';

// 図形の絵。本物と同じ CSS（形）で描くので、絵と置いたものがずれない
export function ShapeIcon({ shape, size = 30 }: { shape: Shape; size?: number }) {
  const k = Math.min(size / shape.w, size / shape.h);
  const thin = shape.line ? 3 : 0;
  return <span aria-hidden style={{ display: 'block', width: Math.max(thin, shape.w * k), height: Math.max(thin, shape.h * k), background: 'currentColor', borderRadius: shape.id === 'rect' ? 3 : shape.radius, clipPath: shape.clip }} />;
}

const WIDTHS = [{ v: '2', label: '細い' }, { v: '4', label: 'ふつう' }, { v: '8', label: '太い' }, { v: '16', label: 'とても太い' }];

export function ShapeCard({ sel, shape }: { sel: Sel; shape: Shape }) {
  const off = sel.arrange.align; // 自由に置くセクションの外では、形を変えられない
  const now = Math.round(parseFloat(sel.look(shape.line === 'y' ? 'width' : 'height')) || 0);
  return (
    <section className={c.shapes} aria-label="形を変える">
      <b>形を変える</b>
      <div className={c.shapeGrid}>
        {SHAPES.map((x) => (
          <button key={x.id} type="button" aria-pressed={x.id === shape.id} aria-disabled={!!off || undefined} title={`${x.name}：色と位置はそのままで、形を変えます`} aria-label={x.name} onClick={() => !off && x.id !== shape.id && reshape(sel.path, x.id)}>
            <ShapeIcon shape={x} size={24} />
          </button>
        ))}
      </div>
      {shape.line && !off && (
        <span className={c.rowWide}>
          <span>線の太さ</span>
          <Seg label="線の太さ" options={WIDTHS} value={String(now)} onPick={(v) => setLineWidth(sel.path, shape.line!, +v)} />
        </span>
      )}
    </section>
  );
}
