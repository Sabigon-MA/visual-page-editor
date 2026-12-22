// Pages のキャンバス：ページのカード（縮小画像）・グループの枠・親子の線・リンクの矢印・メモ。
// カードを動かしても、所属・親子・ファイル名・HTML のリンクは変えない（配置だけを変える）
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { CARD_H, CARD_W, CONCEPT_H, MEMO_H, MEMO_W, cardH, groupBox, type MapData } from '../../../doc/map';
import { renderPage } from '../../../doc/render';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { useStudio } from '../../../store/studio';
import { useMapView, type LinkLines } from '../../../store/mapView';
import { ICONS } from '../../Shell/icons';
import { Icon } from '../../common/Fields';
import { commitMap, groupKey, isGroupKey, isMemoKey, memoKey, type MapModel } from './model';
import { matches, openInEditor } from './ops';
import { useToastAbove } from './toastLift';
import m from './Map.module.css';

const Z_MIN = 0.15;
const Z_MAX = 2;
const clampZ = (z: number) => Math.min(Z_MAX, Math.max(Z_MIN, z));

// ページの縮小画像（ホームと同じ描き方。スクリプトは動かさない）
export function PageThumb({ file, width, height }: { file: string; width: number; height: number }) {
  const files = useStudio((s) => s.project!.files);
  const assets = useStudio((s) => s.project!.assets);
  const id = useStudio((s) => s.project!.id);
  const html = useMemo(() => (files[file] === undefined ? '' : renderPage(files, file, { mode: 'thumb', inert: true, assetUrl: assetUrlFor(assets, editScope(id)) }).html), [files, file, assets, id]);
  const z = width / 1280;
  return <iframe title="" tabIndex={-1} aria-hidden sandbox="allow-same-origin" srcDoc={html} style={{ width: 1280, height: height / z, transform: `scale(${z})` }} />;
}

interface Drag {
  keys: string[];
  sx: number;
  sy: number;
  dx: number;
  dy: number;
  moved: boolean;
}

// 表示の範囲（カードとメモ全体）
export function bounds(map: MapData, keys: string[]) {
  const boxes = [
    ...keys.filter((k) => map.pos[k]).map((k) => ({ x: map.pos[k].x, y: map.pos[k].y, w: CARD_W, h: cardH(k) })),
    ...map.memos.map((x) => ({ x: x.x, y: x.y, w: MEMO_W, h: MEMO_H })),
  ];
  if (!boxes.length) return null;
  const x = Math.min(...boxes.map((b) => b.x)) - 20;
  const y = Math.min(...boxes.map((b) => b.y)) - 50;
  return { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) + 20 - x, h: Math.max(...boxes.map((b) => b.y + b.h)) + 20 - y };
}

