// 左のパネル「部品を足す」（UX-03 B案）：HTML の名前の代わりに、絵と名前とひとことの説明で選ぶ
// 「よく使う」は、押してからページの置きたい場所をクリックして置く（ドラッグでも置ける）。ほかの部品は、押すと選んでいるものの後ろに足す
import { useState } from 'react';
import { SNIPPET_GROUPS, SNIPPETS, type Snippet } from '../../../doc/snippets';
import { deviceOf, useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { toast } from '../../common/Toast';
import { ICONS } from '../../Shell/icons';
import { boxIn, frameDoc, innerOf, insertAt, insertImageAt, useFree, type FreeTool } from '../Free/freeOps';
import { insertSnippetAuto } from '../Free/freeSnippets';
import { startSnippetDrag } from '../StudioCanvas';
import { SHAPES, type Shape } from '../../../doc/shapes';
import { useWrite } from '../Change/mdWrite';
import { ShapeIcon } from '../Change/ShapeCard';
import { GUIDE, PART_GROUP, partOf, TERM } from '../words';
import s from '../Studio.module.css';
import a from './Add.module.css';

const T = (x: number, y: number, w: number, o = 1, h = 4) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${h / 2}" fill="currentColor" opacity="${o}"/>`;
const B = (x: number, y: number, w: number, h: number, extra = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="var(--t-bg-fff)" stroke="currentColor" stroke-width="1.5" ${extra}/>`;
const PIC: Record<string, string> = {
  h2: T(14, 14, 44, 1, 9) + T(14, 30, 30, 0.35),
  h3: T(14, 12, 28, 1, 6) + T(14, 24, 44, 0.35) + T(14, 32, 36, 0.35),
  p: T(14, 11, 44, 0.45) + T(14, 19, 44, 0.45) + T(14, 27, 44, 0.45) + T(14, 35, 24, 0.45),
  a: T(18, 18, 36, 1, 5) + '<path d="M18 28h36" stroke="currentColor" stroke-width="1.5"/>',
  button: '<rect x="14" y="14" width="44" height="18" rx="9" fill="currentColor"/><rect x="25" y="21" width="22" height="4" rx="2" fill="#fff"/>',
  md: '<text x="12" y="21" font-size="15" font-weight="700" fill="currentColor" font-family="monospace">#</text>' + T(25, 13, 30, 1, 6) + T(14, 28, 5, 1) + T(25, 28, 32, 0.45) + T(14, 36, 5, 1) + T(25, 36, 24, 0.45),
  ul: [11, 21, 31].map((y) => `<circle cx="18" cy="${y + 2}" r="2.5" fill="currentColor"/>${T(25, y, 32, 0.45)}`).join(''),
  hr: T(14, 10, 44, 0.35) + '<path d="M10 23h52" stroke="currentColor" stroke-width="2"/>' + T(14, 32, 44, 0.35),
  img: B(16, 8, 40, 30) + '<circle cx="28" cy="18" r="3.5" fill="currentColor"/><path d="m18 36 11-10 8 7 7-9 10 12z" fill="currentColor" opacity=".55"/>',
  shape: '<rect x="18" y="9" width="36" height="28" rx="4" fill="currentColor" opacity=".55"/>',
  div: B(14, 8, 44, 30) + T(21, 17, 30, 0.45) + T(21, 26, 20, 0.45),
  row: B(11, 11, 23, 24) + B(38, 11, 23, 24),
  grid: B(8, 13, 16, 20) + B(28, 13, 16, 20) + B(48, 13, 16, 20),
  'free-section': B(8, 6, 56, 34, 'stroke-dasharray="3 3"') + T(14, 13, 22, 1, 6) + '<rect x="43" y="12" width="15" height="13" rx="2" fill="currentColor" opacity=".45"/><rect x="22" y="28" width="16" height="7" rx="3.5" fill="currentColor"/>',
  section: B(8, 6, 56, 34) + T(20, 12, 32, 1, 6) + T(16, 23, 40, 0.45) + T(16, 31, 40, 0.45),
  cards: T(24, 6, 24, 1, 5) + B(8, 16, 16, 23) + B(28, 16, 16, 23) + B(48, 16, 16, 23),
  input: T(12, 9, 16, 0.6) + B(12, 19, 48, 15),
  textarea: T(12, 5, 16, 0.6) + B(12, 13, 48, 27) + T(17, 19, 30, 0.35) + T(17, 27, 20, 0.35),
};
const PartPic = ({ id }: { id: string }) => <svg viewBox="0 0 72 46" aria-hidden dangerouslySetInnerHTML={{ __html: PIC[id] ?? '' }} />;

// 押してから置きたい場所をクリックする部品
const AS_TOOL: Record<string, Exclude<FreeTool, 'select'>> = { h2: 'heading', p: 'text', button: 'button', img: 'image', shape: 'shape', md: 'text' };
const FIRST = ['h2', 'p', 'img', 'button', 'shape', 'free-section'];

// キーボードで押したとき：置く場所をクリックできないので、選んでいる（なければ最初の）自由に置けるセクションの、
// いちばん下にあるものの下に置く。置いたあとは、矢印キーで動かせる
function placeByKey(tl: Exclude<FreeTool, 'select'>) {
  const d = frameDoc();
  const areas = d ? [...d.querySelectorAll<HTMLElement>('.pe-free[data-pe]')] : [];
  const sel = useStudio.getState().selected[0] ?? '';
  const area = areas.find((x) => sel === x.getAttribute('data-pe') || sel.startsWith(`${x.getAttribute('data-pe')}.`)) ?? areas[0];
  if (!area) return;
  const inner = innerOf(area);
  const kids = [...area.querySelectorAll<HTMLElement>('[data-pe]')].map((el) => boxIn(el, inner)).filter((b) => b.w > 0 && b.h > 0);
  const x = kids.length ? Math.min(...kids.map((b) => b.x)) : Math.max(24, (inner.w - Math.min(1080, inner.w - 48)) / 2);
  const y = kids.length ? Math.max(...kids.map((b) => b.y + b.h)) + 24 : 24;
  const path = area.getAttribute('data-pe')!;
  if (tl === 'image') void insertImageAt(path, { x, y, w: 0, h: 0 });
  else insertAt(tl, path, { x, y, w: 0, h: 0 });
}

// 部品を押したとき：自由に置けるセクションがあれば、置く場所を決めてもらう（キーボードのときは、空いた所に置く）。
// 置けないときは理由と、次にすることを知らせる
function tapPart(id: string, sn: Snippet | undefined, byKey = false, shape = 'rect') {
  const tl = AS_TOOL[id];
  const free = useFree.getState();
  if (tl) {
    const again = free.tool === tl && (tl !== 'shape' || free.shape === shape) && (id === 'md') === useWrite.getState().once;
    useWrite.setState({ once: id === 'md' && !again });
    if (again) return free.set({ tool: 'select' });
    free.set({ shape });
    const hasFree = !!frameDoc()?.querySelector('.pe-free[data-pe]');
    const phone = deviceOf(useStudio.getState().viewWidth) === 'sp';
    if (hasFree && !phone && byKey) return placeByKey(tl);
    if (hasFree && !phone) {
      useStudio.getState().select([]); // 置く場所を選ぶ間は、前に選んでいたものの設定を右に残さない
      return free.set({ tool: tl });
    }
    if (!sn) return toast.info(phone ? GUIDE.phoneFree : GUIDE.noFree);
    insertSnippetAuto(sn);
    return toast.info(phone ? `${GUIDE.phoneFree}（今は、選んでいるものの後ろに足しました）` : `${GUIDE.noFreeShort}。好きな場所に置くときは、左の「${TERM.add}」の「${TERM.free}」でセクションを足してください`);
  }
  if (sn) insertSnippetAuto(sn);
}

function Tile({ sn, id, tool }: { sn?: Snippet; id: string; tool?: boolean }) {
  const active = useFree((f) => (f.tool === 'shape' && f.shape !== 'rect' ? null : f.tool));
  const once = useWrite((x) => x.once);
  const w = partOf(id, sn ?? { name: id, hint: '' });
  const tl = tool ? AS_TOOL[id] : undefined;
  const tap = (byKey = false) => (tool ? tapPart(id, sn, byKey) : sn && insertSnippetAuto(sn));
  const how = tl ? '押してから、ページの置きたい場所をクリックします。ドラッグでも置けます。キーボード（Enter）で押すと、空いた所に置きます' : id === 'free-section' || id === 'section' || id === 'cards' ? '押すと、選んでいる所の下に足します。ドラッグでも置けます' : '押すと、選んでいるものの後ろに足します。ドラッグなら好きな場所に置けます';
  return (
    <button
      type="button"
      className={a.tile}
      aria-pressed={tl ? active === tl && (tl !== 'text' || (id === 'md') === once) : undefined}
      title={`${w.name}：${w.desc}。${how}`}
      aria-label={`${w.name}（${w.desc}）`}
      onPointerDown={(e) => e.button === 0 && sn && startSnippetDrag(sn, e.nativeEvent, () => tap())}
      onClick={(e) => (!sn || e.detail === 0) && tap(e.detail === 0)}
    >
      <PartPic id={id} />
      <b>{w.name}</b>
      <small>{w.desc}</small>
    </button>
  );
}

// 図形：押してから、ページの置きたい場所をクリックする（UX-06）
function ShapeTiles({ list }: { list: Shape[] }) {
  const on = useFree((f) => (f.tool === 'shape' ? f.shape : null));
  return (
    <div className={a.shapes}>
      {list.map((x) => (
        <button key={x.id} type="button" className={a.shape} aria-pressed={on === x.id} title={`${x.name}：押してから、ページの置きたい場所をクリックします`} onClick={(e) => tapPart('shape', undefined, e.detail === 0, x.id)}>
          <i aria-hidden>
            <ShapeIcon shape={x} />
          </i>
          <small>{x.name}</small>
        </button>
      ))}
    </div>
  );
}

export function AddPanel() {
  const [q, setQ] = useState('');
  const hit = (x: Snippet) => {
    const w = partOf(x.id, x);
    return !q || `${w.name}${w.desc}${x.name}`.toLowerCase().includes(q.toLowerCase());
  };
  const list = SNIPPETS.filter(hit);
  const word = q.trim().toLowerCase();
  const shapes = SHAPES.filter((x) => !word || `${x.name}図形`.includes(word));
  const md = !word || 'マークダウン markdown 記号でまとめて書く'.includes(word);
  return (
    <>
      <label className={s.search}>
        <Icon path={ICONS.search} size={14} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="部品を探す（例：ボタン）" aria-label="部品を探す" />
      </label>
      <div className={s.panelBody}>
        {!q && (
          <div>
            <div className={a.groupHead}>
              <b>よく使う</b>
              <small>押す → 置く場所をクリック</small>
            </div>
            <div className={a.tiles}>
              {FIRST.map((id) => (
                <Tile key={id} id={id} sn={SNIPPETS.find((x) => x.id === id)} tool />
              ))}
            </div>
          </div>
        )}
        {!!shapes.length && (
          <div>
            <div className={a.groupHead}>
              <b>図形</b>
              <small>押す → 置く場所をクリック</small>
            </div>
            <ShapeTiles list={shapes} />
          </div>
        )}
        {md && q && (
          <div className={a.tiles} style={{ marginTop: 10 }}>
            <Tile id="md" tool />
          </div>
        )}
        {SNIPPET_GROUPS.map((g) => {
          const items = list.filter((x) => x.group === g.id && !(!q && FIRST.includes(x.id)));
          if (!items.length) return null;
          return (
            <div key={g.id}>
              <div className={a.groupHead}>
                <b>{partGroupName(g.id, g.name)}</b>
                <small>{partGroupDesc(g.id)}</small>
              </div>
              <div className={a.tiles}>
                {g.id === 'text' && !q && <Tile id="md" tool />}
                {items.map((x) => (
                  <Tile key={x.id} id={x.id} sn={x} tool={!!AS_TOOL[x.id]} />
                ))}
              </div>
            </div>
          );
        })}
        {!list.length && !shapes.length && !md && <p className={a.lead}>「{q}」に合う部品はありません。ほかの言葉で探してください。</p>}
        <p className={a.lead}>画像ファイルは、ページへ直接ドラッグする・コピーして貼り付ける（Ctrl + V）ことでも足せます。画像の上に落とすと差し替え、Shift を押しながら落とすと背景になります。</p>
      </div>
    </>
  );
}

const partGroupName = (id: string, fallback: string) => PART_GROUP[id]?.name ?? fallback;
const partGroupDesc = (id: string) => PART_GROUP[id]?.desc ?? '';
