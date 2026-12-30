// Components の中央：部品の一覧（グリッド・リスト）と、使用箇所をページの上で確かめる表示。
// ページの描き方はキャンバスと同じ renderPage（スクリプトは動かさない）。要素は data-pe の道筋で HTML と対応する。何も書き換えない
import { useEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { KIND_LABEL, STATUS_TEXT, TYPE_LABEL, type CompItem, type CompUse } from '../../../doc/components';
import { renderPage } from '../../../doc/render';
import type { DocProject } from '../../../doc/types';
import { useCompView } from '../../../store/compView';
import { useMapView } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { thumbFit } from './viewFit';
import { backToList, currentUse, openUseInEditor, pageName, selectComp, showUse, stepUse, visibleComps, type CompModel } from './compModel';
import s from '../Studio.module.css';
import f from './Flow.module.css';
import c from './Comp.module.css';

const cv = () => useCompView.getState();
const W = 1280;

// ページの表示用 HTML（同じ中身なら作り直さない）
const htmlCache = new WeakMap<object, Map<string, string>>();
function pageHtml(files: Record<string, string>, file: string, project: DocProject): string {
  let m = htmlCache.get(files);
  if (!m) htmlCache.set(files, (m = new Map()));
  let h = m.get(file);
  if (h === undefined) {
    h = renderPage(files, file, { mode: 'edit', inert: true, assetUrl: assetUrlFor(project.assets, editScope(project.id)) }).html;
    m.set(file, h);
  }
  return h;
}

export function KindBadge({ item }: { item: CompItem }) {
  return <span className={`${c.kind} ${c[`k_${item.kind}`]}`}>{item.kind === 'part' ? '◆' : '≡'} {KIND_LABEL[item.kind]}</span>;
}
export function StateBadge({ item }: { item: CompItem }) {
  if (item.status === 'unused') return <span className={`${c.kind} ${c.unused}`} title="どのページの HTML にも使われていません（自動では消しません）">未使用</span>;
  if (item.status === 'unknown') return <span className={`${c.kind} ${c.unknown}`} title="JavaScript から使われるかもしれず、使われ方を確かめられません">? 参照不明</span>;
  if (item.unknown) return <span className={`${c.kind} ${c.unknown}`} title="中身が空で、JavaScript で中身を入れているかもしれない使用箇所があります">? 参照不明 {item.unknown}</span>;
  return null;
}
export const usageText = (item: CompItem) => (item.uses.length ? `${item.pages.length} ページ・${item.uses.length} か所` : '使用箇所なし');

// 縮小表示：使用箇所の要素のまわりだけを、ページの描き方のまま小さく見せる（画面に入ったときに作る）
export function CompThumb({ model, use, height = 104 }: { model: CompModel; use: CompUse | null; height?: number }) {
  const project = useStudio((x) => x.project)!;
  const box = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [on, setOn] = useState(false);
  const [fit, setFit] = useState<{ x: number; y: number; w: number; h: number; ox: number; oy: number; z: number; ph: number; part: 'left' | 'top' | null } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || on) return;
    const io = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setOn(true), { rootMargin: '200px' });
    io.observe(el);
    return () => io.disconnect();
  }, [on]);
  const html = on && use ? pageHtml(model.files, use.file, project) : '';
  const onLoad = () => {
    const d = frame.current?.contentDocument;
    const el = use && d ? (d.querySelector(`[data-pe="${use.path}"]`) as HTMLElement | null) : null;
    const b = box.current;
    if (!d || !el || !b) return;
    const h = Math.max(600, d.documentElement.scrollHeight);
    const r = el.getBoundingClientRect();
    const bw = b.clientWidth;
    const bh = b.clientHeight;
    const rw = Math.max(r.width, 40);
    const rh = Math.max(r.height, 20);
    const zw = (bw - 12) / rw;
    const zh = (bh - 12) / rh;
    const p = thumbFit(zw, zh);
    if (p.part === 'left') {
      // 横に長い部品（ヘッダー・ナビ・フッターなど）：全体を入れると細い線になるため、左端の一部を拡大して見せる
      setFit({ x: 6, y: (bh - rh * p.z) / 2, w: bw - 12, h: rh * p.z, ox: -r.left * p.z, oy: -r.top * p.z, z: p.z, ph: h, part: 'left' });
    } else if (p.part === 'top') {
      // 縦に長い部品：上の一部を拡大して見せる
      setFit({ x: (bw - rw * p.z) / 2, y: 6, w: rw * p.z, h: bh - 12, ox: -r.left * p.z, oy: -r.top * p.z, z: p.z, ph: h, part: 'top' });
    } else {
      // 要素の部分だけを切り抜いて、枠の真ん中に置く
      setFit({ x: (bw - rw * p.z) / 2, y: (bh - rh * p.z) / 2, w: rw * p.z, h: rh * p.z, ox: -r.left * p.z, oy: -r.top * p.z, z: p.z, ph: h, part: null });
    }
  };
  return (
    <div ref={box} className={c.thumb} style={{ height }}>
      {!use ? (
        <div className={c.thumbNote}>ページの HTML に使用箇所がありません</div>
      ) : html ? (
        <div style={fit ? { position: 'absolute', left: fit.x, top: fit.y, width: fit.w, height: fit.h, overflow: 'hidden', background: '#fff', boxShadow: '0 1px 4px rgba(20,16,60,.12)' } : { position: 'absolute', inset: 0, overflow: 'hidden', visibility: 'hidden' }}>
          <iframe
            ref={frame}
            title={`縮小表示：${use.file}`}
            sandbox="allow-same-origin"
            srcDoc={html}
            onLoad={onLoad}
            tabIndex={-1}
            aria-hidden
            style={{ width: W, height: fit?.ph ?? 800, transform: fit ? `translate(${fit.ox}px, ${fit.oy}px) scale(${fit.z})` : 'scale(0.15)' }}
          />
        </div>
      ) : null}
      {use && !fit && <div className={c.thumbNote}>…</div>}
      {fit?.part && (
        <>
          <span className={fit.part === 'left' ? c.fadeRight : c.fadeBottom} style={fit.part === 'left' ? { top: fit.y, height: fit.h, right: 6 } : { left: fit.x, width: fit.w, bottom: 6 }} />
          <span className={c.partTag} title={`${fit.part === 'left' ? '横' : '縦'}に長い部品のため、${fit.part === 'left' ? '左端' : '上'}の一部を拡大しています。全体は「ページで見る」で確かめられます`}>
            {fit.part === 'left' ? '左端の一部' : '上の一部'}
          </span>
        </>
      )}
    </div>
  );
}

