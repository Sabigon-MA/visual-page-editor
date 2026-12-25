// History の縮小表示（いまの作業・保存地点）と、小さな部品
import { useEffect, useMemo, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { renderPage } from '../../../doc/render';
import { pageList } from '../../../doc/types';
import type { HistoryHead, PlanInfo, PointInfo } from '../../../history/types';
import { useStudio } from '../../../store/studio';
import { useHistoryView } from '../../../store/historyView';
import { pointAssetUrl, usePointView, useWorkView, type PointView } from './pointData';
import h from './History.module.css';

export const HICON = {
  flag: '<path d="M4 14V2.5M4 3h7.5l-1.6 3 1.6 3H4"/>',
  eye: '<path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z"/><circle cx="8" cy="8" r="2"/>',
  lock: '<rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2"/>',
  star: '<path d="M8 2l1.8 3.7 4 .6-2.9 2.8.7 4L8 11.2 4.4 13.1l.7-4L2.2 6.3l4-.6z"/>',
  pencil: '<path d="M11 2.5l2.5 2.5L6 12.5 3 13l.5-3z"/>',
  compare: '<rect x="2" y="3" width="5" height="10" rx="1"/><rect x="9" y="3" width="5" height="10" rx="1"/>',
  branch: '<circle cx="4.5" cy="3.5" r="1.5"/><circle cx="4.5" cy="12.5" r="1.5"/><circle cx="11.5" cy="5.5" r="1.5"/><path d="M4.5 5v6M11.5 7c0 3-7 2-7 4"/>',
  restore: '<path d="M3 8a5 5 0 1 0 1.5-3.5M3 2.5V5h2.5"/>',
  map: '<circle cx="3.5" cy="4" r="1.5"/><circle cx="12.5" cy="4" r="1.5"/><circle cx="8" cy="12" r="1.5"/><path d="M5 4h6M4.5 5.3l2.6 5.4M11.5 5.3l-2.6 5.4"/>',
  list: '<path d="M5 4h9M5 8h9M5 12h9M2 4h.5M2 8h.5M2 12h.5"/>',
  panelLeft: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M6 2.5v11"/>',
  panelRight: '<rect x="2" y="2.5" width="12" height="11" rx="1.5"/><path d="M10 2.5v11"/>',
};

// 案の色（案を作った順。色だけに頼らず、名前と印も必ず一緒に出す）
const PLAN_COLORS = ['#2f7f86', '#c2410c', '#7c3aed', '#0f766e', '#b45309', '#be185d', '#1d4ed8', '#4d7c0f'];
export const planColor = (head: HistoryHead | null, planId: string | undefined) => PLAN_COLORS[Math.max(0, head?.plans.findIndex((p) => p.id === planId) ?? 0) % PLAN_COLORS.length];

const pad = (n: number) => String(n).padStart(2, '0');
export const shortDate = (t: number) => {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const longDate = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// ページを縮めて見せる枠（中は操作できない）
export function Frame({ html, width = 1280 }: { html: string; width?: number }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!box) return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setSize({ w: box.clientWidth, h: box.clientHeight }));
    });
    ro.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [box]);
  const z = size.w ? size.w / width : 0;
  return (
    <div className={h.frame} ref={setBox}>
      {z > 0 && <iframe title="" tabIndex={-1} aria-hidden sandbox="allow-same-origin" srcDoc={html} style={{ width, height: size.h / z, transform: `scale(${z})` }} />}
    </div>
  );
}

// いまの作業（画面の最新）の縮小表示
export function WorkThumb({ page }: { page?: string }) {
  const project = useStudio((s) => s.project);
  const html = useMemo(() => {
    if (!project) return '';
    const pg = page && project.files[page] !== undefined ? page : pageList(project)[0];
    return pg ? renderPage(project.files, pg, { mode: 'thumb', inert: true, assetUrl: assetUrlFor(project.assets, editScope(project.id)) }).html : '';
  }, [project, page]);
  return <Frame html={html} />;
}

function ViewThumb({ view, page }: { view: PointView | null; page: string | undefined }) {
  const html = useMemo(() => {
    if (!view?.ok) return '';
    const pg = page && view.project.files[page] !== undefined ? page : pageList(view.project)[0];
    return pg ? renderPage(view.project.files, pg, { mode: 'thumb', inert: true, assetUrl: pointAssetUrl(view.state) }).html : '';
  }, [view, page]);
  if (!view) return <div className={h.frameMsg}>読み込み中…</div>;
  if (!view.ok) return <div className={h.frameMsg}>⚠ {view.reason}</div>;
  return <Frame html={html} />;
}

// 画面（スクロールの枠）に近づいたか。一度近づいたら、そのまま（地点が多いときに、見えていない縮小表示を読まない・描かない。段階 6-7・DH-14）
const SEEN_BOX: React.CSSProperties = { position: 'absolute', inset: 0 };
function useSeen(): [(el: HTMLDivElement | null) => void, boolean] {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (!el || seen) return;
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        setSeen(true);
        io.disconnect();
      }
    }, { rootMargin: '300px' });
    io.observe(el);
    return () => io.disconnect();
  }, [el, seen]);
  return [setEl, seen];
}

// 保存地点の縮小表示（画面に近づいたときに読む）
export function PointThumb({ projectId, info }: { projectId: string; info: PointInfo }) {
  const [ref, seen] = useSeen();
  const view = usePointView(projectId, seen ? info : null);
  return (
    <div ref={ref} style={SEEN_BOX}>
      <ViewThumb view={view} page={info.page} />
    </div>
  );
}

// 編集中ではない案のいまの作業の縮小表示
export function PlanWorkThumb({ projectId, plan, page }: { projectId: string; plan: PlanInfo; page?: string }) {
  const [ref, seen] = useSeen();
  const view = useWorkView(projectId, seen ? plan : null);
  // ほかのタブで編集中の案（その作業は、このタブでは読めない）
  const other = useHistoryView((x) => x.staleId === plan.id);
  if (other) return <div className={h.frameMsg}>ほかのタブで編集中の案です。最新を開き直すと見られます</div>;
  return (
    <div ref={ref} style={SEEN_BOX}>
      <ViewThumb view={view} page={page} />
    </div>
  );
}