export function PagesCanvas({ model }: { model: MapModel }) {
  const vp = useRef<HTMLDivElement>(null);
  const view = useMapView((s) => s.view);
  const sel = useMapView((s) => s.sel);
  const lines = useMapView((s) => s.lines);
  const q = useMapView((s) => s.q);
  const fitSeq = useMapView((s) => s.fitSeq);
  const reveal = useMapView((s) => s.reveal);
  const mv = useMapView.getState;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [panning, setPanning] = useState(false);
  const pan = useRef<{ sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const v = view ?? { x: 40, y: 40, z: 0.8 };
  const keys = model.nodes.map((n) => n.key);

  // 全体が見えるように合わせる
  const fitNow = () => {
    const el = vp.current;
    const b = bounds(model.map, keys);
    if (!el || !b) return;
    const W = el.clientWidth;
    const H = el.clientHeight;
    const z = clampZ(Math.min(1, (W - 60) / b.w, (H - 90) / b.h));
    mv().patch({ view: { x: (W - b.w * z) / 2 - b.x * z, y: Math.max(16, (H - 50 - b.h * z) / 2) - b.y * z, z } });
  };
  // 表示位置がまだないときだけ合わせる（開き直したときは前回の表示位置を使う）。
  // 判定は最新の状態で行う（描いた時点の値だと、読み込んだ表示位置を上書きしてしまうことがある）
  useLayoutEffect(() => {
    if (!mv().view) fitNow();
  }, [view === null]);
  // 「全体」を押したときだけ合わせる（Editor から戻って描き直したときには合わせない）
  const fitDone = useRef(fitSeq);
  useEffect(() => {
    if (fitSeq === fitDone.current) return;
    fitDone.current = fitSeq;
    fitNow();
  }, [fitSeq]);
  // 一覧から選んだカードを見える位置へ
  useEffect(() => {
    const el = vp.current;
    if (!reveal || !el) return;
    const k = reveal.key;
    const p = isMemoKey(k) ? model.map.memos.find((x) => memoKey(x.id) === k) : model.map.pos[k];
    if (!p) return;
    const sx = p.x * v.z + v.x;
    const sy = p.y * v.z + v.y;
    if (sx > 20 && sy > 20 && sx + CARD_W * v.z < el.clientWidth - 20 && sy + CARD_H * v.z < el.clientHeight - 60) return;
    mv().patch({ view: { ...v, x: el.clientWidth / 2 - (p.x + CARD_W / 2) * v.z, y: el.clientHeight / 2 - (p.y + CARD_H / 2) * v.z } });
  }, [reveal?.seq]);

  // ホイール：画面を動かす。Ctrl（Mac は ⌘）を押しながらで拡大・縮小
  useEffect(() => {
    const el = vp.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const cur = mv().view ?? v;
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        const cx = e.clientX - r.left;
        const cy = e.clientY - r.top;
        const z = clampZ(cur.z * Math.exp(-e.deltaY * 0.0015));
        mv().patch({ view: { z, x: cx - ((cx - cur.x) * z) / cur.z, y: cy - ((cy - cur.y) * z) / cur.z } });
      } else mv().patch({ view: { ...cur, x: cur.x - e.deltaX, y: cur.y - e.deltaY } });
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  });

  // 表示用：ドラッグ中のカードを動かした配置
  const dm = useMemo(() => {
    if (!drag || !drag.moved) return model.map;
    const ks = new Set(drag.keys);
    const pos = { ...model.map.pos };
    for (const k of drag.keys) if (pos[k]) pos[k] = { x: pos[k].x + drag.dx, y: pos[k].y + drag.dy };
    const memos = model.map.memos.map((x) => (ks.has(memoKey(x.id)) ? { ...x, x: x.x + drag.dx, y: x.y + drag.dy } : x));
    return { ...model.map, pos, memos };
  }, [model.map, drag]);

  // --- 背景：ドラッグで画面を動かす。動かさずに離したら選択をやめる ---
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
    mv().patch({ view: { ...v, x: p.ox + dx, y: p.oy + dy } });
  };
  const onBgUp = () => {
    const p = pan.current;
    pan.current = null;
    setPanning(false);
    if (p && !p.moved) mv().select([]);
  };

  // --- カード・メモ・グループの見出し：押すと選ぶ。ドラッグで動かす（離したときに 1 回の変更として保存） ---
  const startDrag = (e: RPointerEvent<HTMLElement>, key: string, members?: string[]) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    vp.current?.focus();
    const cur = mv().sel;
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      mv().select(cur.includes(key) ? cur.filter((k) => k !== key) : [...cur, key]);
      return;
    }
    const nextSel = cur.includes(key) ? cur : [key];
    if (nextSel !== cur) mv().select(nextSel);
    const moving = members ?? nextSel.flatMap((k) => (isGroupKey(k) ? model.map.groups.find((g) => groupKey(g.id) === k)?.members ?? [] : [k]));
    setDrag({ keys: [...new Set(moving)], sx: e.clientX, sy: e.clientY, dx: 0, dy: 0, moved: false });
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onDragMove = (e: RPointerEvent<HTMLElement>) => {
    if (!drag) return;
    const dx = (e.clientX - drag.sx) / v.z;
    const dy = (e.clientY - drag.sy) / v.z;
    if (!drag.moved && Math.abs(dx) + Math.abs(dy) < 3 / v.z) return;
    setDrag({ ...drag, dx, dy, moved: true });
  };
  const onDragUp = () => {
    const d = drag;
    setDrag(null);
    if (!d || !d.moved) return;
    const ks = new Set(d.keys);
    const r = (n: number) => Math.round(n);
    commitMap(model, (map) => ({
      ...map,
      pos: Object.fromEntries(Object.entries(map.pos).map(([k, p]) => [k, ks.has(k) ? { x: r(p.x + d.dx), y: r(p.y + d.dy) } : p])),
      memos: map.memos.map((x) => (ks.has(memoKey(x.id)) ? { ...x, x: r(x.x + d.dx), y: r(x.y + d.dy) } : x)),
    }), d.keys.length > 1 ? `${d.keys.length} 枚のカードの移動` : isMemoKey(d.keys[0]) ? 'メモの移動' : 'カードの移動');
  };
  const dragProps = { onPointerMove: onDragMove, onPointerUp: onDragUp, onPointerCancel: () => setDrag(null) };

  // --- 線 ---
  const selPages = new Set(sel.flatMap((k) => (isGroupKey(k) ? model.map.groups.find((g) => groupKey(g.id) === k)?.members ?? [] : [k])));
  const showLink = (from: string, to: string, mode: LinkLines) => mode === 'all' || (mode === 'sel' && (selPages.has(from) || selPages.has(to)));
  const box = (k: string) => {
    const p = dm.pos[k];
    return p ? { x: p.x, y: p.y, w: CARD_W, h: cardH(k) } : null;
  };
  const treeLines = Object.entries(dm.parent).map(([c, p]) => {
    const a = box(p);
    const b = box(c);
    if (!a || !b) return null;
    const x1 = a.x + a.w / 2;
    const y1 = a.y + a.h;
    const x2 = b.x + b.w / 2;
    const y2 = b.y;
    const my = (y1 + y2) / 2;
    return <path key={`t${c}`} d={`M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`} stroke="#a9a4bd" strokeWidth={1.6} fill="none" />;
  });
  const linkLines = model.links
    .filter((l) => !l.broken && showLink(l.from, l.to, lines))
    .map((l) => {
      const a = box(l.from);
      const b = box(l.to);
      if (!a || !b) return null;
      // 行きと帰りの線が交差しないよう、右向きは少し上、左向きは少し下を通す。
      // 同じ列どうし（上下に並ぶカード）は右側に回り込む線にする
      const same = Math.abs(b.x - a.x) < a.w / 2;
      const right = same || b.x > a.x;
      const off = same ? (b.y > a.y ? -8 : 8) : right ? -8 : 8;
      const x1 = right ? a.x + a.w : a.x;
      const x2 = same ? b.x + b.w : right ? b.x : b.x + b.w;
      const y1 = a.y + a.h / 2 + off;
      const y2 = b.y + b.h / 2 + off;
      const c = same ? 48 + Math.abs(y2 - y1) / 6 : Math.max(40, Math.abs(x2 - x1) / 2);
      const c2 = same ? -c : right ? c : -c;
      const hot = selPages.has(l.from) || selPages.has(l.to);
      return <path key={`l${l.from}>${l.to}`} d={`M${x1},${y1} C${x1 + (right ? c : -c)},${y1} ${x2 - c2},${y2} ${x2},${y2}`} stroke={hot ? '#4338ca' : '#b4aee6'} strokeWidth={hot ? 1.8 : 1.2} fill="none" markerEnd={hot ? 'url(#mapArrowHot)' : 'url(#mapArrow)'} />;
    });

  const showThumb = v.z >= 0.3;
  const dim = (k: string) => !!q.trim() && !matches(model, k, q);
  const selected = new Set(sel);

  return (
    <div
      ref={vp}
      className={m.vp}
      data-panning={panning}
      tabIndex={0}
      aria-label="Pages のキャンバス（ページの配置と親子）"
      onPointerDown={onBgDown}
      onPointerMove={onBgMove}
      onPointerUp={onBgUp}
      onPointerCancel={onBgUp}
    >
      <div className={m.world} style={{ transform: `translate(${v.x}px, ${v.y}px) scale(${v.z})` }}>
        {dm.groups.map((g) => {
          const b = groupBox(dm, g);
          if (!b) return null;
          const k = groupKey(g.id);
          return (
            <div key={g.id} className={m.groupBox} style={{ left: b.x, top: b.y, width: b.w, height: b.h }} aria-selected={selected.has(k)}>
              <div className={m.groupHead} onPointerDown={(e) => startDrag(e, k, g.members)} {...dragProps} title="グループ（Map の中だけの整理）。見出しをドラッグすると、まとめて動かせます">
                <Icon path={ICONS.group} size={13} />
                {g.name} <span className={m.n}>{g.members.length}</span>
              </div>
            </div>
          );
        })}
        <svg className={m.lines} width={1} height={1}>
          <defs>
            <marker id="mapArrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#b4aee6" />
            </marker>
            <marker id="mapArrowHot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M0,0 L10,5 L0,10 z" fill="#4338ca" />
            </marker>
          </defs>
          {treeLines}
          {linkLines}
        </svg>
        {model.nodes.map((n) => {
          const p = dm.pos[n.key];
          if (!p) return null;
          const concept = n.kind === 'concept';
          const broken = n.file ? model.broken.get(n.file)?.length ?? 0 : 0;
          const moving = !!drag?.moved && drag.keys.includes(n.key);
          return (
            <div
              key={n.key}
              className={`${m.card} ${concept ? m.conceptCard : ''} ${moving ? m.dragging : ''} ${dim(n.key) ? m.dim : ''}`}
              style={{ left: p.x, top: p.y, width: CARD_W, height: concept ? CONCEPT_H : CARD_H }}
              aria-selected={selected.has(n.key)}
              data-key={n.key}
              onPointerDown={(e) => startDrag(e, n.key)}
              {...dragProps}
              onDoubleClick={() => (n.file ? openInEditor(n.file) : mv().patch({ right: true, focusSeq: mv().focusSeq + 1 }))}
              title={n.file ? `${n.name}（${n.file}）\nダブルクリックで Editor で開く` : `構想ページ「${n.name}」（まだ HTML はありません）`}
            >
              {concept ? (
                <div className={`${m.thumb} ${m.thumbEmpty}`} style={{ height: 40, borderStyle: 'dashed' }}>HTML はまだありません</div>
              ) : (
                <div className={m.thumb}>{showThumb ? <PageThumb file={n.file!} width={CARD_W - 18} height={96} /> : <div className={m.thumbEmpty} style={{ height: '100%' }}>{n.file}</div>}</div>
              )}
              <div className={m.cardBadges}>
                {n.key === 'index.html' && <span className={`${m.badge} ${m.home}`}>⌂ トップ</span>}
                {concept && <span className={`${m.badge} ${m.concept}`}>構想</span>}
                {broken > 0 && <span className={`${m.badge} ${m.warn}`} title="行き先のページが見つからないリンクがあります">⚠ リンク切れ {broken}</span>}
              </div>
              <div className={m.cardName}>
                <span>{n.name}</span>
              </div>
              {n.file ? (
                <>
                  <div className={m.cardFile}>{n.file}</div>
                  <div className={m.cardMeta} title="このページから出るリンク／このページへ来るリンク（HTML から読み取り）">
                    <span>→ 出 {model.outCount.get(n.file) ?? 0}</span>
                    <span>← 入 {model.inCount.get(n.file) ?? 0}</span>
                  </div>
                </>
              ) : (
                <div className={m.cardFile}>構想（HTML・リンクには影響しません）</div>
              )}
            </div>
          );
        })}
        {dm.memos.map((x) => {
          const k = memoKey(x.id);
          return (
            <div
              key={x.id}
              className={`${m.memo} ${dim(k) ? m.dim : ''}`}
              style={{ left: x.x, top: x.y, width: MEMO_W, height: MEMO_H }}
              aria-selected={selected.has(k)}
              data-key={k}
              onPointerDown={(e) => startDrag(e, k)}
              {...dragProps}
              onDoubleClick={() => mv().patch({ right: true, focusSeq: mv().focusSeq + 1 })}
              title="メモ（Map の中だけ。HTML には入りません）。ダブルクリックで書き換える"
            >
              <b>メモ</b>
              {x.text || '（空のメモ）'}
            </div>
          );
        })}
      </div>
      <ZoomBar onFit={fitNow} vpRef={vp} />
      {!keys.length && <div className={m.notice} style={{ position: 'absolute', left: 20, top: 20 }}>この制作物には HTML のページがありません。</div>}
    </div>
  );
}