function Card({ model, item, selected }: { model: CompModel; item: CompItem; selected: boolean }) {
  return (
    <button
      type="button"
      className={c.card}
      aria-selected={selected}
      data-comp={item.key}
      onClick={() => selectComp(item.key)}
      onDoubleClick={() => item.uses[0] && showUse(item, item.uses[0])}
      title={`${item.name}（${KIND_LABEL[item.kind]}）。ダブルクリックでページの上で見る`}
    >
      <div style={{ position: 'relative' }}>
        <span className={c.stateTag}>
          <StateBadge item={item} />
        </span>
        <CompThumb model={model} use={item.uses[0] ?? null} />
      </div>
      <div className={c.name}>{item.name}</div>
      <div className={c.badges}>
        <KindBadge item={item} />
        {item.kind === 'part' && <span>{TYPE_LABEL[item.type]}</span>}
      </div>
      <div className={c.meta}>{usageText(item)}</div>
    </button>
  );
}

export function useVisible(model: CompModel) {
  const parts = useCompView((x) => x.parts);
  const styles = useCompView((x) => x.styles);
  const type = useCompView((x) => x.type);
  const filter = useCompView((x) => x.filter);
  const page = useCompView((x) => x.page);
  const q = useMapView((x) => x.q);
  return useMemo(() => visibleComps(model, { parts, styles, type, filter, page }, q), [model, parts, styles, type, filter, page, q]);
}

