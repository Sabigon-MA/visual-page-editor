// 比較の画面（段階 6-6A）。2 つの案・地点を並べて見比べる（見るだけ。制作物・履歴・元に戻すの記録は変えない）。
// 変わった所に番号を振り、デザインの場所（左の余白の番号・枠）と、コードの行（HTML・CSS の前と後）を結ぶ。
// 結びつけられない違いは、デザインに印を出さず、コードだけで示す（間違った場所を指さない）
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { renderPage } from '../../../doc/render';
import type { DocProject } from '../../../doc/types';
import { pageLabel, pageList } from '../../../doc/types';
import { codeFor, compareSides, diffAll, selectorForMatch, type Change, type CompareResult, type FileDiff, type StyleProp, type Target } from '../../../history/compare';
import type { HistoryHead, PointInfo } from '../../../history/types';
import { DEVICE_LABEL, DEVICE_WIDTH, useStudio, type Device } from '../../../store/studio';
import { useHistoryView, WORK } from '../../../store/historyView';
import { Icon } from '../../common/Fields';
import { toast } from '../../common/Toast';
import { autoCompareMode, closeCompare, loadCompareMode, refAlive, saveCompareMode, type CompareMode } from './compareOps';
import { planOfSel } from './planOps';
import { pointView, releaseHistoryScope, scopedAssetUrl, workView, type PointView } from './pointData';
import { HICON, longDate, planColor, PlanWorkThumb, PointThumb, shortDate, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import m from '../Map/Map.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

const ICON = {
  swap: '<path d="M3 5h9l-2.5-2.5M13 11H4l2.5 2.5"/>',
  wide: '<path d="M2 8h12M5 5L2 8l3 3M11 5l3 3-3 3"/>',
  code: '<path d="M6 4L2 8l4 4M10 4l4 4-4 4"/>',
  shield: '<path d="M8 2l5 2v4c0 3-2.2 5-5 6-2.8-1-5-3-5-6V4z"/>',
};

// --- 比べるものの中身 ---

export type SideData =
  | { ok: true; ref: string; kind: 'work' | 'plan' | 'point'; planId: string; title: string; meta: string; project: DocProject; keys: Record<string, string>; url: (p: string) => string | null; missing: string[]; damaged: string[]; stamp?: number; workUpdatedAt?: number; point?: PointInfo }
  | { ok: false; ref: string; reason: string };

function useSide(projectId: string, head: HistoryHead, ref: string, scope: string): SideData | null {
  const project = useStudio((x) => x.project);
  const point = head.points.find((p) => p.id === ref) ?? null;
  const planId = planOfSel(ref);
  const plan = planId ? (head.plans.find((p) => p.id === planId) ?? null) : null;
  const key = point ? `${point.id}\n${point.fp}` : plan ? `w:${plan.id}\n${plan.workUpdatedAt}` : '';
  const [v, setV] = useState<{ key: string; view: PointView } | null>(null);
  useEffect(() => {
    if (!point && !plan) return;
    let live = true;
    void (point ? pointView(projectId, point) : workView(projectId, plan!)).then((view) => live && setV({ key, view }));
    return () => {
      live = false;
    };
  }, [projectId, key]); // point・plan の中身は key で見分ける
  // この画面だけの画像の URL（閉じたら解放する）
  useEffect(() => () => releaseHistoryScope(scope), [scope]);
  const view = v && v.key === key ? v.view : null;
  return useMemo((): SideData | null => {
    if (ref === WORK) {
      if (!project) return { ok: false, ref, reason: '制作物が開かれていません' };
      const pl = head.plans.find((p) => p.id === head.editingPlanId)!;
      return { ok: true, ref, kind: 'work', planId: pl.id, title: pl.name, meta: 'いまの作業（編集中）', project, keys: project.assets, url: assetUrlFor(project.assets, editScope(project.id)), missing: [], damaged: [], stamp: project.meta.updatedAt };
    }
    if (!point && !plan) return { ok: false, ref, reason: '比べるものが見つかりません（ほかの画面で変わった可能性があります）' };
    if (!view) return null;
    if (!view.ok) return { ok: false, ref, reason: view.reason };
    // 素材を見分ける値：中身（読めないものは hash）。いまの作業の data URL と同じ形で比べる
    const keys: Record<string, string> = { ...view.project.assets };
    for (const [n, hh] of Object.entries(view.state.assets)) if (keys[n] === undefined) keys[n] = `missing:${hh}`;
    const url = scopedAssetUrl(view.state, scope);
    if (point) {
      const pl = head.plans.find((p) => p.id === point.planId);
      return { ok: true, ref, kind: 'point', planId: point.planId, title: point.name, meta: `${pl?.name ?? ''}・${shortDate(point.createdAt)}${point.kind === 'backup' ? '・戻す前の記録' : ''}`, project: view.project, keys, url, missing: view.missing, damaged: view.damaged, point };
    }
    return { ok: true, ref, kind: 'plan', planId: plan!.id, title: plan!.name, meta: 'いまの作業', project: view.project, keys, url, missing: view.missing, damaged: view.damaged, workUpdatedAt: plan!.workUpdatedAt };
  }, [ref, project, head, view, point, plan, scope]);
}

// --- 画面 ---

type Marks = 'all' | 'sel' | 'none';
type Zoom = 'fit' | '0.5' | '0.75' | '1';

export function CompareView({ projectId, head }: { projectId: string; head: HistoryHead }) {
  const cmp = useHistoryView((x) => x.cmp)!;
  const right = useHistoryView((x) => x.right);
  const A = useSide(projectId, head, cmp.a, `hist:${projectId}:cmp-a`);
  const B = useSide(projectId, head, cmp.b, `hist:${projectId}:cmp-b`);
  const okA = A?.ok ? A : null;
  const okB = B?.ok ? B : null;
  const pages = useMemo(() => {
    const out: string[] = [];
    for (const d of [okB, okA]) if (d) for (const p of pageList(d.project)) if (!out.includes(p)) out.push(p);
    return out;
  }, [okA, okB]);
  const [page0, setPage] = useState('');
  const firstPage = okA?.point?.page ?? okB?.point?.page;
  const page = pages.includes(page0) ? page0 : firstPage && pages.includes(firstPage) ? firstPage : (pages[0] ?? '');
  const [device, setDevice] = useState<Device>('pc');
  const [userMode, setUserMode] = useState<CompareMode | null>(loadCompareMode);
  const [autoMode, setAutoMode] = useState<CompareMode>('side');
  const [marks, setMarks] = useState<Marks>('sel');
  const [abSide, setAbSide] = useState<'a' | 'b'>('a');
  const [sync, setSync] = useState(true);
  const [zoom, setZoom] = useState<Zoom>('fit');
  const [code, setCode] = useState(false);
  const [codeH, setCodeH] = useState<number | null>(null);
  const [file0, setFile] = useState<string | null>(null);
  const [ch, setCh] = useState<number | null>(null);
  const [hunk, setHunk] = useState<number | null>(null);
  const [focusSeq, setFocusSeq] = useState(0); // 増えたら、選んだ変更をデザインの中で見せる
  const [codeSeq, setCodeSeq] = useState(0); // 増えたら、選んだまとまりをコードの中で見せる
  const [pick, setPick] = useState<'a' | 'b' | null>(null);
  const wide = !!cmp.wide;
  const centerRef = useRef<HTMLElement>(null);
  const [centerSize, setCenterSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = centerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setCenterSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    setCenterSize({ w: el.clientWidth, h: el.clientHeight });
    return () => ro.disconnect();
  }, []);
  // 自動の並べ方は、比較を開いたときと端末の幅を変えたときだけ選ぶ（パネルの開け閉めや画面の大きさでは変えない）
  const decided = useRef<Device | null>(null);
  useEffect(() => {
    if (!centerSize.w || decided.current === device) return;
    decided.current = device;
    setAutoMode(autoCompareMode(centerSize.w, DEVICE_WIDTH[device]));
  }, [centerSize.w, device]);
  const mode: CompareMode = userMode ?? autoMode;
  const ab = mode === 'ab';

  // 違い（ファイルごとの違いは、A・B が変わったときだけ調べ直す）
  const diffs = useMemo(() => (okA && okB ? diffAll({ files: okA.project.files, assets: okA.keys }, { files: okB.project.files, assets: okB.keys }) : null), [okA, okB]);
  const result = useMemo<CompareResult | null>(() => (okA && okB && diffs && page ? compareSides({ files: okA.project.files, assets: okA.keys }, { files: okB.project.files, assets: okB.keys }, page, diffs) : null), [okA, okB, diffs, page]);
  const file = result && file0 && result.files.some((d) => d.file === file0) ? file0 : (result?.files.find((d) => d.file === page)?.file ?? result?.files[0]?.file ?? null);

  // A・B・ページが変わったら、選択を外す
  useEffect(() => {
    setCh(null);
    setHunk(null);
  }, [cmp.a, cmp.b, page]);

  const select = useCallback(
    (n: number, from: 'design' | 'list' | 'code' | 'step', at?: { file: string; hunk: number }) => {
      if (!result) return;
      const c = result.changes.find((x) => x.n === n);
      if (!c) return;
      setCh(n);
      if (from === 'code' && at) {
        setFile(at.file);
        setHunk(at.hunk);
      } else {
        const loc = codeFor(result, n, file);
        if (loc) {
          setFile(loc.file);
          setHunk(loc.hunk);
        } else setHunk(null);
        setCodeSeq((x) => x + 1);
      }
      if (from !== 'design') setFocusSeq((x) => x + 1);
    },
    [result, file],
  );
  const step = useCallback(
    (d: 1 | -1) => {
      if (!result?.changes.length) return toast.info('このページには変わった所がありません。ほかのページやファイルを選んでください');
      const i = result.changes.findIndex((c) => c.n === ch);
      const next = i < 0 ? (d > 0 ? 0 : result.changes.length - 1) : (i + d + result.changes.length) % result.changes.length;
      select(result.changes[next].n, 'step');
    },
    [result, ch, select],
  );

  // スクロールの位置（割合）。左右で合わせる・A/B を切り替えても同じ位置
  const ratio = useRef(0);
  const panes = useRef<Record<'a' | 'b', HTMLDivElement | null>>({ a: null, b: null });
  const syncing = useRef(false);
  const onScroll = useCallback(
    (side: 'a' | 'b', el: HTMLDivElement) => {
      if (syncing.current) return;
      ratio.current = el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
      if (ab || !sync) return;
      const o = panes.current[side === 'a' ? 'b' : 'a'];
      if (!o) return;
      syncing.current = true;
      o.scrollTop = ratio.current * (o.scrollHeight - o.clientHeight);
      requestAnimationFrame(() => (syncing.current = false));
    },
    [ab, sync],
  );

  // キー：C コード・N 次・Shift + N 前・X A/B の切り替え・Esc 閉じる
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s0 = useStudio.getState();
      if (s0.workspace !== 'history' || pick || hv().mainAsk || hv().branchFrom || hv().restoreAsk || hv().delAsk || hv().capOpen || hv().dialog || hv().exportOpen) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'c') setCode((x) => !x);
      else if (k === 'n') step(e.shiftKey ? -1 : 1);
      else if (k === 'x' && ab) setAbSide((x) => (x === 'a' ? 'b' : 'a'));
      else if (e.key === 'Escape') closeCompare();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pick, step, ab]);

  const H = centerSize.h;
  const maxCode = Math.max(120, H - 260);
  const codeHeight = Math.round(Math.max(120, Math.min(maxCode, codeH ?? H * 0.36)));
  const swap = () => {
    hv().set({ cmp: { ...cmp, a: cmp.b, b: cmp.a } });
    toast.ok('A と B を入れ替えました');
  };
  const setRef = (side: 'a' | 'b', ref: string) => hv().set({ cmp: { ...cmp, [side]: ref } });
  const chosen = result?.changes.find((c) => c.n === ch) ?? null;
  const sides: ('a' | 'b')[] = ab ? [abSide] : ['a', 'b'];
  const labelOf = (p: string) => {
    const d = okB && okB.project.files[p] !== undefined ? okB : okA;
    return d ? pageLabel(d.project, p) : p;
  };

  return (
    <>
      <section ref={centerRef} className={`${h.center} ${h.cmp}`} aria-label="比較（読み取り専用）" style={code ? { gridTemplateRows: `auto minmax(150px, 1fr) 8px ${codeHeight}px` } : undefined} data-code={code || undefined}>
        <div className={h.cbar}>
          <span className={h.cgrp}>
            <SideChip head={head} side="a" data={A} onClick={() => setPick('a')} />
            <button type="button" className={s.iconBtn} onClick={swap} title="A と B を入れ替える" aria-label="A と B を入れ替える">
              <Icon path={ICON.swap} size={15} />
            </button>
            <SideChip head={head} side="b" data={B} onClick={() => setPick('b')} />
          </span>
          <span className={h.cgrp}>
            <select className={s.pageSelect} value={page} onChange={(e) => setPage(e.target.value)} aria-label="比べるページ">
              {pages.map((p) => (
                <option key={p} value={p}>
                  {labelOf(p)}
                  {okA && okB && (okA.project.files[p] === undefined || okB.project.files[p] === undefined) ? `（${okA.project.files[p] === undefined ? 'B' : 'A'} だけ）` : ''}
                </option>
              ))}
            </select>
            <div className={m.seg} role="group" aria-label="画面の幅">
              {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
                <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)} title={`${DEVICE_LABEL[d]}（幅 ${DEVICE_WIDTH[d]} px）`}>
                  {DEVICE_LABEL[d]}
                </button>
              ))}
            </div>
          </span>
          <span className={h.cgrp}>
            <div className={m.seg} role="group" aria-label="並べ方">
              {(
                [
                  ['ab', '同じ位置で切り替え', 'A と B を同じ位置で切り替えて見比べます（X）。スクロールの位置はそのまま'],
                  ['side', '左右に並べる', 'A と B を左右に並べます'],
                ] as const
              ).map(([k, n, t]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={mode === k}
                  title={t}
                  onClick={() => {
                    setUserMode(k);
                    saveCompareMode(k);
                  }}
                >
                  {n}
                </button>
              ))}
            </div>
            <span className={h.modeHint} title={userMode ? '選んだ並べ方を覚えていて、画面の幅が変わっても切り替えません' : '作業の広さと画面の幅から選びました。自分で選ぶと、次からもそれを使います'}>
              {userMode ? (
                <>
                  記憶中{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setUserMode(null);
                      saveCompareMode(null);
                      decided.current = null;
                      setAutoMode(autoCompareMode(centerRef.current?.clientWidth ?? centerSize.w, DEVICE_WIDTH[device]));
                      toast.ok('並べ方の記憶を消しました。画面の幅に合わせて選びます');
                    }}
                  >
                    自動に戻す
                  </button>
                </>
              ) : (
                '自動'
              )}
            </span>
          </span>
          <span className={h.cgrp}>
            <span className={h.muted}>印</span>
            <div className={m.seg} role="group" aria-label="変わった所の印">
              {(
                [
                  ['all', 'すべて'],
                  ['sel', '選択中だけ'],
                  ['none', '出さない'],
                ] as const
              ).map(([k, n]) => (
                <button key={k} type="button" aria-pressed={marks === k} onClick={() => setMarks(k)}>
                  {n}
                </button>
              ))}
            </div>
          </span>
          <span className={h.cgrp}>
            {!ab && (
              <label className={h.check} title="左右のスクロールを合わせる">
                <input type="checkbox" checked={sync} onChange={(e) => setSync(e.target.checked)} /> 一緒に動かす
              </label>
            )}
            <select className={s.pageSelect} value={zoom} onChange={(e) => setZoom(e.target.value as Zoom)} aria-label="表示の倍率">
              <option value="fit">幅に合わせる</option>
              <option value="0.5">50%</option>
              <option value="0.75">75%</option>
              <option value="1">100%</option>
            </select>
            <button type="button" className={s.iconBtn} aria-pressed={wide} onClick={() => hv().set({ cmp: { ...cmp, wide: !wide } })} title={wide ? '左右のパネルを戻す' : '左右のパネルを閉じて広く表示'} aria-label={wide ? '左右のパネルを戻す' : '広く表示'}>
              <Icon path={ICON.wide} size={15} />
            </button>
            <button type="button" className={s.btn} aria-pressed={code} onClick={() => setCode(!code)} title="コードの違いを出す・しまう（C）">
              <Icon path={ICON.code} size={13} /> {code ? 'コードをしまう' : 'コードを見る'}
            </button>
          </span>
        </div>
        <div className={`${h.cpanes} ${ab ? h.cpanesAb : ''}`}>
          {sides.map((side) => {
            const d = side === 'a' ? A : B;
            return (
              <div key={ab ? 'ab' : side} className={h.pane}>
                <div className={h.phd}>
                  {ab && (
                    <div className={m.seg} role="group" aria-label="表示するもの（X キーでも切り替え。スクロールの位置はそのまま）" title="X キーでも切り替え。スクロールの位置はそのまま">
                      <button type="button" aria-pressed={abSide === 'a'} onClick={() => setAbSide('a')}>
                        A を表示
                      </button>
                      <button type="button" aria-pressed={abSide === 'b'} onClick={() => setAbSide('b')}>
                        B を表示
                      </button>
                    </div>
                  )}
                  <SideHead head={head} side={side} data={d} />
                </div>
                {!d ? (
                  <div className={h.stateMsg}>読み込み中…</div>
                ) : !d.ok ? (
                  <div className={h.stateMsg}>⚠ {d.reason}</div>
                ) : (
                  <Pane
                    side={side}
                    data={d}
                    result={result}
                    page={page}
                    device={device}
                    zoom={zoom}
                    marks={marks}
                    ch={ch}
                    focusSeq={focusSeq}
                    ratio={ratio}
                    setRef={(el) => (panes.current[side] = el)}
                    onScroll={onScroll}
                    onPick={(n) => select(n, 'design')}
                  />
                )}
              </div>
            );
          })}
        </div>
        {code && (
          <>
            <Splitter height={codeHeight} max={maxCode} onChange={setCodeH} />
            <CodePane result={result} file={file} hunk={hunk} ch={ch} seq={codeSeq} onFile={(f) => {
              setFile(f);
              setHunk(null);
              // ほかのページの HTML を選んだら、そのページを比べる
              if (result && f !== page && pages.includes(f)) setPage(f);
            }} onHunk={(f, i) => {
              const hh = result?.files.find((d) => d.file === f)?.hunks[i];
              if (hh?.changes.length) select(hh.changes[0], 'code', { file: f, hunk: i });
              else {
                setHunk(i);
                toast.info('この行の違いは、このページの見た目には出ません');
              }
            }} onStep={step} />
          </>
        )}
      </section>
      {right && !wide && (
        <aside className={`${m.panel} ${m.right}`} aria-label="変わった所">
          <ChangesPanel head={head} A={okA} B={okB} result={result} ch={ch} onPick={(n) => select(n, 'list')} />
        </aside>
      )}
      {pick && (
        <PickDialog
          head={head}
          side={pick}
          cur={pick === 'a' ? cmp.a : cmp.b}
          other={pick === 'a' ? cmp.b : cmp.a}
          onPick={(r) => {
            setRef(pick, r);
            setPick(null);
          }}
          onClose={() => setPick(null)}
        />
      )}
      {chosen && <span className={h.live} aria-live="polite">{`選択中：${chosen.n}. ${chosen.label}`}</span>}
    </>
  );
}

