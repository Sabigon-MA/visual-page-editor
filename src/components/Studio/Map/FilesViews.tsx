// Files の左（フォルダの木と絞り込み）と中央（選んだファイルを中心に、参照元・参照先の 3 列）。見るだけで、何も書き換えない
import { useLayoutEffect, useRef, useState } from 'react';
import { isBroken, isUnknown, reasonOf, shownName, STATUS_TEXT, TYPE_LABEL, TYPE_MARK, type FileNode, type FileType } from '../../../doc/files';
import { useFileView, type FileFilter } from '../../../store/fileView';
import { useMapView } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { STATUS_LABEL } from '../../../doc/assetRefs';
import { currentScan, statusOf } from '../assetScan';
import { goBack, pageName, selectFile, showRef, visibleFiles, type FilesModel } from './filesModel';
import s from '../Studio.module.css';
import m from './Map.module.css';
import x from './Files.module.css';

const fv = () => useFileView.getState();

export function TypeMark({ type }: { type: FileType }) {
  return (
    <span className={`${x.mark} ${x[`t_${type}`]}`} title={TYPE_LABEL[type]} aria-hidden>
      {TYPE_MARK[type]}
    </span>
  );
}

// 参照されていないファイルの呼び方。ページ（HTML）は「未使用」と呼ばず「他ページからのリンクなし」。
// 画像などの素材は素材トレイと同じ言葉（履歴で使用・改名前の名前）にそろえる
export function unusedWord(node: FileNode, short = false): string {
  if (node.type === 'html') return short ? 'リンクなし' : '他ページからのリンクなし';
  if (node.asset) {
    const scan = currentScan();
    const st = scan ? statusOf(node.path, scan) : 'unused';
    if (st === 'history' || st === 'retired') return short ? (st === 'history' ? '履歴' : '改名前') : STATUS_LABEL[st];
  }
  return '未使用';
}

// 状態の札（色だけに頼らず、記号と文字を添える）
export function StatusBadge({ node, short = false }: { node: FileNode; short?: boolean }) {
  if (node.status === 'missing') return <span className={`${x.badge} ${x.b_missing}`} title={reasonOf(node)} aria-label="見つかりません">⚠{short ? '' : ' 見つかりません'}</span>;
  if (node.status === 'unknown') return <span className={`${x.badge} ${x.b_unknown}`} title={reasonOf(node)}>?{short ? '' : ' 参照不明'}</span>;
  if (node.status === 'unused') return <span className={`${x.badge} ${x.b_unused}`} title={reasonOf(node)}>{unusedWord(node, short)}</span>;
  if (short) {
    if (node.brokenOut) return <span className={`${x.badge} ${x.b_missing}`} title={reasonOf(node)}>⚠ {node.brokenOut}</span>;
    if (node.dynamic.length) return <span className={`${x.badge} ${x.b_unknown}`} title="確定できない読み込みがあります（JavaScript）">?</span>;
    return null;
  }
  return <span className={`${x.badge} ${x.b_used}`}>{STATUS_TEXT.used}</span>;
}

const FILTERS: [FileFilter, string, string][] = [
  ['all', 'すべて', ''],
  ['missing', '参照切れ', '見つからないファイルと、見つからないファイルを読んでいるファイル'],
  ['unknown', '参照不明', '確かめられない読み込み（JavaScript など）があるもの。未使用とは分けています'],
  ['unused', '未使用・リンクなし', 'どのファイルからも参照されていないファイルと、ほかのページからリンクされていないページ（自動では消しません）'],
];