export function CompGrid({ model }: { model: CompModel }) {
  const sel = useCompView((x) => x.sel);
  const code = useCompView((x) => x.code);
  const items = useVisible(model);
  const parts = items.filter((x) => x.kind === 'part');
  const styles = items.filter((x) => x.kind === 'style');
  // 選んだカードが見える位置へ（キーで選んだとき・戻ってきたとき・下のコード欄を開いて一覧が狭くなったとき）
  const scroll = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!sel) return;
    const id = requestAnimationFrame(() => (scroll.current?.querySelector(`[data-comp="${CSS.escape(sel)}"]`) as HTMLElement | null)?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(id);
  }, [sel, code]);
  return (
    <div className={c.wrap}>
      <Head model={model} count={items.length} />
      <div ref={scroll} className={c.scroll}>
        {!items.length && <div className={c.empty}>条件に合う部品・共通スタイルがありません。検索や絞り込みを変えてください</div>}
        {parts.length > 0 && (
          <>
            <div className={c.secLabel}>
              <span className={`${c.kind} ${c.k_part}`}>◆ 部品候補 {parts.length}</span>
              同じタグとクラスの組み合わせが 2 か所以上ある要素（同じ部品とは限りません）
            </div>
            <div className={c.grid}>
              {parts.map((x) => (
                <Card key={x.key} model={model} item={x} selected={sel === x.key} />
              ))}
            </div>
          </>
        )}
        {styles.length > 0 && (
          <>
            <div className={c.secLabel}>
              <span className={`${c.kind} ${c.k_style}`}>≡ 共通スタイル {styles.length}</span>
              CSS で定義しているクラスと、そのクラスを使う要素
            </div>
            <div className={c.grid}>
              {styles.map((x) => (
                <Card key={x.key} model={model} item={x} selected={sel === x.key} />
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Head({ model, count }: { model: CompModel; count: number }) {
  const mode = useCompView((x) => x.mode);
  const total = model.data.items.length;
  return (
    <div className={c.head}>
      <b>{count === total ? `${total} 件` : `${count} 件（全 ${total} 件）`}</b>
      <span style={{ color: 'var(--s-text3)' }}>HTML・CSS から読み取り（見るだけ。この画面では何も書き換えません）</span>
      <span style={{ flex: 1 }} />
      {mode === 'list' ? <span style={{ color: 'var(--s-text3)' }}>行を押して選ぶ・ダブルクリックでページの上で見る</span> : null}
    </div>
  );
}

export function CompList({ model }: { model: CompModel }) {
  const sel = useCompView((x) => x.sel);
  const items = useVisible(model);
  return (
    <div className={c.wrap}>
      <Head model={model} count={items.length} />
      <div className={f.tableWrap}>
        <table className={f.table}>
          <thead>
            <tr>
              <th>名前</th>
              <th>区分</th>
              <th>種類</th>
              <th>使用ページ</th>
              <th>使用か所</th>
              <th>参照不明</th>
              <th>状態</th>
              <th>CSS</th>
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.key} aria-selected={sel === x.key} data-comp={x.key} onClick={() => selectComp(x.key)} onDoubleClick={() => x.uses[0] && showUse(x, x.uses[0])}>
                <td className={f.cellText} style={{ fontWeight: 700 }}>
                  {x.name}
                </td>
                <td>
                  <KindBadge item={x} />
                </td>
                <td>{TYPE_LABEL[x.type]}</td>
                <td>{x.pages.length}</td>
                <td>{x.uses.length}</td>
                <td>{x.unknown || (x.status === 'unknown' ? '?' : 0)}</td>
                <td>{x.status === 'used' ? (x.unknown ? <StateBadge item={x} /> : STATUS_TEXT.used) : <StateBadge item={x} />}</td>
                <td className={f.mono}>{x.css.length ? `${x.css[0].file}:${x.css[0].line}${x.css.length > 1 ? ` ほか ${x.css.length - 1}` : ''}` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!items.length && <div className={c.empty}>条件に合う部品・共通スタイルがありません</div>}
      </div>
    </div>
  );
}

const FRAME_CSS = `[data-comp-use]{outline:2px dashed #4338ca;outline-offset:2px;cursor:pointer!important}
[data-comp-use]:hover{outline-style:solid}
[data-comp-cur]{outline:3px solid #4338ca!important;outline-offset:3px;box-shadow:0 0 0 9999px rgba(29,27,41,.06);background-color:rgba(227,155,45,.16)!important}`;

// 使用箇所をページの上で確かめる：選んだ部品の、このページの使用箇所すべてに枠。見ている 1 つを強く示す
export function CompPage({ model }: { model: CompModel }) {
  const project = useStudio((x) => x.project)!;
  const sel = useCompView((x) => x.sel);
  const useId = useCompView((x) => x.use);
  const item = sel ? model.data.byKey.get(sel) ?? null : null;
  const u = currentUse(item, useId);
  const file = u?.file ?? null;
  const html = useMemo(() => (file ? pageHtml(model.files, file, project) : ''), [model.files, file, project]);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0.6, h: 800 });
  const ref = useRef({ item, u });
  ref.current = { item, u };

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize((x) => ({ ...x, scale: Math.min(1, (el.clientWidth - 32) / W) })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const mark = () => {
    const d = frame.current?.contentDocument;
    const { item: it, u: cur } = ref.current;
    if (!d || !it) return;
    d.querySelectorAll('[data-comp-use]').forEach((x) => x.removeAttribute('data-comp-use'));
    d.querySelectorAll('[data-comp-cur]').forEach((x) => x.removeAttribute('data-comp-cur'));
    for (const x of it.uses) {
      if (x.file !== cur?.file) continue;
      const el = d.querySelector(`[data-pe="${x.path}"]`);
      if (!el) continue;
      el.setAttribute('data-comp-use', x.id);
      if (x.id === cur.id) el.setAttribute('data-comp-cur', '');
    }
    const el = d.querySelector('[data-comp-cur]');
    const sc = box.current;
    if (el && sc) {
      const r = el.getBoundingClientRect();
      const z = Math.min(1, (sc.clientWidth - 32) / W);
      const top = r.top * z + 16;
      if (top < sc.scrollTop + 20 || top + Math.min(r.height * z, 200) > sc.scrollTop + sc.clientHeight - 20) sc.scrollTo({ top: Math.max(0, top - sc.clientHeight / 3) });
    }
  };
  const onLoad = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    const st = d.createElement('style');
    st.textContent = FRAME_CSS;
    d.head?.appendChild(st);
    // ここでは押しても移動しない（確かめる画面）。枠のある要素を押すと、その使用箇所を見る
    d.addEventListener(
      'click',
      (e) => {
        e.preventDefault();
        const el = (e.target as Element).closest?.('[data-comp-use]');
        const it = ref.current.item;
        const hit = el && it ? it.uses.find((x) => x.id === el.getAttribute('data-comp-use')) : null;
        if (hit) cv().patch({ use: hit.id });
      },
      true,
    );
    d.addEventListener('submit', (e) => e.preventDefault(), true);
    setSize((x) => ({ ...x, h: Math.max(400, d.documentElement.scrollHeight) }));
    mark();
  };
  useEffect(mark, [u?.id, html, item]);

  if (!item || !u) {
    return (
      <div className={c.wrap}>
        <div className={f.pageBar}>
          <button type="button" className={s.btn} onClick={backToList}>
            ← 部品の一覧に戻る
          </button>
        </div>
        <div className={c.empty}>{item ? 'この部品は、どのページの HTML にも使われていません' : '部品を選ぶと、使用箇所をページの上で確かめられます'}</div>
      </div>
    );
  }
  const i = item.uses.indexOf(u);
  const onPage = item.uses.filter((x) => x.file === u.file);
  return (
    <div className={f.pageView}>
      <div className={f.pageBar}>
        <button type="button" className={s.btn} onClick={backToList} title="部品の一覧に戻る（Esc）">
          ← 一覧
        </button>
        <span className={c.checkBadge} title="ここは使用箇所を確かめる画面です。リンクを押してもページは移動せず、文字や見た目も変えません。直すときは「「ページを作る」で開く」を使います">
          確かめる画面（押しても移動・編集しません）
        </span>
        <span style={{ flex: 1 }} />
        <span className={c.pager}>
          <button type="button" className={s.iconBtn} onClick={() => stepUse(item, -1)} disabled={item.uses.length < 2} title="前の使用箇所（←）" aria-label="前の使用箇所">
            ‹
          </button>
          <span>
            {i + 1} / {item.uses.length}
          </span>
          <button type="button" className={s.iconBtn} onClick={() => stepUse(item, 1)} disabled={item.uses.length < 2} title="次の使用箇所（→）。ほかのページへも移ります" aria-label="次の使用箇所">
            ›
          </button>
        </span>
        <select
          value={u.file}
          onChange={(e) => {
            const first = item.uses.find((x) => x.file === e.target.value);
            if (first) cv().patch({ use: first.id });
          }}
          aria-label="同じ部品を使う別のページへ"
          title="同じ部品を使う別のページへ"
        >
          {item.pages.map((p) => (
            <option key={p} value={p}>
              {pageName(model, p)}（{item.uses.filter((x) => x.file === p).length} か所）
            </option>
          ))}
        </select>
        <button type="button" className={s.btn} onClick={() => openUseInEditor(u)} title="「ページを作る」でこの要素を選んでコードを開く（E）">
          「ページを作る」で開く
        </button>
        <button type="button" className={s.btn} onClick={() => openUseInEditor(u, true)} title="「ページを作る」でこの要素を選び、Style Trace（スタイルの設定元）で効いている CSS を見る（S）">
          Style Trace
        </button>
      </div>
      {model.base.project.files[u.file] !== model.files[u.file] && <div className={f.testMsg}>⚠ {u.file} のコードにエラーがあります。最後に正しく読めた内容を表示しています</div>}
      <div className={c.crumb} style={{ padding: '6px 12px', borderBottom: '1px solid var(--s-line)' }} title="太い枠が今の使用箇所。ほかの枠を押すと選びます。ここでは押してもページは移動しません">
        <KindBadge item={item} />
        <b>{item.name}</b>
        <span>›</span>
        <b>{pageName(model, u.file)}</b>
        <span className={f.mono}>
          {u.file}:{u.line}
        </span>
        <span>{u.section}</span>
        <span style={{ flex: 1 }} />
        <span>このページに {onPage.length} か所（太い枠が今の使用箇所）</span>
      </div>
      <div ref={box} className={f.pageScroll}>
        <div className={f.pageFrame} style={{ width: W * size.scale, height: size.h * size.scale }}>
          <iframe ref={frame} title={`使用箇所：${u.file}`} sandbox="allow-same-origin" srcDoc={html} onLoad={onLoad} style={{ width: W, height: size.h, transform: `scale(${size.scale})` }} />
        </div>
      </div>
    </div>
  );
}