// --- A・B の札 ---

function sideIcon(d: SideData | null) {
  if (!d?.ok) return null;
  if (d.kind === 'point') return <Icon path={d.point?.kind === 'backup' ? ICON.shield : HICON.flag} size={12} />;
  return <Icon path={HICON.pencil} size={12} />;
}

function refThumb(head: HistoryHead, ref: string) {
  const point = head.points.find((p) => p.id === ref);
  if (point) return <PointThumb projectId={head.projectId} info={point} />;
  const pl = planOfSel(ref);
  const plan = pl ? head.plans.find((p) => p.id === pl) : null;
  if (plan) return <PlanWorkThumb projectId={head.projectId} plan={plan} />;
  return <WorkThumb />;
}

function SideChip({ head, side, data, onClick }: { head: HistoryHead; side: 'a' | 'b'; data: SideData | null; onClick: () => void }) {
  const L = side.toUpperCase();
  const ref = useHistoryView((x) => x.cmp?.[side] ?? '');
  const name = data?.ok ? `${data.title}（${data.meta}）` : '';
  return (
    <button type="button" className={h.tchip} onClick={onClick} title={`比べるもの ${L} を選び直す：${name}`} aria-label={`比べるもの ${L}：${name}。押すと選び直せます`}>
      <b className={h.sideb}>{L}</b>
      <span className={h.tw}>{refThumb(head, ref)}</span>
      <span className={h.tx}>
        <span className={h.tt}>
          {sideIcon(data)}
          {data?.ok ? data.title : data ? '⚠ 読めません' : '読み込み中…'}
        </span>
        <small>
          {data?.ok && <span className={h.dot} style={{ background: planColor(head, data.planId) }} />} {data?.ok ? data.meta : ''}
        </small>
      </span>
      <span className={h.muted}>▾</span>
    </button>
  );
}

