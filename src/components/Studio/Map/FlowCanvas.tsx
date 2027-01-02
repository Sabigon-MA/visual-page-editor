// Page Flow の全体図：ページのカードに、そのページのリンク（a 要素）を 1 行ずつ並べ、行の丸から行き先のカードへ矢印を引く。
// 丸を行き先のカードへドラッグ、または丸 → カードの 2 回のクリックでつなぐ（HTML の href だけを書き換える）。Esc でやめる
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import type { LinkItem } from '../../../doc/links';
import { useFlowView } from '../../../store/flowView';
import { useStudio } from '../../../store/studio';
import { ICONS } from '../../Shell/icons';
import { Icon } from '../../common/Fields';
import { PageThumb } from './PagesCanvas';
import { FW, HEAD, MAX_ROWS, flowBounds, flowLayout, rowY, rowsShown } from './flowLayout';
import { startView } from './viewFit';
import { connect, dirtyDraft, revealPage, selectLink, selectPage } from './flowOps';
import type { FlowModel } from './flowModel';
import { useToastAbove } from './toastLift';
import { scrollStep } from './autoScroll';
import { destLabel } from './FlowList';
import s from '../Studio.module.css';
import m from './Map.module.css';
import f from './Flow.module.css';

const Z_MIN = 0.15;
const Z_MAX = 2;
const clampZ = (z: number) => Math.min(Z_MAX, Math.max(Z_MIN, z));
// 文字が読める最小の倍率（最初の表示に使う）と、これより小さいとカードを「名前と状態の数」だけにする倍率。
// どちらもカードの位置と大きさは変えない
const READABLE = 0.75;
const FAR = 0.55;
const fv = () => useFlowView.getState();

export const MARK: Record<LinkItem['status'], string> = { ok: '✓', none: '○', broken: '⚠', check: '?' };

export function StatusMark({ l, tent }: { l: LinkItem; tent?: boolean }) {
  if (tent) return <span className={`${f.st} ${f.st_none}`} title="構想へ仮接続（「サイト全体」の中だけ）" style={{ color: 'var(--t-ink-5b4fd1)' }}>◌</span>;
  return <span className={`${f.st} ${f[`st_${l.status}`]}`} title={l.note} aria-label={l.note}>{MARK[l.status]}</span>;
}

interface Drag {
  linkId: string;
  x: number; // ワールド座標
  y: number;
  sx: number;
  sy: number;
  moved: boolean;
  over: string | null;
}