const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export function FileTree({ model }: { model: FilesModel }) {
  const v = useFileView();
  const q = useMapView((y) => y.q);
  const list = visibleFiles(model, v, q);
  const c = model.data.counts;
  const groups = new Map<string, FileNode[]>();
  for (const n of list) groups.set(dirOf(n.path), [...(groups.get(dirOf(n.path)) ?? []), n]);
  const dirs = [...groups.keys()].sort((a, b) => (a === '' ? -1 : b === '' ? 1 : a.localeCompare(b)));
  const types = (['html', 'css', 'js', 'image', 'other'] as const).filter((t) => c[t] > 0);
  const toggle = (d: string) => fv().patch({ closed: v.closed.includes(d) ? v.closed.filter((y) => y !== d) : [...v.closed, d] });
  const count = (k: FileFilter) => (k === 'missing' ? c.missing : k === 'unknown' ? c.unknown : k === 'unused' ? c.unused : null);
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="ファイル">
      <div className={m.panelHead}>
        ファイル <span className={m.n}>{c.all}</span>
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ left: false })} title="閉じる（[）" aria-label="ファイルの一覧を閉じる">
          ×
        </button>
      </div>
      <div className={x.filters}>
        <div className={x.chips} role="group" aria-label="使用状況で絞り込む">
          {FILTERS.map(([k, t, tip]) => (
            <button key={k} type="button" aria-pressed={v.filter === k} onClick={() => fv().patch({ filter: k })} title={tip || undefined}>
              {t} {count(k) !== null && <b className={k === 'missing' && c.missing ? x.warnNum : k === 'unknown' && c.unknown ? x.unkNum : undefined}>{count(k)}</b>}
            </button>
          ))}
        </div>
        <select value={v.type} onChange={(e) => fv().patch({ type: e.target.value as FileType | 'all' })} aria-label="種類で絞り込む" className={x.select}>
          <option value="all">すべての種類</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {TYPE_LABEL[t]}（{c[t]}）
            </option>
          ))}
        </select>
      </div>
      <div
        className={m.panelBody}
        role="tree"
        aria-label="フォルダとファイル（フォルダの行で ← たたむ・→ ひらく）"
        onKeyDown={(e) => {
          // フォルダの行にフォーカスがあるときだけ、← → で開閉する（ファイルの行では ← → は前・次の使用箇所のまま）
          const d = (e.target as HTMLElement).dataset?.dir;
          if (d === undefined || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
          e.preventDefault();
          e.stopPropagation();
          const isOpen = !v.closed.includes(d);
          if ((e.key === 'ArrowLeft') === isOpen) toggle(d);
        }}
      >
        {dirs.map((d) => {
          const open = !!q || !v.closed.includes(d);
          const items = groups.get(d)!;
          return (
            <div key={d || '/'} role="group">
              {d && (
                <button type="button" className={m.groupRow} onClick={() => toggle(d)} aria-expanded={open} title={open ? 'たたむ（←）' : 'ひらく（→）'} data-dir={d}>
                  <span className={m.twisty}>{open ? '▼' : '▶'}</span>
                  {d}
                  <span className={m.n} style={{ fontWeight: 400, color: 'var(--s-text3)' }}>
                    {items.length}
                  </span>
                </button>
              )}
              {open &&
                items.map((n) => (
                  <button
                    key={n.path}
                    type="button"
                    role="treeitem"
                    className={`${m.row} ${d ? '' : m.top} ${x.treeRow}`}
                    aria-selected={v.sel === n.path}
                    onClick={() => selectFile(n.path)}
                    title={`${n.path}\n${reasonOf(n)}`}
                    data-file={n.path}
                  >
                    <TypeMark type={n.type} />
                    <span className={`${m.name} ${n.exists ? '' : x.gone}`}>{n.name}</span>
                    <StatusBadge node={n} short />
                  </button>
                ))}
            </div>
          );
        })}
        {!list.length && <div className={m.hint}>{q ? `「${q}」に合うファイルはありません` : '条件に合うファイルはありません'}</div>}
      </div>
      <div className={m.panelFoot}>
        <span>表示 {list.length}</span>
        <span>ファイル {c.all}</span>
        {c.missing > 0 && <span className={s.warnText}>参照切れ {c.missing}</span>}
      </div>
    </aside>
  );
}

// 中央
export function FilesCenter({ model }: { model: FilesModel }) {
  const sel = useFileView((y) => y.sel);
  const node = sel ? model.data.byPath.get(sel) ?? null : null;
  return <div className={x.wrap}>{node ? <Relations model={model} node={node} /> : <Overview model={model} />}</div>;
}

