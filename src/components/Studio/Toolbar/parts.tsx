// 上部固定ツールバーの部品：ボタン（アイコンの下に名前）・開くメニュー・入りきらない操作を「その他」に回す並び
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import { toast } from '../../common/Toast';
import { fitItems } from './toolbarModel';
import t from './Toolbar.module.css';

// ツールバーのアイコン（16 × 16 の線画）
export const TB_ICON = {
  select: '<path d="m4 2 9 5-4 1.2L7 13z"/>',
  text: '<path d="M3.5 4V2.5h9V4M8 2.5v11M6 13.5h4"/>',
  heading: '<path d="M4 3v10M12 3v10M4 8h8"/>',
  image: '<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="6.5" r="1.1"/><path d="m14 11-3.5-3.5L4.5 13"/>',
  button: '<rect x="1.5" y="4.5" width="13" height="7" rx="3.5"/>',
  shape: '<rect x="2.5" y="3" width="11" height="10" rx="1.5"/>',
  section: '<rect x="2" y="2.5" width="12" height="5" rx="1"/><path d="M8 9.5v4.5M5.8 11.8h4.4"/>',
  align: '<path d="M2.5 2v12"/><rect x="4.5" y="4" width="8" height="3" rx=".7"/><rect x="4.5" y="9" width="5" height="3" rx=".7"/>',
  dist: '<rect x="1.5" y="5" width="3" height="6" rx=".6"/><rect x="6.5" y="5" width="3" height="6" rx=".6"/><rect x="11.5" y="5" width="3" height="6" rx=".6"/>',
  z: '<rect x="2" y="2" width="8" height="8" rx="1"/><rect x="6" y="6" width="8" height="8" rx="1" fill="var(--t-bg-fff)"/>',
  detail: '<path d="M2 4h7M12 4h2M2 8h3M8 8h6M2 12h8M13 12h1"/><circle cx="10.5" cy="4" r="1.4"/><circle cx="6.5" cy="8" r="1.4"/><circle cx="11.5" cy="12" r="1.4"/>',
  edit: '<path d="M3 13h3L13.5 5.5l-3-3L3 10z"/>',
  bold: '<path d="M4.5 3h4.2a2.4 2.4 0 0 1 0 4.8H4.5zM4.5 7.8h4.8a2.6 2.6 0 0 1 0 5.2H4.5z"/>',
  left: '<path d="M2.5 4h11M2.5 7h7M2.5 10h11M2.5 13h7"/>',
  center: '<path d="M2.5 4h11M4.5 7h7M2.5 10h11M4.5 13h7"/>',
  right: '<path d="M2.5 4h11M6.5 7h7M2.5 10h11M6.5 13h7"/>',
  color: '<path d="M4 13 8 3l4 10M5.4 9.5h5.2"/>',
  link: '<path d="M7 9a2.8 2.8 0 0 0 4 0l2-2a2.8 2.8 0 0 0-4-4l-.6.6M9 7a2.8 2.8 0 0 0-4 0l-2 2a2.8 2.8 0 0 0 4 4l.6-.6"/>',
  crop: '<path d="M4.5 1.5v10h10M1.5 4.5h10v10"/>',
  alt: '<path d="M3 5V3h10v2M6 13h4M8 3v10"/>',
  bg: '<rect x="2" y="2" width="12" height="12" rx="1.5"/><path d="m2 10.5 3.5-3.5 3.5 3.5 2-2 3 3"/>',
  height: '<path d="M8 2v12M5.5 4.5 8 2l2.5 2.5M5.5 11.5 8 14l2.5-2.5"/>',
  done: '<path d="m3.5 8.5 3 3 6-7"/>',
  cancel: '<path d="m4.5 4.5 7 7M11.5 4.5l-7 7"/>',
  size: '<path d="M2 12.5 5.5 3.5l3.5 9M3.3 9.5h4.4M10 12.5l2.25-6 2.25 6M10.8 10.6h2.9"/>',
  more: '<circle cx="3.5" cy="8" r=".9"/><circle cx="8" cy="8" r=".9"/><circle cx="12.5" cy="8" r=".9"/>',
  test: '<path d="M5 3v10l8-5z"/>',
  ratio: '<rect x="2" y="4" width="12" height="8" rx="1"/><path d="M5 4v8M11 4v8" stroke-dasharray="1.5 1.5"/>',
  device: '<rect x="1.5" y="3" width="9" height="7" rx="1"/><rect x="11" y="5" width="3.5" height="7" rx=".8"/><path d="M4 13h4"/>',
};