// ペインの見出し：A・B・名前・読み取り専用・採用のボタン
function SideHead({ head, side, data }: { head: HistoryHead; side: 'a' | 'b'; data: SideData | null }) {
  const plan = data?.ok ? head.plans.find((p) => p.id === data.planId) : null;
  return (
    <>
      <b className={h.sideb}>{side.toUpperCase()}</b>
      {plan && <span className={h.dot} style={{ background: planColor(head, plan.id) }} />}
      <span className={h.phdTitle}>{data?.ok ? (data.kind === 'point' ? data.title : `${plan?.name ?? ''}・いまの作業`) : ''}</span>
      {data?.ok && data.kind === 'point' && <span className={h.muted}>{data.meta}</span>}
      <span className={`${h.tag} ${h.ro}`}>
        <Icon path={HICON.lock} size={10} /> 読み取り専用
      </span>
      <span className={h.phdActs}>{data?.ok && <AdoptButtons head={head} data={data} side={side} compact />}</span>
    </>
  );
}

// 採用のボタン（6.7）：比べているものと同じものを採用する
export function AdoptButtons({ head, data, side, compact }: { head: HistoryHead; data: Extract<SideData, { ok: true }>; side: 'a' | 'b'; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const L = side.toUpperCase();
  const plan = head.plans.find((p) => p.id === data.planId);
  if (data.kind !== 'point') {
    if (head.mainPlanId === data.planId)
      return (
        <span className={`${h.tag} ${h.main}`} title={`「${plan?.name ?? ''}」は今のメインの案です`}>
          <Icon path={HICON.star} size={10} /> メイン{compact ? '' : `（${L}：「${plan?.name ?? ''}」）`}
        </span>
      );
    return (
      <button type="button" className={s.btn} onClick={() => hv().set({ mainAsk: { planId: data.planId, stamp: data.stamp, workUpdatedAt: data.workUpdatedAt } })} title={`「${plan?.name ?? ''}」のいまの作業をメインの案にします（比べている中身と同じもの）`}>
        <Icon path={HICON.star} size={13} /> {compact ? 'この案をメインにする…' : `${L}：「${plan?.name ?? ''}」をメインにする…`}
      </button>
    );
  }
  const p = data.point!;
  const branch = () => hv().set({ branchFrom: p.id, branchMain: false });
  const newMain = () => hv().set({ branchFrom: p.id, branchMain: true });
  if (!compact)
    return (
      <>
        <button type="button" className={s.btn} onClick={branch}>
          <Icon path={HICON.branch} size={13} /> {L}：「{p.name}」から別案を作る…
        </button>
        <button type="button" className={s.btn} onClick={newMain}>
          <Icon path={HICON.star} size={13} /> {L}：「{p.name}」から新しい案を作ってメインにする…
        </button>
      </>
    );
  return (
    <span style={{ position: 'relative' }}>
      <button type="button" className={s.btn} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)} onBlur={(e) => !e.currentTarget.parentElement?.contains(e.relatedTarget as Node) && setOpen(false)} title="この記録から別案を作る／新しい案を作ってメインにする">
        <Icon path={HICON.branch} size={13} /> この記録を使う ▾
      </button>
      {open && (
        <div className={`${s.menu} ${h.useMenu}`} role="menu">
          <button type="button" role="menuitem" onClick={() => (setOpen(false), branch())}>
            <Icon path={HICON.branch} size={13} /> この記録から別案を作る…
          </button>
          <button type="button" role="menuitem" onClick={() => (setOpen(false), newMain())}>
            <Icon path={HICON.star} size={13} /> この記録から新しい案を作ってメインにする…
          </button>
        </div>
      )}
    </span>
  );
}