// 何も選んでいないとき：種類の数と、確かめたいファイル（参照切れ・参照不明・未使用）
function Overview({ model }: { model: FilesModel }) {
  const d = model.data;
  const box = (title: string, cls: string, list: FileNode[], empty: string, as?: 'unknown') => (
    <div className={x.box}>
      <div className={`${x.boxHead} ${cls}`}>
        {title} {list.length}
      </div>
      {list.slice(0, 8).map((n) => (
        <button key={n.path} type="button" className={x.boxRow} onClick={() => selectFile(n.path)}>
          <span className={x.boxName}>
            <TypeMark type={n.type} /> <span className={n.exists ? '' : x.gone}>{n.path}</span>
          </span>
          <span className={x.boxWhy}>{reasonOf(n, as)}</span>
        </button>
      ))}
      {list.length > 8 && <div className={m.hint}>ほか {list.length - 8} 件（左の絞り込みで見られます）</div>}
      {!list.length && <div className={m.hint}>{empty}</div>}
    </div>
  );
  return (
    <div className={x.scroll}>
      <div className={x.ovTitle}>ファイルを選ぶと、そのファイルを中心に、参照元と参照先を示します</div>
      <div className={m.hint} style={{ padding: 0 }}>
        左の一覧から選ぶか、名前で探してください（/）。図のカードをクリックすると、関係をたどれます。ここでは何も書き換えません。
      </div>
      <div className={x.typeCounts}>
        {(['html', 'css', 'js', 'image', 'other'] as const)
          .filter((t) => d.counts[t] > 0)
          .map((t) => (
            <span key={t}>
              <TypeMark type={t} /> {TYPE_LABEL[t]} <b>{d.counts[t]}</b>
            </span>
          ))}
      </div>
      <div className={x.boxes}>
        {box('参照切れ', x.warnNum, d.nodes.filter(isBroken).sort((a, b) => Number(a.exists) - Number(b.exists)), '見つからないファイルはありません')}
        {box('参照不明', x.unkNum, d.nodes.filter(isUnknown), '確かめられない読み込みはありません', 'unknown')}
        {box('未使用・リンクなし', '', d.nodes.filter((n) => n.status === 'unused'), '未使用のファイル・リンクのないページはありません')}
      </div>
      <UsageTable model={model} />
    </div>
  );
}

// 多くのファイルから使われている順の一覧（変えると影響が広いファイルが上に来る）。広い画面で、まとめの下を空けたままにしない
const USAGE_MAX = 15;
function UsageTable({ model }: { model: FilesModel }) {
  const rows = model.data.nodes
    .filter((n) => n.exists)
    .map((n) => ({
      n,
      by: new Set(n.refsIn.filter((r) => model.data.byPath.get(r.from)?.exists).map((r) => r.from)).size,
      pages: new Set([...n.pages, ...n.indirect.map((i) => i.page)]).size,
      out: new Set(n.refsOut.filter((r) => !r.missing).map((r) => r.to)).size,
    }))
    .sort((a, b) => b.by - a.by || b.pages - a.pages || a.n.path.localeCompare(b.n.path));
  if (!rows.length) return null;
  return (
    <section className={x.usage} aria-label="使われている数">
      <div className={x.usageHead}>
        <b>使われている数</b>
        <span className={m.hint} style={{ padding: 0 }}>
          多くのファイルから使われているものほど上に並びます。上のものを変えると、影響が広がります。押すと、そのファイルの関係を表示します
        </span>
      </div>
      <table className={x.usageTable}>
        <thead>
          <tr>
            <th>ファイル</th>
            <th>使っているファイル</th>
            <th>使っているページ</th>
            <th>読み込んでいるファイル</th>
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, USAGE_MAX).map(({ n, by, pages, out }) => (
            <tr key={n.path}>
              <td>
                <button type="button" className={x.usageName} onClick={() => selectFile(n.path)}>
                  <TypeMark type={n.type} /> {n.path}
                </button>
              </td>
              <td>{by}</td>
              <td>{n.type === 'html' ? '—' : pages}</td>
              <td>{out}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > USAGE_MAX && <div className={m.hint}>ほか {rows.length - USAGE_MAX} 件（左の一覧から選べます）</div>}
    </section>
  );
}

type Side = 'in' | 'out';
interface Card {
  key: string;
  file: string;
  side: Side;
  line: 'direct' | 'indirect' | 'unknown' | 'missing';
  refs: { id: string; line: number }[];
  note: string;
}

// 選んだファイルを中心にした 3 列。線は色に加えて実線・点線・破線で区別する
// 参照元・参照先のカードがこれより多いと、フォルダごとにまとめる（少ないときは今までどおり 1 つずつ）
const GROUP_MIN = 10;