export function FlowCanvas({ model }: { model: FlowModel }) {
  const vp = useRef<HTMLDivElement>(null);
  const view = useFlowView((s) => s.view);
  const sel = useFlowView((s) => s.sel);
  const page = useFlowView((s) => s.page);
  const connecting = useFlowView((s) => s.connecting);
  const fitSeq = useFlowView((s) => s.fitSeq);
  const reveal = useFlowView((s) => s.reveal);
  const drafts = useFlowView((s) => s.drafts);
  const session = useStudio((s) => s.saveSession);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [panning, setPanning] = useState(false);
  // 縮小した全体図で、カードを押して開くそのページのリンクの小さな一覧（PF-30）
  const [peek, setPeek] = useState<string | null>(null);
  const ptr = useRef({ x: 0, y: 0 });
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const v = view ?? { x: 40, y: 40, z: 0.8 };
  const base = model.base;

  const far = v.z < FAR;
  const layout = useMemo(() => flowLayout(base.map, base.nodes, (k) => model.byFile.get(k)?.length ?? 0), [base.map, base.nodes, model.byFile]);
  const selItem = sel ? model.byId.get(sel) ?? null : null;
  const srcId = drag?.linkId ?? connecting?.linkId ?? null;
  const srcItem = srcId ? model.byId.get(srcId) ?? null : null;

  // 全体が見えるように合わせる（「全体」・F）
  const fitNow = (start = false) => {
    const el = vp.current;
    const b = flowBounds(layout.pos);
    if (!el || !b) return;
    const W = el.clientWidth;
    const H = el.clientHeight;
    const z = clampZ(Math.min(1, (W - 40) / b.w, (H - 70) / b.h));
    const fit = { x: Math.max(16, (W - b.w * z) / 2) - b.x * z, y: 20 - b.y * z, z };
    // 最初に開いたときは、全体が小さくなりすぎるなら、文字が読める倍率でトップページの周りを見せる
    const top = layout.pos['index.html'] ?? layout.pos[base.nodes[0]?.key ?? ''] ?? null;
    fv().patch({ view: start ? startView(b, top, W, READABLE, fit) : fit });
  };
  useLayoutEffect(() => {
    if (!fv().view) fitNow(true);
  }, [view === null]);
  const fitDone = useRef(fitSeq);
  useEffect(() => {
    if (fitSeq === fitDone.current) return;
    fitDone.current = fitSeq;
    fitNow();
  }, [fitSeq]);
  // 選んだページ（カード）が見える位置へ
  useEffect(() => {
    const el = vp.current;
    const p = reveal ? layout.pos[reveal.key] : null;
    if (!el || !p) return;
    // 見えていれば動かさない。はみ出しているときだけ、見える所まで最小限ずらす（真ん中へ飛ばすと、どこを見ていたか分からなくなる）
    const cur = fv().view ?? v;
    const W = el.clientWidth;
    const H = el.clientHeight;
    const w = p.w * cur.z;
    const h = Math.min(p.h, 300) * cur.z;
    const sx = p.x * cur.z + cur.x;
    const sy = p.y * cur.z + cur.y;
    const fix = (s: number, size: number, lo: number, hi: number) => (size > hi - lo || s < lo ? lo - s : s + size > hi ? hi - (s + size) : 0);
    const dx = fix(sx, w, 24, W - 24);
    const dy = fix(sy, h, 24, H - 70);
    if (dx || dy) fv().patch({ view: { ...cur, x: cur.x + dx, y: cur.y + dy } });
  }, [reveal?.seq]);

  useEffect(() => {
    const el = vp.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement).closest?.('[data-peek]')) return; // リンクの小さな一覧の中はその一覧をスクロール
      e.preventDefault();
      const cur = fv().view ?? v;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        const z = clampZ(cur.z * Math.exp(-e.deltaY * 0.0015));
        fv().patch({ view: { z, x: cx - ((cx - cur.x) * z) / cur.z, y: cy - ((cy - cur.y) * z) / cur.z } });
      } else fv().patch({ view: { ...cur, x: cur.x - e.deltaX, y: cur.y - e.deltaY } });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // Esc：ドラッグ・2 回のクリックのつなぎ方をやめる（何も変えない）
  useEffect(() => {
    if (!drag && !connecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setDrag(null);
      fv().set({ connecting: null });
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [!!drag, !!connecting]);

  // 拡大したら小さな一覧は閉じる（カードの行から直接つなげるため）
  useEffect(() => {
    if (!far) setPeek(null);
  }, [far]);
  // 小さな一覧を Esc で閉じる（つないでいる途中の Esc は、つなぐのをやめるほうを先に）
  useEffect(() => {
    if (!peek || drag || connecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      e.stopPropagation();
      setPeek(null);
      vp.current?.focus();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [peek, !!drag, !!connecting]);

  // ドラッグ中、ポインターが画面の端に近いあいだは表示を動かし続ける（端に近いほど速く、離れたらすぐ止まる。
  // ドラッグを終える・Esc でドラッグがなくなると止まる）
  const dragging = !!drag?.moved;
  useEffect(() => {
    if (!dragging) return;
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const el = vp.current;
      if (el) {
        const r = el.getBoundingClientRect();
        const { dx, dy } = scrollStep(ptr.current.x, ptr.current.y, r, now - last);
        if (dx || dy) {
          const cur = fv().view ?? v;
          const nv = { ...cur, x: cur.x + dx, y: cur.y + dy };
          fv().patch({ view: nv });
          const over = cardAt(ptr.current.x, ptr.current.y);
          setDrag((d) => d && { ...d, x: (ptr.current.x - r.left - nv.x) / nv.z, y: (ptr.current.y - r.top - nv.y) / nv.z, over: over && canTarget(over) ? over : null });
        }
      }
      last = now;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [dragging]);

  const toWorld = (cx: number, cy: number) => {
    const r = vp.current!.getBoundingClientRect();
    return { x: (cx - r.left - v.x) / v.z, y: (cy - r.top - v.y) / v.z };
  };
  const cardAt = (cx: number, cy: number) => (document.elementFromPoint(cx, cy) as HTMLElement | null)?.closest?.('[data-fkey]')?.getAttribute('data-fkey') ?? null;
  // 行き先にできるカード（リンク元のページ自身は選ばない。ページの中の場所へは「ページを探す」から）
  const canTarget = (key: string) => !!srcItem && key !== srcItem.file && (base.byKey.get(key)?.kind === 'concept' || model.base.project.files[key] !== undefined);

  // --- 背景：ドラッグで画面を動かす ---
  const onBgDown = (e: RPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    vp.current?.focus();
    pan.current = { sx: e.clientX, sy: e.clientY, ox: v.x, oy: v.y, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };
  const onBgMove = (e: RPointerEvent<HTMLDivElement>) => {
    const p = pan.current;
    if (!p) return;
    const dx = e.clientX - p.sx;
    const dy = e.clientY - p.sy;
    if (!p.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    if (!p.moved) setPanning(true);
    p.moved = true;
    fv().patch({ view: { ...v, x: p.ox + dx, y: p.oy + dy } });
  };
  const onBgUp = () => {
    const p = pan.current;
    pan.current = null;
    setPanning(false);
    if (p && !p.moved) {
      setPeek(null);
      if (fv().connecting) fv().set({ connecting: null });
      else void selectLink(model, null).then((ok) => ok && selectPage(null));
    }
  };

  // --- 丸：ドラッグで行き先へ。動かさずに離したら「2 回のクリック」のつなぎ方を始める ---
  const onDotDown = (e: RPointerEvent<HTMLButtonElement>, l: LinkItem) => {
    e.stopPropagation();
    if (e.button !== 0 || !l.editable) return;
    // 選んである文字があると、ブラウザーがその文字のドラッグを始めてポインターの操作を取り消す。それを止める
    e.preventDefault();
    const w = toWorld(e.clientX, e.clientY);
    setDrag({ linkId: l.id, ...w, sx: e.clientX, sy: e.clientY, moved: false, over: null });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDotMove = (e: RPointerEvent<HTMLButtonElement>) => {
    if (!drag) return;
    const moved = drag.moved || Math.abs(e.clientX - drag.sx) + Math.abs(e.clientY - drag.sy) > 4;
    if (!moved) return;
    ptr.current = { x: e.clientX, y: e.clientY }; // 端の近くでの自動スクロールは上の tick で
    const over = cardAt(e.clientX, e.clientY);
    setDrag({ ...drag, ...toWorld(e.clientX, e.clientY), moved: true, over: over && canTarget(over) ? over : null });
  };
  const onDotUp = async (e: RPointerEvent<HTMLButtonElement>, l: LinkItem) => {
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (!d.moved) {
      if (!(await selectLink(model, l.id))) return;
      fv().set({ connecting: { linkId: l.id, via: 'click' } });
      return;
    }
    const key = cardAt(e.clientX, e.clientY);
    if (key && canTarget(key)) await pick(l, key);
  };
  const pick = async (l: LinkItem, key: string) => {
    const concept = base.byKey.get(key)?.kind === 'concept';
    if (!(await selectLink(model, l.id))) return;
    await connect(model, l, concept ? { kind: 'concept', key } : { kind: 'page', file: key });
    revealPage(l.file);
  };
  const onCardClick = async (key: string) => {
    const c = fv().connecting;
    if (c) {
      const l = model.byId.get(c.linkId);
      if (l && canTarget(key)) await pick(l, key);
      return;
    }
    if (await selectLink(model, null)) {
      selectPage(key);
      if (far) setPeek(key);
    }
  };

  // --- 線 ---
  const anchorPt = (l: LinkItem) => {
    const p = layout.pos[l.file];
    if (!p) return null;
    if (far) return { x: p.x + FW, y: p.y + HEAD / 2 }; // 縮小時は行を出さないので、カードの右上から
    const i = (model.byFile.get(l.file) ?? []).indexOf(l);
    return { x: p.x + FW - 13, y: p.y + rowY(i) };
  };
  const pathTo = (a: { x: number; y: number }, key: string) => {
    const b = layout.pos[key];
    if (!b) return null;
    const right = b.x > a.x;
    const x2 = right ? b.x : b.x + b.w;
    const y2 = b.y + HEAD / 2 + 2;
    const c = Math.max(40, Math.abs(x2 - a.x) / 2);
    return `M${a.x},${a.y} C${a.x + c},${a.y} ${x2 + (right ? -c : c)},${y2} ${x2},${y2}`;
  };
  const hotPage = page && !sel ? page : null;
  const lines: React.ReactNode[] = [];
  for (const l of model.items) {
    const a = anchorPt(l);
    if (!a) continue;
    const tent = model.tentOf.get(l.id);
    const to = tent ? tent.to : l.kind === 'page' && l.status === 'ok' && l.to !== l.file ? l.to : null;
    if (!to) continue;
    const d = pathTo(a, to);
    if (!d) continue;
    const hot = l.id === sel || (hotPage !== null && (l.file === hotPage || to === hotPage));
    lines.push(
      <path key={l.id} d={d} fill="none" stroke={tent ? 'var(--t-line-7c6fe0)' : hot ? 'var(--t-line-4338ca)' : 'var(--t-line-c9c5dc)'} strokeWidth={hot ? 2 : 1.2} strokeDasharray={tent ? '6 4' : undefined} markerEnd={`url(#${tent ? 'fArrowTent' : hot ? 'fArrowHot' : 'fArrow'})`} opacity={sel && !hot ? 0.55 : 1} />,
    );
  }
  // ドラッグ中の線
  if (drag?.moved && srcItem) {
    const a = anchorPt(srcItem);
    if (a) lines.push(<path key="drag" d={`M${a.x},${a.y} L${drag.x},${drag.y}`} stroke="var(--t-line-4338ca)" strokeWidth={2} strokeDasharray="4 3" fill="none" markerEnd="url(#fArrowHot)" />);
  }

  const srcTo = srcItem ? model.tentOf.get(srcItem.id)?.to ?? srcItem.to : null;
  return (
    <div ref={vp} className={m.vp} data-panning={panning} tabIndex={0} aria-label="ページのつながりの全体図（ページとリンク）" onPointerDown={onBgDown} onPointerMove={onBgMove} onPointerUp={onBgUp} onPointerCancel={onBgUp} onDragStart={(e) => e.preventDefault()}>
      {srcItem && (connecting || drag?.moved) && <ConnectBanner model={model} l={srcItem} over={drag?.over ?? null} />}
      <div className={m.world} style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})` }}>
        {layout.groups.map((g) => (
          <div key={g.id} className={m.groupBox} style={{ left: g.box.x, top: g.box.y, width: g.box.w, height: g.box.h }}>
            <div className={m.groupHead} style={{ cursor: 'default' }}>
              <Icon path={ICONS.group} size={13} />
              {g.name}
            </div>
          </div>
        ))}
        <svg className={m.lines} width={1} height={1}>
          <defs>
            {[
              ['fArrow', 'var(--t-line-c9c5dc)'],
              ['fArrowHot', 'var(--t-line-4338ca)'],
              ['fArrowTent', 'var(--t-line-7c6fe0)'],
            ].map(([id, c]) => (
              <marker key={id} id={id} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M0,0 L10,5 L0,10 z" fill={c} />
              </marker>
            ))}
          </defs>
          {lines}
        </svg>
        {base.nodes.map((n) => {
          const p = layout.pos[n.key];
          if (!p) return null;
          const concept = n.kind === 'concept';
          const rows = model.byFile.get(n.key) ?? [];
          const cls = [f.card, concept ? f.concept : '', srcItem && canTarget(n.key) ? f.target : '', drag?.over === n.key ? f.hoverTarget : '', srcItem && srcTo === n.key ? f.current : '', srcItem?.file === n.key ? f.source : ''].join(' ');
          return (
            <div
              key={n.key}
              className={cls}
              style={{ left: p.x, top: p.y, width: p.w, height: p.h }}
              data-fkey={n.key}
              aria-selected={page === n.key && !sel}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={() => void onCardClick(n.key)}
              title={concept ? `構想ページ「${n.name}」（HTML はまだありません）。仮接続の行き先にできます` : `${n.name}（${n.key}）`}
            >
              {far ? (
                <FarCard name={concept ? `構想：${n.name}` : n.name} rows={rows} z={v.z} />
              ) : (
              <>
              <div className={f.head}>
                <b>{concept ? `構想：${n.name}` : n.name}</b>
                <small>{concept ? 'HTML・リンクには影響しません' : n.key}</small>
              </div>
              {!concept && (
                <div className={f.thumb}>
                  <PageThumb file={n.key} width={FW - 22} height={64} />
                </div>
              )}
              {rows.length > 0 && (
                <div className={f.rows}>
                  {rows.slice(0, rowsShown(rows.length)).map((l) => {
                    const tent = model.tentOf.has(l.id);
                    const draft = drafts[l.id]?.session === session && !!dirtyDraft(model, l.id);
                    return (
                      <div
                        key={l.id}
                        className={f.row}
                        aria-selected={sel === l.id}
                        data-link={l.id}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (fv().connecting) return void onCardClick(n.key);
                          void selectLink(model, l.id);
                        }}
                        onDoubleClick={(e) => {
                          e.stopPropagation();
                          void selectLink(model, l.id).then((ok) => ok && fv().set({ picker: l.id }));
                        }}
                        title={`${l.text}（${l.section}・${l.file}:${l.line}）\n${l.note}${tent ? '\n構想へ仮接続（「サイト全体」の中だけ）' : ''}`}
                      >
                        <StatusMark l={l} tent={tent} />
                        <span className={f.text}>{l.text}</span>
                        {draft && <span className={`${f.badge} ${f.b_draft}`} title="未確定の href の変更（下書き）">●</span>}
                        <span className={f.where}>{l.section}</span>
                        <button
                          type="button"
                          className={`${f.dot} ${l.href !== null || tent ? f.on : ''} ${tent ? f.tent : ''}`}
                          disabled={!l.editable}
                          aria-label={`「${l.text}」の行き先をつなぐ（ドラッグ、またはクリックしてからカードを選ぶ）`}
                          title={l.editable ? '行き先のカードへドラッグ。クリックしてからカードを選んでもつなげます（Esc でやめる）' : 'JavaScript などで動くため、ページのつながりでは書き換えません'}
                          onPointerDown={(e) => onDotDown(e, l)}
                          onPointerMove={onDotMove}
                          onPointerUp={(e) => void onDotUp(e, l)}
                          onPointerCancel={() => setDrag(null)}
                          onClick={(e) => e.stopPropagation()}
                        />
                      </div>
                    );
                  })}
                  {rows.length > MAX_ROWS && (
                    <div
                      className={f.more}
                      title={`リンク一覧に移り、このページの ${MAX_ROWS + 1} 件目のリンクを選びます（続きのリンクはその下に並びます）`}
                      onClick={(e) => {
                        e.stopPropagation();
                        fv().patch({ filter: 'all' });
                        void selectLink(model, rows[MAX_ROWS].id, { mode: 'list' });
                      }}
                    >
                      ほか {rows.length - MAX_ROWS} 件（リンク一覧で選ぶ）
                    </div>
                  )}
                </div>
              )}
              </>
              )}
            </div>
          );
        })}
      </div>
      {far && peek && !connecting && layout.pos[peek] && (
        <FarPeek
          model={model}
          file={peek}
          box={layout.pos[peek]}
          view={v}
          vpRef={vp}
          sel={sel}
          dragging={dragging}
          onClose={() => setPeek(null)}
          dot={(l) => ({ onPointerDown: (e) => onDotDown(e, l), onPointerMove: onDotMove, onPointerUp: (e) => void onDotUp(e, l), onPointerCancel: () => setDrag(null) })}
        />
      )}
      <FlowZoomBar onFit={() => fitNow()} vpRef={vp} />
      {selItem === null && sel && <div className={m.notice} style={{ position: 'absolute', left: 20, bottom: 70 }}>選んでいたリンクが見つかりません（HTML が変わりました）。</div>}
    </div>
  );
}

type DotHandlers = Pick<React.ButtonHTMLAttributes<HTMLButtonElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel'>;

// 縮小した全体図で、カードの横に開くそのページのリンクの一覧。行を押す（または ● を行き先のカードへドラッグする）と、
// 倍率はそのままで行き先を選べる。カードの横に置き、ほかのカードやツールの上にはなるべく重ねない
function FarPeek({ model, file, box, view, vpRef, sel, dragging, onClose, dot }: { model: FlowModel; file: string; box: { x: number; y: number; w: number; h: number }; view: { x: number; y: number; z: number }; vpRef: React.RefObject<HTMLDivElement | null>; sel: string | null; dragging: boolean; onClose(): void; dot(l: LinkItem): DotHandlers }) {
  const el = vpRef.current;
  const rows = model.byFile.get(file) ?? [];
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus({ preventScroll: true });
  }, [file]);
  if (!el) return null;
  const W = el.clientWidth;
  const H = el.clientHeight;
  const PW = 300;
  const sx = box.x * view.z + view.x;
  const sy = box.y * view.z + view.y;
  const sw = box.w * view.z;
  // 右に入ればカードの右、入らなければ左。下はズームの帯（約 70px）に重ねない
  const left = sx + sw + 10 + PW <= W - 8 ? sx + sw + 10 : Math.max(8, sx - PW - 10);
  const top = Math.min(Math.max(8, sy), Math.max(8, H - 70 - 220));
  const name = model.base.byKey.get(file)?.name ?? file;
  const start = async (l: LinkItem) => {
    if (!l.editable) return;
    if (!(await selectLink(model, l.id))) return;
    fv().set({ connecting: { linkId: l.id, via: 'click' } });
  };
  return (
    <div
      className={f.peek}
      data-peek
      role="group"
      aria-label={`「${name}」のリンク（つなぐリンクを選ぶ）`}
      style={{ left, top, width: PW, maxHeight: H - 70 - top - 8, pointerEvents: dragging ? 'none' : undefined, opacity: dragging ? 0.55 : undefined }}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className={f.peekHead}>
        <b>{name}</b>
        <span>リンク {rows.length}</span>
        <button type="button" className={f.peekClose} onClick={onClose} title="閉じる（Esc）" aria-label="閉じる">
          ×
        </button>
      </div>
      <div className={f.peekRows}>
        {rows.map((l, i) => {
          const tent = model.tentOf.has(l.id);
          return (
            <div key={l.id} className={f.peekRow} aria-selected={sel === l.id}>
              <button
                ref={i === 0 ? first : undefined}
                type="button"
                className={f.peekPick}
                disabled={!l.editable}
                onClick={() => void start(l)}
                title={l.editable ? `「${l.text}」の行き先を選ぶ（押してから、行き先のカードを押す）` : 'JavaScript などで動くため、ページのつながりでは書き換えません'}
                aria-label={`${l.text || '文字なし'}（${l.section}）、今の行き先 ${destLabel(model, l)}。押してから行き先のカードを選ぶ`}
              >
                <StatusMark l={l} tent={tent} />
                <span className={f.text}>{l.text || '（文字なし）'}</span>
                <small>{destLabel(model, l)}</small>
              </button>
              <button
                type="button"
                className={`${f.dot} ${f.peekDot} ${l.href !== null || tent ? f.on : ''} ${tent ? f.tent : ''}`}
                disabled={!l.editable}
                tabIndex={-1}
                aria-hidden
                title={l.editable ? '行き先のカードへドラッグしてつなぐ' : 'JavaScript などで動くため、ページのつながりでは書き換えません'}
                {...dot(l)}
                onClick={(e) => e.stopPropagation()}
              />
            </div>
          );
        })}
        {!rows.length && <div className={f.empty}>このページにはリンクがありません</div>}
      </div>
      <div className={f.peekFoot}>行を押す、または ● を行き先のカードへドラッグ。倍率はそのままで選べます（Esc で閉じる）</div>
    </div>
  );
}

function ConnectBanner({ model, l, over }: { model: FlowModel; l: LinkItem; over: string | null }) {
  const cur = model.tentOf.get(l.id)?.to ?? (l.status === 'ok' ? l.to : null);
  const name = (k: string | null) => (k ? model.base.byKey.get(k)?.name ?? k : '');
  return (
    <div className={f.banner} onPointerDown={(e) => e.stopPropagation()} role="status">
      <b>つなぐ：</b>
      <span className={f.grow}>
        {name(l.file)} › {l.section} › 「{l.text}」<span className={f.mono}>（{l.file}:{l.line}）</span>　今の行き先：{cur ? name(cur) : l.href === null ? 'なし' : l.href}
        {over ? `　→ ${name(over)}` : '　行き先のカードを選んでください'}
      </span>
      <button type="button" className={s.btn} onClick={() => fv().set({ connecting: null, picker: l.id })}>
        ページを探す…
      </button>
      <button type="button" className={s.btn} onClick={() => fv().set({ connecting: null })}>
        やめる（Esc）
      </button>
    </div>
  );
}

function FlowZoomBar({ onFit, vpRef }: { onFit(): void; vpRef: React.RefObject<HTMLDivElement | null> }) {
  const view = useFlowView((s) => s.view);
  const v = view ?? { x: 0, y: 0, z: 1 };
  const zoomBy = (k: number) => {
    const el = vpRef.current;
    const cx = (el?.clientWidth ?? 800) / 2;
    const cy = (el?.clientHeight ?? 600) / 2;
    const z = clampZ(v.z * k);
    fv().patch({ view: { z, x: cx - ((cx - v.x) * z) / v.z, y: cy - ((cy - v.y) * z) / v.z } });
  };
  const bar = useRef<HTMLDivElement>(null);
  useToastAbove(bar);
  return (
    <div ref={bar} className={m.zoomBar} onPointerDown={(e) => e.stopPropagation()}>
      <button type="button" className={m.tab} onClick={() => zoomBy(1 / 1.2)} title="縮小（-）" aria-label="縮小">
        −
      </button>
      <span className={m.zoomVal}>{Math.round(v.z * 100)}%</span>
      <button type="button" className={m.tab} onClick={() => zoomBy(1.2)} title="拡大（+）" aria-label="拡大">
        ＋
      </button>
      <button type="button" className={m.tab} onClick={onFit} title="全体が見えるように合わせる（F）">
        <Icon path={ICONS.fit} size={14} /> 全体
      </button>
      <span className={m.vsep} />
      <span className={m.legend} title="線は HTML の href から読み取ったもの。点線は構想への仮接続（「サイト全体」の中だけ）">
        <span>
          <i style={{ borderTop: '2px solid var(--t-line-4338ca)' }} />リンク
        </span>
        <span>
          <i style={{ borderTop: '2px dashed var(--t-line-7c6fe0)' }} />仮接続
        </span>
        <span>✓ 接続済み　○ 未接続　⚠ リンク切れ　? 要確認</span>
      </span>
    </div>
  );
}

// 縮小したときのカード：名前と、リンクの状態ごとの数だけを、画面の上で読める大きさで出す（カードの位置と大きさは同じ）
function FarCard({ name, rows, z }: { name: string; rows: LinkItem[]; z: number }) {
  const n = (st: LinkItem['status']) => rows.filter((l) => l.status === st).length;
  const marks = (['broken', 'check', 'none'] as const).filter((k) => n(k) > 0);
  return (
    <div className={f.far} style={{ fontSize: 13 / z }}>
      <b>{name}</b>
      <span>
        リンク {rows.length}
        {marks.map((k) => (
          <span key={k} className={f[`st_${k}`]}>
            {' '}
            {MARK[k]} {n(k)}
          </span>
        ))}
      </span>
    </div>
  );
}
