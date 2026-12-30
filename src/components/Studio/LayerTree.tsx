// レイヤー（ページの要素の入れ子）。左のパネルと、コードの下・横のピン留めで共通に使う
import { useEffect, useMemo, useRef, useState } from 'react';
import { FREE_CLASS } from '../../doc/free';
import { isWrapNode } from '../../doc/freeGrid';
import { classList, TAG_LABEL, type HNode } from '../../doc/html';
import { pageDoc, useStudio } from '../../store/studio';
import { moveElement } from './actions';
import { friendly } from './words';
import s from './Studio.module.css';

const SKIP = new Set(['script', 'style', 'template', 'noscript']);
const CONTAINER = new Set(['body', 'main', 'section', 'div', 'header', 'footer', 'nav', 'article', 'aside', 'ul', 'ol', 'form', 'figure', 'li']);

function matches(n: HNode, q: string): boolean {
  const t = q.toLowerCase();
  return n.tag.includes(t) || (n.attrs.class ?? '').toLowerCase().includes(t) || (n.attrs.id ?? '').toLowerCase().includes(t) || n.text.toLowerCase().includes(t) || friendly(n).includes(q) || (TAG_LABEL[n.tag] ?? '').includes(q);
}

// 自由配置のエリアの中で PageEdit が作る列の入れ物（div.pe-col）。選べないように、一覧には出さず、中の要素を同じ段に出す
const isWrap = (n: HNode) => isWrapNode(n) && !!n.parent && classList(n.parent).includes(FREE_CLASS);
const kidsOf = (n: HNode): HNode[] => n.children.filter((c) => !SKIP.has(c.tag)).flatMap((c) => (isWrap(c) ? kidsOf(c) : [c]));

// 行に添える説明（aria-label、なければ文字の先頭）
function hintOf(n: HNode): string {
  if (n.attrs['aria-label']) return n.attrs['aria-label'];
  if (n.tag === 'img') return n.attrs.alt ? `画像：${n.attrs.alt}` : '画像';
  return n.text.slice(0, 18);
}

export function LayerTree({ query = '', onPick }: { query?: string; onPick?: () => void }) {
  const doc = useStudio((st) => (st.project ? pageDoc(st) : null));
  const selected = useStudio((st) => st.selected);
  const codeOpen = useStudio((st) => st.codeOpen); // コードを開いているときだけ、タグとクラスの名前を出す
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [drop, setDrop] = useState<{ path: string; at: 'before' | 'after' | 'inside' } | null>(null);

  // 選んだ要素が見えるように、親を開く
  useEffect(() => {
    if (!selected.length) return;
    setClosed((c) => {
      const next = new Set(c);
      let changed = false;
      for (const p of selected) {
        const parts = p.split('.');
        for (let i = 1; i < parts.length; i++) {
          const a = parts.slice(0, i).join('.');
          if (next.delete(a)) changed = true;
        }
      }
      return changed ? next : c;
    });
  }, [selected]);

  // 選んだ要素の行が見えるようにスクロールする
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const row = listRef.current?.querySelector('[aria-selected="true"]');
    row?.scrollIntoView({ block: 'nearest' });
  }, [selected, closed]);

  // 検索に合う要素と、その親
  const visible = useMemo(() => {
    if (!doc || !query.trim()) return null;
    const set = new Set<string>();
    for (const n of doc.all) {
      if (isWrap(n) || !matches(n, query.trim())) continue;
      for (let p: HNode | null = n; p; p = p.parent) set.add(p.path);
    }
    return set;
  }, [doc, query]);

  if (!doc?.body) return <p className={s.empty}>このページには &lt;body&gt; がありません。</p>;
  if (visible && !visible.size) return <p className={s.empty}>「{query}」に合うものはありません。</p>;

  const st = useStudio.getState;
  const pick = (n: HNode, e: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }) => {
    const sel = st().selected;
    if (e.shiftKey || e.ctrlKey || e.metaKey) st().select(sel.includes(n.path) ? sel.filter((x) => x !== n.path) : [...sel, n.path]);
    else st().select([n.path]);
    onPick?.();
  };

  const row = (n: HNode, depth: number): React.ReactNode => {
    if (SKIP.has(n.tag) || (visible && !visible.has(n.path))) return null;
    const kids = kidsOf(n);
    const open = !closed.has(n.path) || !!visible;
    const cls = classList(n);
    const toggle = (e: React.MouseEvent) => {
      e.stopPropagation();
      setClosed((c) => {
        const next = new Set(c);
        if (next.has(n.path)) next.delete(n.path);
        else next.add(n.path);
        return next;
      });
    };
    return (
      <li key={n.path}>
        <div
          className={s.treeRow}
          style={{ paddingLeft: 4 + depth * 14 }}
          role="treeitem"
          aria-selected={selected.includes(n.path)}
          tabIndex={n.path === doc?.body?.path || selected.includes(n.path) ? 0 : -1}
          onKeyDown={(e) => {
            // キーボード：↑↓で行を移り、Enter（またはスペース）で選ぶ
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              pick(n, e);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[role="treeitem"]') ?? [])];
              rows[rows.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
            }
          }}
          data-drop={drop?.path === n.path ? drop.at : undefined}
          title={`${TAG_LABEL[n.tag] ?? n.tag}${n.implied ? '（コードには書かれていません）' : ''}`}
          draggable={!n.implied && n.tag !== 'body'}
          onClick={(e) => pick(n, e)}
          onMouseEnter={() => st().setHover(n.path)}
          onMouseLeave={() => st().setHover(null)}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/x-pe-path', n.path);
            e.dataTransfer.effectAllowed = 'move';
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes('text/x-pe-path')) return;
            e.preventDefault();
            const r = e.currentTarget.getBoundingClientRect();
            const y = (e.clientY - r.top) / r.height;
            const at = n.tag === 'body' || (CONTAINER.has(n.tag) && y > 0.3 && y < 0.7) ? 'inside' : y < 0.5 ? 'before' : 'after';
            setDrop({ path: n.path, at });
          }}
          onDragLeave={() => setDrop(null)}
          onDrop={(e) => {
            e.preventDefault();
            const from = e.dataTransfer.getData('text/x-pe-path');
            const d = drop;
            setDrop(null);
            if (!from || !d) return;
            if (d.at === 'inside') moveElement(from, n.path, n.children.length);
            else if (n.parent) moveElement(from, n.parent.path, n.parent.children.indexOf(n) + (d.at === 'after' ? 1 : 0));
          }}
        >
          <button type="button" className={s.twisty} onClick={toggle} tabIndex={-1} aria-label={open ? '閉じる' : '開く'} style={{ visibility: kids.length ? 'visible' : 'hidden' }}>
            {open ? '▾' : '▸'}
          </button>
          {codeOpen ? (
            <>
              <span>{n.tag}</span>
              {n.attrs.id && <span className={s.cls}>#{n.attrs.id}</span>}
              {cls.length > 0 && <span className={s.cls}>.{cls.join('.')}</span>}
            </>
          ) : (
            <span>{friendly(n)}</span>
          )}
          <span className={s.hint}>{hintOf(n)}</span>
        </div>
        {open && kids.length > 0 && <ul className={s.tree}>{kids.map((c) => row(c, depth + 1))}</ul>}
      </li>
    );
  };

  return (
    <ul ref={listRef} className={s.tree} role="tree" aria-label="中身の一覧">
      {row(doc.body, 0)}
    </ul>
  );
}
