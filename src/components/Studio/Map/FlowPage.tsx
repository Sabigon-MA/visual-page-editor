// ページ詳細：実際のページのデザインの上で、リンクを持つ要素を枠で示し、押して選ぶ（ここでは押しても移動しない）。
// 描き方はキャンバスと同じ renderPage（スクリプトは動かさない）。要素は data-pe の道筋で HTML のリンクと対応する
import { useEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { STATUS_LABEL, type LinkItem } from '../../../doc/links';
import { renderPage } from '../../../doc/render';
import { pageList } from '../../../doc/types';
import { useFlowView } from '../../../store/flowView';
import { useStudio } from '../../../store/studio';
import { selectLink } from './flowOps';
import type { FlowModel } from './flowModel';
import s from '../Studio.module.css';
import f from './Flow.module.css';

const fv = () => useFlowView.getState();
const W = 1280;

const COLORS: Record<string, string> = { ok: '#1d9e75', none: '#9a96ab', broken: '#c2410c', check: '#d18a12', tent: '#7c6fe0' };
const TAG_ID = '__pe-flow-tag';

// 名札に書く行き先
function destText(model: FlowModel, l: LinkItem): string {
  const tent = model.tentOf.get(l.id);
  if (tent) return `構想：${model.base.byKey.get(tent.to)?.name ?? '構想'}（仮接続）`;
  if (l.href === null) return '行き先なし';
  if (l.status === 'broken') return `${l.href}（見つかりません）`;
  if (l.to) return `${model.base.byKey.get(l.to)?.name ?? l.to}（${l.to}${l.hash ? `#${l.hash}` : ''}${l.status !== 'ok' ? `・${STATUS_LABEL[l.status]}` : ''}）`;
  return `${l.href}（${STATUS_LABEL[l.status]}）`;
}

const FRAME_CSS = `[data-flow]{outline:2px dashed var(--fc);outline-offset:2px;cursor:pointer!important;border-radius:2px}
[data-flow]:hover{outline-style:solid;background-color:rgba(67,56,202,.06)}
[data-flow-sel]{outline:3px solid #4338ca!important;outline-offset:3px;background-color:rgba(227,155,45,.18)!important}`;

export function FlowPage({ model }: { model: FlowModel }) {
  const project = useStudio((x) => x.project)!;
  const sel = useFlowView((x) => x.sel);
  const detail = useFlowView((x) => x.detail);
  const pages = pageList(project);
  const selItem = sel ? model.byId.get(sel) : null;
  const file = detail && project.files[detail] !== undefined ? detail : selItem?.file ?? pages[0];
  const items = useMemo(() => model.byFile.get(file) ?? [], [model.byFile, file]);
  const html = useMemo(() => (file ? renderPage(model.files, file, { mode: 'edit', inert: true, assetUrl: assetUrlFor(project.assets, editScope(project.id)) }).html : ''), [model.files, file, project.assets, project.id]);
  const frame = useRef<HTMLIFrameElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ scale: 0.6, h: 800 });
  const ref = useRef({ model, items });
  ref.current = { model, items };

  // 枠の幅に合わせて縮める
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize((x) => ({ ...x, scale: Math.min(1, (el.clientWidth - 32) / W) })));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 読み込んだら：リンクの要素に印を付け、押したら選ぶ（移動はさせない）
  const onLoad = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    const st = d.createElement('style');
    st.textContent = FRAME_CSS;
    d.head?.appendChild(st);
    for (const l of ref.current.items) {
      const el = d.querySelector(`[data-pe="${l.path}"]`) as HTMLElement | null;
      if (!el) continue;
      const tent = ref.current.model.tentOf.has(l.id);
      el.setAttribute('data-flow', l.id);
      el.style.setProperty('--fc', COLORS[tent ? 'tent' : l.status]);
      el.title = `${l.text}：${tent ? '構想へ仮接続' : l.note}（${l.file}:${l.line}）`;
    }
    d.addEventListener('click', (e) => {
      e.preventDefault();
      const el = (e.target as Element).closest?.('[data-flow]');
      if (el) void selectLink(ref.current.model, el.getAttribute('data-flow'));
    }, true);
    d.addEventListener('dblclick', (e) => {
      const el = (e.target as Element).closest?.('[data-flow]');
      if (el) fv().set({ picker: el.getAttribute('data-flow') });
    });
    d.addEventListener('submit', (e) => e.preventDefault(), true);
    setSize((x) => ({ ...x, h: Math.max(400, d.documentElement.scrollHeight) }));
    mark();
  };
  // 選んだリンクを強く示し、見える位置へ
  const mark = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    d.querySelectorAll('[data-flow-sel]').forEach((x) => x.removeAttribute('data-flow-sel'));
    d.getElementById(TAG_ID)?.remove();
    const id = fv().sel;
    const el = id ? d.querySelector(`[data-flow="${CSS.escape(id)}"]`) : null;
    const l = id ? ref.current.model.byId.get(id) : null;
    if (!el || !l) return;
    el.setAttribute('data-flow-sel', '');
    const sc = box.current;
    const r = el.getBoundingClientRect();
    // 選んだリンクの下に、文字と行き先の名札を出す（同じ文字のボタンが並んでいても、どれを選んだか分かるように）
    const z = sc ? Math.min(1, (sc.clientWidth - 32) / W) : 1;
    const tag = d.createElement('div');
    tag.id = TAG_ID;
    tag.textContent = `「${l.text}」→ ${destText(ref.current.model, l)}`;
    tag.style.cssText = `position:absolute;left:${Math.max(4, r.left + d.defaultView!.scrollX)}px;top:${r.bottom + d.defaultView!.scrollY + 8}px;z-index:2147483647;pointer-events:none;background:#4338ca;color:#fff;font:600 ${12 / z}px/1.4 system-ui,sans-serif;padding:${3 / z}px ${8 / z}px;border-radius:${6 / z}px;white-space:nowrap;max-width:${W - 16}px;overflow:hidden;text-overflow:ellipsis;box-shadow:0 2px 6px rgba(0,0,0,.25)`;
    d.body?.appendChild(tag);
    if (sc) {
      const top = r.top * z + 16;
      if (top < sc.scrollTop + 20 || top > sc.scrollTop + sc.clientHeight - 60) sc.scrollTo({ top: Math.max(0, top - sc.clientHeight / 3) });
    }
  };
  useEffect(mark, [sel, html]);

  const counts = { ok: 0, none: 0, broken: 0, check: 0 };
  for (const l of items) counts[l.status]++;
  return (
    <div className={f.pageView}>
      <div className={f.pageBar}>
        <b>ページ詳細</b>
        <select value={file} onChange={(e) => fv().patch({ detail: e.target.value })} aria-label="見るページ">
          {pages.map((p) => (
            <option key={p} value={p}>
              {model.base.byKey.get(p)?.name ?? p}（{p}）
            </option>
          ))}
        </select>
        <span style={{ color: 'var(--s-text2)', fontSize: 12 }}>
          リンク {items.length}（✓ {counts.ok}・○ {counts.none}・⚠ {counts.broken}・? {counts.check}）
        </span>
        <span style={{ flex: 1 }} />
        <span style={{ color: 'var(--s-text3)', fontSize: 11.5 }}>枠のある要素を押すと選びます（ここでは移動しません）</span>
        <button type="button" className={s.btn} onClick={() => fv().patch({ mode: 'graph' })} title="全体図に戻る（G）">
          全体図に戻る
        </button>
      </div>
      {model.errorFiles.has(file) && <div className={f.testMsg}>⚠ {file} のコードにエラーがあります。最後に正しく読めた内容を表示しています（このページのリンクは書き換えません）</div>}
      <div ref={box} className={f.pageScroll}>
        <div className={f.pageFrame} style={{ width: W * size.scale, height: size.h * size.scale }}>
          <iframe ref={frame} title={`ページ詳細：${file}`} sandbox="allow-same-origin" srcDoc={html} onLoad={onLoad} style={{ width: W, height: size.h, transform: `scale(${size.scale})` }} />
        </div>
      </div>
    </div>
  );
}