// --- デザインのペイン ---

const MARK_CSS = `
[data-vpe-chg].vpe-all{outline:1.5px dashed rgba(227,155,45,.95)!important;outline-offset:2px}
[data-vpe-on]{outline:3px solid #e39b2d!important;outline-offset:2px;background-color:rgba(227,155,45,.08)}
[data-vpe-ghost]{display:block;box-sizing:border-box;border:2px dashed #e39b2d;border-radius:8px;padding:14px 12px;margin:8px;color:#a2660b;background:#fffaf0;font:600 14px/1.5 system-ui,sans-serif;text-align:center}
`;

interface Mark {
  n: number;
  y: number;
  miss: boolean;
}

function targetOf(c: Change, side: 'a' | 'b'): Target | null {
  return side === 'a' ? c.a : c.b;
}

function Pane(props: { side: 'a' | 'b'; data: Extract<SideData, { ok: true }>; result: CompareResult | null; page: string; device: Device; zoom: Zoom; marks: Marks; ch: number | null; focusSeq: number; ratio: { current: number }; setRef: (el: HTMLDivElement | null) => void; onScroll: (side: 'a' | 'b', el: HTMLDivElement) => void; onPick: (n: number) => void }) {
  const { side, data, result, page, device, zoom, marks, ch, focusSeq, ratio } = props;
  const W = DEVICE_WIDTH[device];
  const pv = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const [pvW, setPvW] = useState(0);
  const [docH, setDocH] = useState(800);
  const [list, setList] = useState<Mark[]>([]);
  const [loaded, setLoaded] = useState(0);
  const pickRef = useRef(props.onPick);
  pickRef.current = props.onPick;
  const has = data.project.files[page] !== undefined;
  const html = useMemo(() => (has ? renderPage(data.project.files, page, { mode: 'edit', inert: true, assetUrl: data.url }).html : ''), [data, page, has]);
  useLayoutEffect(() => {
    const el = pv.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setPvW(el.clientWidth));
    ro.observe(el);
    setPvW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const gutter = marks === 'none' ? 0 : 30;
  const z = zoom === 'fit' ? (pvW ? Math.min(1, Math.max(0.1, (pvW - 14 - gutter) / W)) : 0) : Number(zoom);

  // 印を付け直す（iframe の中の表示用の写しだけ。制作物は変えない）
  const decorate = useCallback(() => {
    const doc = frame.current?.contentDocument;
    const win = frame.current?.contentWindow;
    if (!doc || !win || !doc.body) return;
    if (!doc.getElementById('vpe-cmp')) {
      const st = doc.createElement('style');
      st.id = 'vpe-cmp';
      st.textContent = MARK_CSS;
      doc.head?.appendChild(st);
    }
    for (const el of [...doc.querySelectorAll('[data-vpe-ghost]')]) el.remove();
    for (const el of [...doc.querySelectorAll('[data-vpe-chg]')]) {
      el.removeAttribute('data-vpe-chg');
      el.removeAttribute('data-vpe-on');
      el.classList.remove('vpe-all');
    }
    const found: { n: number; els: Element[]; miss: boolean; top: boolean }[] = [];
    for (const c of result?.changes ?? []) {
      const t = targetOf(c, side);
      if (!t || !c.mapped) continue;
      let els: Element[] = [];
      let miss = false;
      let top = false;
      if (t.kind === 'paths') els = t.paths.map((p) => doc.querySelector(`[data-pe="${CSS.escape(p)}"]`)).filter((x): x is Element => !!x);
      else if (t.kind === 'selector') {
        const sel = selectorForMatch(t.selector);
        try {
          if (sel && (!t.media || win.matchMedia(t.media).matches)) els = [...doc.body.querySelectorAll(sel)].slice(0, 12);
          if (sel && /(^|,\s*)(html|body)(\s*,|$)/.test(sel)) top = true;
        } catch {
          els = []; // 探せないセレクター：デザインには印を出さない
        }
      } else if (t.kind === 'page') top = true;
      else if (t.kind === 'ghost' && marks !== 'none') {
        const g = doc.createElement('div');
        g.setAttribute('data-vpe-ghost', String(c.n));
        g.textContent = `この案には「${c.label}」がありません（${c.n}）`;
        const anchor = t.path ? doc.querySelector(`[data-pe="${CSS.escape(t.path)}"]`) : null;
        if (anchor && t.where === 'before') anchor.parentNode?.insertBefore(g, anchor);
        else (anchor ?? doc.body).appendChild(g);
        els = [g];
        miss = true;
      }
      if (els.length || top) found.push({ n: c.n, els, miss, top });
    }
    const out: Mark[] = [];
    for (const f of found) {
      for (const el of f.els) {
        if (f.miss) continue;
        const prev = el.getAttribute('data-vpe-chg');
        el.setAttribute('data-vpe-chg', prev ? `${prev} ${f.n}` : String(f.n));
        if (marks === 'all') el.classList.add('vpe-all');
        if (f.n === ch && marks !== 'none') el.setAttribute('data-vpe-on', '');
      }
      const y = f.top || !f.els.length ? 4 : Math.min(...f.els.map((el) => el.getBoundingClientRect().top + win.scrollY));
      out.push({ n: f.n, y, miss: f.miss });
    }
    // 中身の高さ（body の高さと上下の余白。iframe の高さに引きずられない測り方）
    const cs = win.getComputedStyle(doc.body);
    const hh = Math.max(200, Math.ceil(doc.body.scrollHeight + (parseFloat(cs.marginTop) || 0) + (parseFloat(cs.marginBottom) || 0)));
    setDocH(hh);
    setList(out);
  }, [result, side, ch, marks]);

  useEffect(() => {
    if (loaded) decorate();
  }, [decorate, loaded]);

  // 選んだ変更が見えていなければ、見える位置までスクロールする
  useEffect(() => {
    if (!focusSeq || !ch) return;
    const el = pv.current;
    const mk = list.find((x) => x.n === ch);
    if (!el || !mk) return;
    const y = mk.y * z;
    if (y >= el.scrollTop + 8 && y <= el.scrollTop + el.clientHeight - 40) return;
    el.scrollTop = Math.max(0, y - 40);
  }, [focusSeq]); // 選んだときだけ（印の位置が変わっただけでは動かさない）

  const onLoad = () => {
    const doc = frame.current?.contentDocument;
    if (doc) {
      doc.addEventListener('click', (e) => {
        const el = (e.target as Element | null)?.closest?.('[data-vpe-chg],[data-vpe-ghost]');
        const n = el ? Number((el.getAttribute('data-vpe-chg') ?? el.getAttribute('data-vpe-ghost') ?? '').split(' ')[0]) : NaN;
        if (n) pickRef.current(n);
      });
      // 画像や書体の読み込みで高さが変わったら、測り直す
      setTimeout(() => setLoaded((x) => x + 1), 400);
    }
    setLoaded((x) => x + 1);
  };
  // 読み込んだあと、もとのスクロールの位置（割合）に戻す
  useEffect(() => {
    const el = pv.current;
    if (el && loaded === 1) el.scrollTop = ratio.current * (el.scrollHeight - el.clientHeight);
  }, [loaded, ratio]);
  useEffect(() => setLoaded(0), [html]);

  // 印が重なるときは 25 px ずつ下へ（6.3）
  const placed: (Mark & { top: number })[] = [];
  let last = -99;
  for (const mk of list.slice().sort((x, y) => x.y - y.y)) {
    const top = Math.max(mk.y * z, last + 25);
    last = top;
    placed.push({ ...mk, top });
  }
  const label = (n: number) => result?.changes.find((c) => c.n === n)?.label ?? '';
  return (
    <div
      className={h.pv}
      ref={(el) => {
        pv.current = el;
        props.setRef(el);
      }}
      onScroll={(e) => props.onScroll(side, e.currentTarget)}
    >
      {!has ? (
        <div className={h.ghostPage}>この案には、このページ（{page}）がありません</div>
      ) : (
        <div className={h.pvrow}>
          {marks !== 'none' && (
            <div className={h.gut} aria-label="変わった所の番号" style={{ height: docH * z }}>
              {placed.map((mk) => (
                <button key={mk.n} type="button" className={`${h.gb} ${mk.miss ? h.gbMiss : ''}`} data-on={mk.n === ch || undefined} data-faint={(marks === 'sel' && ch !== null && mk.n !== ch) || undefined} style={{ top: mk.top }} onClick={() => props.onPick(mk.n)} title={`${mk.n}. ${label(mk.n)}${mk.miss ? '（この案にはありません）' : ''}`} aria-label={`変わった所 ${mk.n}：${label(mk.n)}${mk.miss ? '（この案にはありません）' : ''}`}>
                  {mk.n}
                </button>
              ))}
            </div>
          )}
          {z > 0 && (
            <div className={h.pvsize} style={{ width: W * z, height: docH * z }}>
              <iframe ref={frame} title={`${side.toUpperCase()} のページ（読み取り専用）`} sandbox="allow-same-origin" srcDoc={html} onLoad={onLoad} style={{ width: W, height: docH, transform: `scale(${z})` }} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// --- デザインとコードの境目 ---

function Splitter({ height, max, onChange }: { height: number; max: number; onChange: (h: number) => void }) {
  return (
    <button
      type="button"
      className={h.csplit}
      role="separator"
      aria-orientation="horizontal"
      aria-label="デザインとコードの境目（↑↓ で動かす）"
      aria-valuenow={height}
      aria-valuemin={120}
      aria-valuemax={max}
      title="ドラッグでコードの高さを変える"
      onPointerDown={(e) => {
        const y0 = e.clientY;
        const h0 = height;
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        const mv = (ev: PointerEvent) => onChange(Math.max(120, Math.min(max, h0 - (ev.clientY - y0))));
        const end = () => {
          el.removeEventListener('pointermove', mv);
          el.removeEventListener('pointerup', end);
        };
        el.addEventListener('pointermove', mv);
        el.addEventListener('pointerup', end);
      }}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        e.stopPropagation();
        onChange(Math.max(120, Math.min(max, height + (e.key === 'ArrowUp' ? 24 : -24))));
      }}
    />
  );
}

// --- コードの違い ---

function CodePane({ result, file, hunk, ch, seq, onFile, onHunk, onStep }: { result: CompareResult | null; file: string | null; hunk: number | null; ch: number | null; seq: number; onFile: (f: string) => void; onHunk: (f: string, i: number) => void; onStep: (d: 1 | -1) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const fd = result?.files.find((d) => d.file === file) ?? null;
  const chosen = result?.changes.find((c) => c.n === ch) ?? null;
  // 選んだまとまりを、コードの枠そのものを基準に測って見せる（6.6）
  useLayoutEffect(() => {
    const cb = box.current;
    if (!cb || hunk === null) return;
    const hh = cb.querySelector<HTMLElement>(`[data-hh="${hunk}"]`);
    if (!hh) return;
    const top = hh.getBoundingClientRect().top - cb.getBoundingClientRect().top + cb.scrollTop;
    let end: Element = hh;
    for (let n = hh.nextElementSibling; n && n.getAttribute('data-h') === String(hunk); n = n.nextElementSibling) end = n;
    const bottom = end.getBoundingClientRect().bottom - cb.getBoundingClientRect().top + cb.scrollTop;
    cb.scrollTop = bottom - top + 16 <= cb.clientHeight ? Math.max(0, top - Math.min(40, (cb.clientHeight - (bottom - top)) / 2)) : Math.max(0, top - 4);
  }, [seq, hunk, file]);
  return (
    <div className={h.ccode}>
      <div className={h.cchd}>
        {result?.files.length ? (
          result.files.map((d) => (
            <button key={d.file} type="button" className={h.ftab} aria-pressed={d.file === file} onClick={() => onFile(d.file)} title={d.status === 'added' ? 'B にだけあるファイル' : d.status === 'removed' ? 'A にだけあるファイル' : `違い ${d.hunks.length} か所`}>
              {d.file}
              <i>{d.status === 'added' ? 'B だけ' : d.status === 'removed' ? 'A だけ' : d.hunks.length}</i>
            </button>
          ))
        ) : (
          <span className={h.muted}>{result ? 'A と B のコードは同じです' : '読み込み中…'}</span>
        )}
        <span className={m.grow} />
        <span className={h.muted}>{chosen ? `選択中：${chosen.n} ${chosen.label}${!chosen.file ? '（コードは同じ）' : ''}` : result?.changes.length ? '番号を押すと、その行に移ります' : ''}</span>
        <button type="button" className={s.btn} onClick={() => onStep(-1)} title="前の変わった所（Shift + N）">
          ↑ 前
        </button>
        <button type="button" className={s.btn} onClick={() => onStep(1)} title="次の変わった所（N）">
          ↓ 次
        </button>
      </div>
      <div className={h.codeBody} ref={box} tabIndex={0} aria-label={`${file ?? ''} の違い（左：A の行・右：B の行）`}>
        {fd ? <DiffLines fd={fd} result={result!} ch={ch} hunk={hunk} onHunk={(i) => onHunk(fd.file, i)} /> : <p className={h.muted} style={{ padding: 12 }}>{result ? 'このファイルは A と B で同じです。' : ''}</p>}
      </div>
    </div>
  );
}

function DiffLines({ fd, result, ch, hunk, onHunk }: { fd: FileDiff; result: CompareResult; ch: number | null; hunk: number | null; onHunk: (i: number) => void }) {
  const rows = useMemo(() => {
    const show = new Set<number>();
    fd.ops.forEach((op, i) => {
      if (op.o !== '=') for (let j = i - 2; j <= i + 2; j++) show.add(j);
    });
    const out: ({ t: 'fold'; n: number; i: number } | { t: 'hh'; h: number } | { t: 'line'; i: number })[] = [];
    let fold = 0;
    let lastH = -1;
    fd.ops.forEach((op, i) => {
      if (!show.has(i)) {
        fold++;
        return;
      }
      if (fold) out.push({ t: 'fold', n: fold, i });
      fold = 0;
      if (op.h !== undefined && op.h !== lastH) {
        lastH = op.h;
        out.push({ t: 'hh', h: op.h });
      }
      out.push({ t: 'line', i });
    });
    if (fold) out.push({ t: 'fold', n: fold, i: -1 });
    return out;
  }, [fd]);
  const cname = (n: number) => result.changes.find((c) => c.n === n);
  return (
    <>
      {fd.rough && <div className={h.fold}>違いが大きいため、行の対応は細かく調べていません（まとめて削除・追加として出しています）</div>}
      {rows.map((r) => {
        if (r.t === 'fold') return <div key={`f${r.i}`} className={h.fold}>… 同じ行 {r.n} 行 …</div>;
        if (r.t === 'hh') {
          const hk = fd.hunks[r.h];
          const c0 = hk.changes.length ? cname(hk.changes[0]) : null;
          const on = (ch !== null && hk.changes.includes(ch)) || hunk === r.h;
          return (
            <div key={`h${r.h}`} className={h.hh} data-hh={r.h} data-on={on || undefined} onClick={() => onHunk(r.h)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onHunk(r.h)} title={hk.changes.length ? '押すと、デザインのその場所を示します' : 'このページの見た目には出ない違いです'}>
              {hk.changes.length ? hk.changes.map((n) => <b key={n}>{n}</b>) : <b className={h.hhNone}>・</b>}
              <span>{c0 ? c0.label : fd.file === result.page || result.files.indexOf(fd) < 0 ? 'その他' : 'ほかのページ・ファイル'}</span>
              <span className={h.muted}>
                {hk.add && hk.del ? '変更' : hk.add ? '追加' : '削除'}（追加 {hk.add}・削除 {hk.del}）
              </span>
              {!hk.changes.length && <span className={h.muted}>このページの見た目には出ません</span>}
              {c0 && !c0.mapped && <span className={h.muted}>デザインの場所は特定できません</span>}
            </div>
          );
        }
        const op = fd.ops[r.i];
        const text = op.o === '+' ? fd.b[op.b!] : fd.a[op.a!];
        const on = op.h !== undefined && ((ch !== null && fd.hunks[op.h].changes.includes(ch)) || hunk === op.h);
        return (
          <div key={`l${r.i}`} className={`${h.dl} ${op.o === '+' ? h.dlAdd : op.o === '-' ? h.dlDel : ''}`} data-h={op.h} data-on={on || undefined}>
            <span className={h.ln}>{op.a !== undefined && op.o !== '+' ? op.a + 1 : ''}</span>
            <span className={h.ln}>{op.b !== undefined && op.o !== '-' ? op.b + 1 : ''}</span>
            <span className={h.lm}>{op.o === '+' ? '＋ 追加' : op.o === '-' ? '－ 削除' : ''}</span>
            <code>{text}</code>
          </div>
        );
      })}
    </>
  );
}

// --- 右：変わった所 ---

function Swatch({ v }: { v: string | null }) {
  if (v === null) return <span className={h.muted}>なし</span>;
  return (
    <span className={h.swv}>
      <span className={h.sw} style={{ background: v }} />
      <code>{v}</code>
    </span>
  );
}

function FontSample({ v }: { v: string | null }) {
  if (v === null) return <span className={h.muted}>なし</span>;
  const first = v.split(',')[0].replace(/["']/g, '').trim();
  return (
    <span className={h.swv} title={v}>
      <span className={h.fs} style={{ fontFamily: v }}>
        あア Aa
      </span>
      {first}
    </span>
  );
}

export function PropRows({ props }: { props: StyleProp[] }) {
  return (
    <span className={h.swr}>
      {props.slice(0, 12).map((p) => (
        <span key={`${p.selector ?? ''}${p.prop}`} className={h.swrow}>
          <span className={h.muted}>
            {p.label}
            {p.selector ? `（${p.selector}）` : ''}
          </span>
          <span className={h.swvals}>
            {p.kind === 'color' ? (
              <>
                <Swatch v={p.before} /> <span className={h.muted}>→</span> <Swatch v={p.after} />
              </>
            ) : p.kind === 'font' ? (
              <>
                <FontSample v={p.before} /> <span className={h.muted}>→</span> <FontSample v={p.after} />
              </>
            ) : (
              <>
                <b>{p.before ?? 'なし'}</b> <span className={h.muted}>→</span> <b>{p.after ?? 'なし'}</b>
              </>
            )}
          </span>
        </span>
      ))}
      {props.length > 12 && <span className={h.muted}>ほか {props.length - 12} 件（コードで確かめられます）</span>}
    </span>
  );
}

function ChangesPanel({ head, A, B, result, ch, onPick }: { head: HistoryHead; A: Extract<SideData, { ok: true }> | null; B: Extract<SideData, { ok: true }> | null; result: CompareResult | null; ch: number | null; onPick: (n: number) => void }) {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (ch) listRef.current?.querySelector(`[data-ck="${ch}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [ch]);
  const proj = (B ?? A)?.project;
  return (
    <div className={h.chgPanel}>
      <div className={m.panelHead}>
        変わった所
        <span className="n">{result && proj ? `${pageLabel(result.pageIn.b ? B!.project : A!.project, result.page)}・${result.changes.length} 件` : ''}</span>
      </div>
      <div className={m.panelBody} ref={listRef}>
        {!result ? (
          <p className={h.muted}>読み込み中…</p>
        ) : result.changes.length ? (
          <div className={h.chgList}>
            {result.changes.map((c) => (
              <button key={c.n} type="button" className={h.chgItem} data-ck={c.n} aria-pressed={ch === c.n} onClick={() => onPick(c.n)}>
                <b className={h.chgN}>{c.n}</b>
                <span className={h.chgLabel}>{c.label}</span>
                {c.props && (c.kind === 'theme' || c.props.some((p) => p.kind !== 'other')) ? <PropRows props={c.props} /> : <small>{c.desc}</small>}
                {c.onlyIn && <span className={h.chgMiss}>{c.onlyIn === 'b' ? 'A' : 'B'} の案にはありません</span>}
                {!c.mapped && <span className={h.chgMiss}>デザインの場所は特定できません。コードで確かめてください</span>}
                {c.mapped && !c.file && <span className={h.muted}>コードは同じです</span>}
              </button>
            ))}
          </div>
        ) : (
          <div className={h.explain}>このページは A と B で同じ見た目です。</div>
        )}
        {result && result.assets.length > 0 && (
          <div className={h.explain}>
            <b>画像の違い</b>（制作物全体）
            <br />
            {result.assets.slice(0, 8).map((x) => (
              <span key={x.name} style={{ display: 'block' }}>
                {x.status === 'added' ? '＋ B だけ' : x.status === 'removed' ? '－ A だけ' : '△ 中身が違う'}：{x.name}
              </span>
            ))}
            {result.assets.length > 8 && <span>ほか {result.assets.length - 8} 件</span>}
          </div>
        )}
        {result && result.others.length > 0 && <div className={h.explain}>ほかのページ・ファイルだけで変わった所：{result.others.map((o) => o.file).join('・')}（下のコードのタブで見られます）</div>}
        {[A, B].some((d) => d && (d.missing.length || d.damaged.length)) && <div className={h.lookWarn}>⚠ 見つからない・壊れている画像があります（{[...(A?.missing ?? []), ...(A?.damaged ?? []), ...(B?.missing ?? []), ...(B?.damaged ?? [])].slice(0, 3).join('、')}）。表示されない画像があります。</div>}
        <div className={h.explain}>
          番号を押すと、デザインの場所とコードの行を同時に示します。デザインの左の番号や、コードの番号を押しても同じ所に移ります。
          <br />N：次　Shift + N：前　C：コード　X：A と B の切り替え　Esc：比較を閉じる
        </div>
        <div className={m.panelHead} style={{ padding: '12px 4px 6px' }}>
          採用<span className="n">比べているものと同じものを採用します</span>
        </div>
        <div className={h.btnCol}>
          {A && <AdoptButtons head={head} data={A} side="a" />}
          {B && <AdoptButtons head={head} data={B} side="b" />}
        </div>
      </div>
    </div>
  );
}

// --- 比べるものを選ぶ ---

type PickKind = 'all' | 'work' | 'point' | 'backup';

function PickDialog({ head, side, cur, other, onPick, onClose }: { head: HistoryHead; side: 'a' | 'b'; cur: string; other: string; onPick: (r: string) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  const [fp, setFp] = useState('all');
  const [fk, setFk] = useState<PickKind>('all');
  const [at, setAt] = useState(-1);
  const listRef = useRef<HTMLDivElement>(null);
  const plans = head.plans.filter((p) => !p.archived);
  const groups = useMemo(() => {
    const ql = q.trim().toLowerCase();
    return plans
      .filter((pl) => fp === 'all' || fp === pl.id)
      .map((pl) => {
        const items: { ref: string; point: PointInfo | null }[] = [];
        const wref = pl.id === head.editingPlanId ? WORK : `work:${pl.id}`;
        if ((fk === 'all' || fk === 'work') && (!ql || `${pl.name} いまの作業`.toLowerCase().includes(ql)) && refAlive(wref)) items.push({ ref: wref, point: null });
        for (const p of head.points.filter((x) => x.planId === pl.id).sort((x, y) => y.createdAt - x.createdAt))
          if ((fk === 'all' || (fk === 'point' && p.kind === 'normal') || (fk === 'backup' && p.kind === 'backup')) && (!ql || `${p.name} ${p.memo} ${pl.name}`.toLowerCase().includes(ql))) items.push({ ref: p.id, point: p });
        return { pl, items };
      })
      .filter((g) => g.items.length);
  }, [q, fp, fk, head]);
  const flat = groups.flatMap((g) => g.items).filter((x) => x.ref !== other);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  useEffect(() => {
    if (at >= 0) listRef.current?.querySelector(`[data-pk="${CSS.escape(flat[at]?.ref ?? '')}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [at]);
  const L = side.toUpperCase();
  const O = side === 'a' ? 'B' : 'A';
  return (
    <div className={h.overlay} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        className={`${h.dialog} ${h.dialogWide}`}
        role="dialog"
        aria-modal="true"
        aria-label={`比べるもの ${L} を選ぶ`}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setAt((x) => Math.max(0, Math.min(flat.length - 1, x + (e.key === 'ArrowDown' ? 1 : -1))));
          } else if (e.key === 'Enter' && at >= 0 && flat[at]) {
            e.preventDefault();
            onPick(flat[at].ref);
          }
        }}
      >
        <h2>比べるもの {L} を選ぶ</h2>
        <p className={h.dialogLead}>いまの作業と記録から選べます。比べても制作物は変わりません。</p>
        <label className={m.field}>
          <input type="search" value={q} onChange={(e) => (setQ(e.target.value), setAt(-1))} placeholder="名前・メモ・案の名前で探す" aria-label="探す" autoFocus />
        </label>
        <div className={h.pkRow}>
          <span className={h.muted}>制作案</span>
          <div className={m.seg} role="group" aria-label="制作案">
            {[{ id: 'all', name: 'すべて' }, ...plans].map((p) => (
              <button key={p.id} type="button" aria-pressed={fp === p.id} onClick={() => (setFp(p.id), setAt(-1))}>
                {p.name}
              </button>
            ))}
          </div>
        </div>
        <div className={h.pkRow}>
          <span className={h.muted}>種類</span>
          <div className={m.seg} role="group" aria-label="種類">
            {(
              [
                ['all', 'すべて'],
                ['work', 'いまの作業'],
                ['point', '記録'],
                ['backup', '戻す前の記録'],
              ] as const
            ).map(([k, n]) => (
              <button key={k} type="button" aria-pressed={fk === k} onClick={() => (setFk(k), setAt(-1))}>
                {n}
              </button>
            ))}
          </div>
        </div>
        <div className={h.pkList} role="listbox" aria-label="比べるものの候補" ref={listRef}>
          {groups.map((g) => (
            <div key={g.pl.id}>
              <div className={h.pkG}>
                <span className={h.dot} style={{ background: planColor(head, g.pl.id) }} /> {g.pl.name}
                {head.mainPlanId === g.pl.id && (
                  <span className={`${h.tag} ${h.main}`}>
                    <Icon path={HICON.star} size={10} /> メイン
                  </span>
                )}
                {head.editingPlanId === g.pl.id && <span className={`${h.tag} ${h.editing}`}>編集中</span>}
              </div>
              {g.items.map((it) => {
                const isCur = it.ref === cur;
                const isOther = it.ref === other;
                const focus = flat[at]?.ref === it.ref;
                return (
                  <button key={it.ref} type="button" className={h.pk} role="option" aria-selected={isCur} data-pk={it.ref} data-focus={focus || undefined} disabled={isOther} onClick={() => onPick(it.ref)}>
                    <span className={h.pkThumb}>{refThumb(head, it.ref)}</span>
                    <span>
                      <b>
                        {it.point ? <Icon path={it.point.kind === 'backup' ? ICON.shield : HICON.flag} size={12} /> : <Icon path={HICON.pencil} size={12} />} {it.point ? it.point.name : 'いまの作業'}
                      </b>
                      <br />
                      <span className={h.muted}>
                        {it.point ? longDate(it.point.createdAt) : it.ref === WORK ? '編集中・自動保存' : `自動保存・${shortDate(g.pl.workUpdatedAt)}`}
                        {it.point?.memo ? `・${it.point.memo}` : ''}
                      </span>
                    </span>
                    <span>
                      {isCur ? <span className={`${h.tag} ${h.editing}`}>いまの {L}</span> : isOther ? <span className={`${h.tag} ${h.ro}`}>{O} で表示中</span> : it.point?.kind === 'backup' ? <span className={`${h.tag} ${h.ro}`}>戻す前の記録</span> : null}
                    </span>
                  </button>
                );
              })}
            </div>
          ))}
          {!groups.length && <p className={h.muted} style={{ padding: 12 }}>見つかりません。探す言葉や絞り込みを変えてください</p>}
        </div>
        <div className={h.dialogFoot}>
          <span className={h.muted} style={{ marginRight: 'auto' }}>
            ↑↓ で選び、Enter で決定
          </span>
          <button type="button" className={s.btn} onClick={onClose}>
            やめる
          </button>
        </div>
      </div>
    </div>
  );
}