function Relations({ model, node }: { model: FilesModel; node: FileNode }) {
  const back = useFileView((y) => y.back);
  const refId = useFileView((y) => y.ref);
  const area = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ d: string; kind: string; hot: boolean }[]>([]);
  // 参照元・参照先が多いときのフォルダごとのまとまり：開いたもの（中心のファイル・列・フォルダごと）と、まとめずに全部並べるか
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [flat, setFlat] = useState(false);
  const d = model.data;
  const prev = back[back.length - 1];

  const group = (list: { file: string; id: string; line: number }[], side: Side, line: Card['line'], note: (file: string, n: number) => string): Card[] => {
    const by = new Map<string, { id: string; line: number }[]>();
    for (const r of list) by.set(r.file, [...(by.get(r.file) ?? []), { id: r.id, line: r.line }]);
    return [...by].map(([file, refs]) => ({ key: `${side}:${line}:${file}`, file, side, line, refs, note: note(file, refs.length) }));
  };
  const live = node.refsIn.filter((r) => d.byPath.get(r.from)?.exists);
  const ins: Card[] = [
    ...group(live.map((r) => ({ file: r.from, id: r.id, line: r.line })), 'in', 'direct', (_f, n) => `${n} か所`),
    ...node.indirect.map((p) => ({ key: `in:indirect:${p.page}`, file: p.page, side: 'in' as const, line: 'indirect' as const, refs: [], note: `${p.via} を通して` })),
    ...group(node.mentions.map((u) => ({ file: u.file, id: u.id, line: u.line })), 'in', 'unknown', (f, n) => (node.mentions.some((u) => u.file === f && u.built) ? '名前を組み立てて読むかも' : `名前が ${n} か所`)),
  ];
  const outs: Card[] = [
    ...group(node.refsOut.filter((r) => !r.missing).map((r) => ({ file: r.to, id: r.id, line: r.line })), 'out', 'direct', (_f, n) => `${n} か所`),
    ...group(node.refsOut.filter((r) => r.missing).map((r) => ({ file: r.to, id: r.id, line: r.line })), 'out', 'missing', () => '見つかりません'),
  ];

  // 線を引く（カードの位置から）
  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    const draw = () => {
      const base = el.getBoundingClientRect();
      const mid = el.querySelector<HTMLElement>('[data-center]');
      if (!mid) return;
      const c = mid.getBoundingClientRect();
      const out: { d: string; kind: string; hot: boolean }[] = [];
      el.querySelectorAll<HTMLElement>('[data-line]').forEach((card) => {
        const r = card.getBoundingClientRect();
        const y1 = r.top + r.height / 2 - base.top;
        const y2 = c.top + Math.min(c.height / 2, 60) - base.top;
        const left = card.dataset.side === 'in';
        const x1 = (left ? r.right : r.left) - base.left;
        const x2 = (left ? c.left : c.right) - base.left;
        const k = (x2 - x1) / 2;
        out.push({ d: `M${x1},${y1} C${x1 + k},${y1} ${x2 - k},${y2} ${x2},${y2}`, kind: card.dataset.line!, hot: card.dataset.hot === 'true' });
      });
      setPaths(out);
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    el.querySelectorAll('[data-line],[data-center]').forEach((c) => ro.observe(c));
    return () => ro.disconnect();
  }, [node, refId, model, open, flat]);

  const card = (c: Card) => {
    const target = d.byPath.get(c.file);
    const hot = c.refs.some((r) => r.id === refId);
    return (
      <div key={c.key} className={`${x.card} ${x[`l_${c.line}`]}`} data-line={c.line} data-side={c.side} data-hot={hot} aria-current={hot || undefined}>
        <button type="button" className={x.cardMain} onClick={() => selectFile(c.file)} title={`${c.file} を中心にする（参照をたどる）`}>
          {target && <TypeMark type={target.type} />}
          <span className={x.cardText}>
            <b className={target?.exists === false ? x.gone : ''}>{shownName(d, c.file)}</b>
            <small>{target?.type === 'html' && target.exists ? `${pageName(model, c.file)}・${c.file}` : c.file}</small>
          </span>
        </button>
        <div className={x.cardFoot}>
          <span className={c.line === 'missing' ? s.warnText : ''}>{c.note}</span>
          {c.refs.slice(0, 4).map((r) => (
            <button key={r.id} type="button" className={x.lineChip} aria-pressed={r.id === refId} onClick={() => showRef(r.id)} title="この行をコード欄に示す">
              {r.line} 行
            </button>
          ))}
          {c.refs.length > 4 && (
            <button
              type="button"
              className={x.lineChip}
              onClick={() => {
                // 参照元の行は右の詳細の「使用箇所」に全部並ぶ。5 行目を選んで、そこを見せる
                showRef(c.refs[4].id);
                if (c.side === 'in') {
                  useMapView.getState().patch({ right: true });
                  requestAnimationFrame(() => document.querySelector('aside[aria-label="ファイルの詳細"] [aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }));
                }
              }}
              title={c.side === 'in' ? `ほかの ${c.refs.length - 4} 行は、右の詳細の「使用箇所」に並んでいます（5 行目を選びます）` : `5 行目をコード欄に示します（← → で順に見られます）`}
            >
              ほか {c.refs.length - 4} 行
            </button>
          )}
        </div>
      </div>
    );
  };

  // 1 つの列のカード。多い（GROUP_MIN を超え、2 つ以上のフォルダにまたがる）ときは、フォルダごとにまとめて件数を出す。
  // まとまりを押すと開いて、1 つずつのカードが見られる。選んだ行・戻る先のファイルを含むまとまりは、はじめから開いておく
  const column = (cards: Card[], side: Side) => {
    const groups = new Map<string, Card[]>();
    for (const c of cards) {
      const dir = c.file.includes('/') ? c.file.slice(0, c.file.lastIndexOf('/') + 1) : '';
      groups.set(dir, [...(groups.get(dir) ?? []), c]);
    }
    if (flat || cards.length <= GROUP_MIN || groups.size < 2) return cards.map(card);
    return [...groups].map(([dir, cs]) => {
      if (cs.length === 1) return card(cs[0]); // 1 つだけのフォルダはまとめない（中身が隠れるだけなので）
      const key = `${node.path}|${side}|${dir}`;
      const hot = cs.some((c) => c.refs.some((r) => r.id === refId));
      const here = cs.some((c) => c.file === prev);
      const isOpen = open[key] ?? (hot || here);
      const kinds = (['direct', 'indirect', 'unknown', 'missing'] as const).map((k) => [k, cs.filter((c) => c.line === k).length] as const).filter(([, n]) => n > 0);
      const places = cs.reduce((n, c) => n + c.refs.length, 0);
      const KIND: Record<string, string> = { direct: '直接', indirect: '間接', unknown: '参照不明', missing: '見つからない' };
      return (
        <div key={key} className={x.group}>
          <div className={`${x.card} ${x.groupHead} ${x[`l_${kinds[0][0]}`]}`} data-line={isOpen ? undefined : kinds[0][0]} data-side={side} data-hot={!isOpen && hot}>
            <button type="button" className={x.cardMain} aria-expanded={isOpen} onClick={() => setOpen({ ...open, [key]: !isOpen })} title={isOpen ? 'このフォルダのまとまりを閉じる' : 'このフォルダのファイルを 1 つずつ見る'}>
              <span className={x.caret}>{isOpen ? '▾' : '▸'}</span>
              <span className={x.cardText}>
                <b>{dir || 'いちばん上のフォルダ'}</b>
                <small>
                  {cs.length} ファイル{places ? `・${places} か所` : ''}
                  {kinds.length > 1 ? `（${kinds.map(([k, n]) => `${KIND[k]} ${n}`).join('・')}）` : ''}
                </small>
              </span>
              {!isOpen && (hot || here) && <span className={x.groupMark}>{hot ? '選んだ行を含む' : '戻る先を含む'}</span>}
            </button>
          </div>
          {isOpen && <div className={x.groupBody}>{cs.map(card)}</div>}
        </div>
      );
    });
  };
  const many = (cards: Card[]) => cards.length > GROUP_MIN && new Set(cards.map((c) => (c.file.includes('/') ? c.file.slice(0, c.file.lastIndexOf('/')) : ''))).size > 1;
  const groupToggle = (cards: Card[]) =>
    many(cards) && (
      <button type="button" className={x.groupToggle} aria-pressed={!flat} onClick={() => setFlat(!flat)} title={flat ? 'フォルダごとにまとめて、件数だけを出す' : 'まとめずに、1 つずつ全部並べる'}>
        {flat ? 'フォルダでまとめる' : 'すべて並べる'}
      </button>
    );

  const crumbs = node.path.split('/');
  return (
    <>
      <div className={x.head}>
        <button type="button" className={s.btn} onClick={goBack} disabled={!prev} title={prev ? `${prev} に戻る（Backspace）` : '戻る先はありません'}>
          ← {prev ? prev.split('/').pop() : '戻る'}
        </button>
        <button type="button" className={s.btn} onClick={() => selectFile(null)} title="選択をやめて、全体の様子に戻る（Esc）">
          全体
        </button>
        <span className={x.crumb}>
          {crumbs.map((p, i) => (
            <span key={i}>
              {i > 0 && <i>›</i>}
              {i === crumbs.length - 1 ? <b>{p}</b> : p}
            </span>
          ))}
        </span>
      </div>
      <div className={x.legend}>
        <span>
          <i className={x.lgDirect} />
          直接の参照
        </span>
        <span>
          <i className={x.lgIndirect} />
          間接（CSS 経由）
        </span>
        <span>
          <i className={x.lgUnknown} />
          参照不明
        </span>
        <span>
          <i className={x.lgMissing} />
          見つかりません
        </span>
        <span style={{ color: 'var(--s-text3)' }}>ページ間のリンクの流れは Page Flow で見られます</span>
      </div>
      <div className={x.scroll}>
        <div className={x.rel} ref={area}>
          <svg className={x.wires} aria-hidden>
            {paths.map((p, i) => (
              <path key={i} d={p.d} className={`${x.wire} ${x[`w_${p.kind}`]} ${p.hot ? x.wHot : ''}`} />
            ))}
          </svg>
          <div className={x.col}>
            <div className={x.colHead}>
              参照元（このファイルを読む） <span>{ins.length}</span>
              {groupToggle(ins)}
            </div>
            {column(ins, 'in')}
            {!ins.length && <div className={x.empty}>{node.entry ? 'トップページです。ほかのファイルからは読まれていません' : 'このファイルを読んでいるファイルはありません'}</div>}
          </div>
          <CenterCard model={model} node={node} />
          <div className={x.col}>
            <div className={x.colHead}>
              参照先（このファイルが読む） <span>{outs.length}</span>
              {groupToggle(outs)}
            </div>
            {column(outs, 'out')}
            {node.dynamic.length > 0 && (
              <div className={`${x.card} ${x.l_unknown}`} data-line="unknown" data-side="out" data-hot={node.dynamic.some((y) => y.id === refId)}>
                <div className={x.cardMain} style={{ cursor: 'default' }}>
                  <span className={`${x.badge} ${x.b_unknown}`}>?</span>
                  <span className={x.cardText}>
                    <b>確定できない読み込み</b>
                    <small>JavaScript が実行中に決めるため、何を読むか確かめられません</small>
                  </span>
                </div>
                <div className={x.cardFoot}>
                  {node.dynamic.slice(0, 6).map((y) => (
                    <button key={y.id} type="button" className={x.lineChip} aria-pressed={y.id === refId} onClick={() => showRef(y.id)} title={y.snippet}>
                      {y.line} 行
                    </button>
                  ))}
                </div>
              </div>
            )}
            {!outs.length && !node.dynamic.length && <div className={x.empty}>{node.type === 'image' ? '画像はほかのファイルを読みません。' : node.exists ? 'このファイルが読んでいるファイルはありません' : 'ファイルが見つからないため、中身は分かりません'}</div>}
          </div>
        </div>
      </div>
    </>
  );
}

function CenterCard({ model, node }: { model: FilesModel; node: FileNode }) {
  const project = useStudio((y) => y.project)!;
  const data = project.assets[node.path];
  return (
    <div className={x.center} data-center>
      {node.type === 'image' && data ? (
        <img className={x.centerImg} src={data} alt="" />
      ) : node.exists && model.files[node.path] !== undefined ? (
        <pre className={x.peek}>{model.files[node.path].split('\n').slice(0, 9).join('\n')}</pre>
      ) : (
        <div className={x.goneBox}>⚠ このファイルは見つかりません</div>
      )}
      <div className={x.centerName}>
        <TypeMark type={node.type} />
        <b className={node.exists ? '' : x.gone}>{shownName(model.data, node.path)}</b>
        <StatusBadge node={node} />
      </div>
      <div className={x.centerStats}>
        <div>
          <b>{node.pages.length}</b>直接使うページ
        </div>
        {node.indirect.length > 0 && (
          <div>
            <b>{node.indirect.length}</b>間接（CSS 経由）
          </div>
        )}
        <div>
          <b>{node.places}</b>参照されている箇所
        </div>
      </div>
      {node.status !== 'used' && <div className={x.why}>{reasonOf(node)}</div>}
    </div>
  );
}