function ZoomBar({ onFit, vpRef }: { onFit(): void; vpRef: React.RefObject<HTMLDivElement | null> }) {
  const view = useMapView((s) => s.view);
  const lines = useMapView((s) => s.lines);
  const mv = useMapView.getState;
  const v = view ?? { x: 0, y: 0, z: 1 };
  const zoomBy = (f: number) => {
    const el = vpRef.current;
    const cx = (el?.clientWidth ?? 800) / 2;
    const cy = (el?.clientHeight ?? 600) / 2;
    const z = clampZ(v.z * f);
    mv().patch({ view: { z, x: cx - ((cx - v.x) * z) / v.z, y: cy - ((cy - v.y) * z) / v.z } });
  };
  const stop = (e: RPointerEvent) => e.stopPropagation();
  const bar = useRef<HTMLDivElement>(null);
  useToastAbove(bar);
  return (
    <div ref={bar} className={m.zoomBar} onPointerDown={stop}>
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
      <span className={m.legend}>リンクの線</span>
      <div className={m.seg} role="group" aria-label="リンクの線">
        {(
          [
            ['sel', '選んだページ'],
            ['all', 'すべて'],
            ['off', 'なし'],
          ] as [LinkLines, string][]
        ).map(([k, t]) => (
          <button key={k} type="button" aria-pressed={lines === k} onClick={() => mv().patch({ lines: k })}>
            {t}
          </button>
        ))}
      </div>
      <span className={m.legend} title="親子は Map の中だけの整理。リンクは HTML の <a href> から読み取ったもの">
        <span>
          <i style={{ borderTop: '2px solid #a9a4bd' }} />親子
        </span>
        <span>
          <i style={{ borderTop: '2px solid #4338ca' }} />リンク →
        </span>
      </span>
    </div>
  );
}