function Svg({ d }: { d: string }) {
  return <svg width={16} height={16} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" dangerouslySetInnerHTML={{ __html: d }} />;
}

export interface TbProps {
  icon: string;
  label: string;
  onClick?: () => void;
  off?: string | null; // 使えない理由（灰色にして、マウスを載せると出す）
  pressed?: boolean;
  title?: string;
  iconOnly?: boolean;
  primary?: boolean;
  danger?: boolean;
  id?: string;
}

// 使えないときも隠さず、押せる形のまま灰色にする（UX-03）。マウスを乗せる・キーで選ぶと理由が出て、押すと理由を知らせる
const offClick = (label: string, off: string) => toast.info(`「${label}」：${off}`);

// アイコンの下に名前のボタン。押してもフォーカスを取らない（文字の選択・編集を保つ）
export function TbBtn({ icon, label, onClick, off, pressed, title, iconOnly, primary, danger, id }: TbProps) {
  return (
    <button
      type="button"
      id={id}
      className={`${t.tb} ${iconOnly ? t.icon : ''} ${primary ? t.primary : ''} ${danger ? t.danger : ''}`}
      aria-disabled={!!off || undefined}
      data-off={off ?? undefined}
      aria-pressed={pressed}
      aria-label={label}
      title={title ?? label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={off ? () => offClick(label, off) : onClick}
    >
      <Svg d={icon} />
      {!iconOnly && <span>{label}</span>}
    </button>
  );
}

// 開いているメニュー（1 つだけ）。選ぶものが変わったら閉じる
export const useTbMenu = create<{ open: string | null; set(open: string | null): void }>()((set) => ({ open: null, set: (open) => set({ open }) }));

// 開くメニューのボタン。中身はツールバーの下に開き、画面の外に出さない
// bare：アイコンなしの小さなボタン（文字サイズの候補など）。extra：アイコンの下に添えるもの（今の文字色など）
export function TbMenu({ id, icon, label, title, off, pressed, children, wide, bare, extra }: { id: string; icon: string; label: string; title?: string; off?: string | null; pressed?: boolean; wide?: boolean; bare?: boolean; extra?: React.ReactNode; children: (close: () => void) => React.ReactNode }) {
  const open = useTbMenu((s) => s.open === id);
  const set = useTbMenu((s) => s.set);
  const btn = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const close = () => set(null);
  useLayoutEffect(() => {
    if (!open || !btn.current || !panel.current) return setPos(null);
    const r = btn.current.getBoundingClientRect();
    const w = panel.current.offsetWidth;
    const h = panel.current.offsetHeight;
    const left = Math.max(6, Math.min(r.left, window.innerWidth - w - 6));
    const top = Math.max(6, Math.min(r.bottom + 4, window.innerHeight - h - 6));
    if (!pos || pos.left !== left || pos.top !== top) setPos({ left, top });
  });
  useEffect(() => {
    if (!open) return;
    const outside = (e: PointerEvent) => {
      const n = e.target as Node;
      if (!panel.current?.contains(n) && !btn.current?.contains(n)) set(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      set(null);
    };
    // キャンバス（iframe）を押したときも閉じる（メニューの中の入力欄・色を選ぶ画面を使っているときは閉じない）
    const blur = () => {
      if (!panel.current?.contains(document.activeElement)) set(null);
    };
    window.addEventListener('pointerdown', outside, true);
    window.addEventListener('keydown', esc, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('keydown', esc, true);
      window.removeEventListener('blur', blur);
    };
  }, [open, set]);
  return (
    <>
      <button
        ref={btn}
        type="button"
        className={bare ? t.bare : t.tb}
        aria-disabled={!!off || undefined}
        data-off={off ?? undefined}
        aria-expanded={open}
        aria-pressed={pressed}
        aria-label={label}
        title={title ?? label}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => (off ? offClick(label, off) : set(open ? null : id))}
      >
        {!bare && <Svg d={icon} />}
        {extra}
        <span>
          {label}
          <span className={t.caret}>▾</span>
        </span>
      </button>
      {open && (
        <div ref={panel} className={`${t.menu} ${wide ? t.wide : ''}`} role="menu" aria-label={label} style={pos ?? { visibility: 'hidden', left: 0, top: 0 }} onMouseDown={(e) => {
          if (!(e.target as Element).closest('input')) e.preventDefault();
        }}>
          {children(close)}
        </div>
      )}
    </>
  );
}

// メニューの 1 行
export function MenuItem({ label, onClick, off, note, pressed }: { label: string; onClick(): void; off?: string | null; note?: string; pressed?: boolean }) {
  return (
    <button type="button" role="menuitem" className={t.item} aria-disabled={!!off || undefined} data-off={off ?? undefined} aria-pressed={pressed} onClick={off ? () => offClick(label, off) : onClick}>
      <span>{label}</span>
      {(note || off) && <small>{off ?? note}</small>}
    </button>
  );
}

export interface CtxItem {
  key: string;
  pr: number; // 0：いつも出す。大きいほど先に「その他」へ回す
  el: React.ReactNode;
  more?: (close: () => void) => React.ReactNode; // 「その他」に回したときの中身（ない操作は回さない）
  shrink?: boolean; // 縮む説明文。幅が足りないときは「…」で切り、ボタンを「その他」へ回す理由にしない
}

const SHRINK_MIN = 60; // 縮む説明文に残す幅

// 種類ごとの操作の並び。入りきらないものを「その他」へ回す（高さは変えない）
export function CtxRow({ items, sig }: { items: CtxItem[]; sig: string }) {
  const zone = useRef<HTMLDivElement>(null);
  const widths = useRef(new Map<string, number>());
  const [fit, setFit] = useState<{ sig: string; hidden: string[] }>({ sig: '', hidden: [] });
  const [tick, setTick] = useState(0);
  const hidden = fit.sig === sig ? fit.hidden : [];
  useLayoutEffect(() => {
    const z = zone.current;
    if (!z) return;
    for (const c of z.querySelectorAll<HTMLElement>('[data-key]')) widths.current.set(c.dataset.key!, c.offsetWidth + 2);
    const list = items.filter((x) => x.more || x.pr === 0).map((x) => ({ key: x.key, w: x.shrink ? SHRINK_MIN : widths.current.get(x.key) ?? 0, pr: x.more ? x.pr : 0 }));
    const fixed = items.filter((x) => !x.more && x.pr !== 0).reduce((a, x) => a + (widths.current.get(x.key) ?? 0), 0);
    const next = fitItems(list, z.clientWidth - fixed - 4, 56);
    if (fit.sig !== sig || next.join() !== fit.hidden.join()) setFit({ sig, hidden: next });
  }, [sig, tick, items, fit]);
  useEffect(() => {
    const z = zone.current;
    if (!z) return;
    const ro = new ResizeObserver(() => setTick((n) => n + 1));
    ro.observe(z);
    return () => ro.disconnect();
  }, []);
  const moved = items.filter((x) => hidden.includes(x.key));
  return (
    <div ref={zone} className={t.zone}>
      {items.filter((x) => !hidden.includes(x.key)).map((x) => (
        <span key={x.key} data-key={x.key} className={t.cell}>
          {x.el}
        </span>
      ))}
      {moved.length > 0 && (
        <span className={`${t.cell} ${t.moreCell}`}>
          <TbMenu id="more" icon={TB_ICON.more} label="その他" title="入りきらない操作">
            {(close) => moved.map((x) => <div key={x.key}>{x.more!(close)}</div>)}
          </TbMenu>
        </span>
      )}
    </div>
  );
}
