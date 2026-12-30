// Components のパネル：左の絞り込み、右の詳細（使用ページ・使用箇所・関連する CSS）、下のコード欄、最下部の状態の帯。
// どれも見るだけ。変更は Editor と Style Trace で行う
import { useLayoutEffect, useRef, useState } from 'react';
import { TYPE_LABEL, type CompItem, type CompType, type CssRef } from '../../../doc/components';
import { pageList } from '../../../doc/types';
import { useCompView, type CompUseFilter } from '../../../store/compView';
import { useMapView } from '../../../store/mapView';
import { CompThumb, KindBadge, StateBadge, usageText, useVisible } from './CompViews';
import { currentUse, openCssInEditor, openUseInEditor, pageName, selectComp, showPagesOf, showUse, type CompModel } from './compModel';
import { openInFiles } from './filesModel';
import { useToastAbove } from './toastLift';
import { StatusRight } from './StatusRight';
import s from '../Studio.module.css';
import m from './Map.module.css';
import f from './Flow.module.css';
import c from './Comp.module.css';

const cv = () => useCompView.getState();

const USE_FILTERS: [CompUseFilter, string, string][] = [
  ['all', 'すべて', ''],
  ['used', '使用中', ''],
  ['one', '1 か所だけ', '使用箇所が 1 つだけのもの'],
  ['unused', '未使用', 'HTML にも JavaScript にも使う所が見つからない'],
  ['unknown', '参照不明あり', 'JavaScript から使われるかもしれず、確かめられないもの'],
];

export function CompFilters({ model }: { model: CompModel }) {
  const v = useCompView();
  const items = model.data.items;
  const nParts = items.filter((x) => x.kind === 'part').length;
  const nStyles = items.length - nParts;
  const types = [...new Set(items.filter((x) => x.kind === 'part').map((x) => x.type))];
  const visible = useVisible(model);
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="絞り込み">
      <div className={m.panelHead}>
        絞り込み
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ left: false })} title="閉じる（[）" aria-label="絞り込みを閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>
        <div className={c.filterGroup}>
          <b>区分</b>
          <label className={c.check}>
            <input type="checkbox" checked={v.parts} onChange={(e) => cv().patch({ parts: e.target.checked })} />
            <span className={`${c.kind} ${c.k_part}`}>◆ 部品候補</span>
            <span>{nParts}</span>
          </label>
          <label className={c.check}>
            <input type="checkbox" checked={v.styles} onChange={(e) => cv().patch({ styles: e.target.checked })} />
            <span className={`${c.kind} ${c.k_style}`}>≡ 共通スタイル</span>
            <span>{nStyles}</span>
          </label>
        </div>
        <div className={c.filterGroup}>
          <b>使用状況</b>
          <div className={c.chips}>
            {USE_FILTERS.map(([k, t, tip]) => (
              <button key={k} type="button" aria-pressed={v.filter === k} onClick={() => cv().patch({ filter: k })} title={tip || undefined}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <div className={c.filterGroup}>
          <b>使用ページ</b>
          <select value={v.page && model.files[v.page] !== undefined ? v.page : ''} onChange={(e) => cv().patch({ page: e.target.value || null })} aria-label="使用ページで絞り込む" title="そのページで使っている部品・共通スタイルだけを出します">
            <option value="">すべてのページ</option>
            {pageList(model.base.project).map((p) => (
              <option key={p} value={p}>
                {pageName(model, p)}（{p}）
              </option>
            ))}
          </select>
        </div>
        <div className={c.filterGroup}>
          <b>種類</b>
          <select value={v.type} onChange={(e) => cv().patch({ type: e.target.value as CompType | 'all' })} aria-label="種類で絞り込む">
            <option value="all">すべての種類</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
            {nStyles > 0 && <option value="style">{TYPE_LABEL.style}（共通スタイル）</option>}
          </select>
        </div>
        <div className={m.note} style={{ margin: 12 }}>
          部品候補は、同じタグとクラスの組み合わせから推測したものです。同じ部品から作られたかは、今の HTML からは分かりません。参照不明は未使用とは分けています（自動では消しません）。
        </div>
      </div>
      <div className={m.panelFoot}>
        <span>表示 {visible.length}</span>
        <span>部品候補 {nParts}</span>
        <span>共通スタイル {nStyles}</span>
      </div>
    </aside>
  );
}

// 詳細の中のタブ（使用箇所が多くても、CSS やファイルへ 1 回で移れるように）
type DetailTab = 'about' | 'uses' | 'css';

export function CompDetail({ model }: { model: CompModel }) {
  const sel = useCompView((x) => x.sel);
  const item = sel ? model.data.byKey.get(sel) ?? null : null;
  // 部品を選び直しても、見ていたタブはそのまま
  const [tab, setTab] = useState<DetailTab>('about');
  return (
    <aside className={`${m.panel} ${m.right}`} aria-label="詳細">
      <div className={m.panelHead}>
        {item ? '部品の詳細' : '部品のまとめ'}
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ right: false })} title="詳細を閉じる（]）" aria-label="詳細を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>{item ? <ItemDetail model={model} item={item} tab={tab} setTab={setTab} /> : <Summary model={model} />}</div>
    </aside>
  );
}

function Summary({ model }: { model: CompModel }) {
  const items = model.data.items;
  const parts = items.filter((x) => x.kind === 'part');
  const unused = items.filter((x) => x.status === 'unused');
  const unknown = items.filter((x) => x.status === 'unknown' || x.unknown > 0);
  const pages = model.base.nodes.filter((n) => n.kind === 'page').length;
  const list = (title: string, xs: CompItem[], tip: string) => (
    <div className={m.sec}>
      <div className={m.secHead}>
        {title} <span className={m.n}>{xs.length}</span>
      </div>
      {xs.slice(0, 8).map((x) => (
        <button key={x.key} type="button" className={m.linkRow} onClick={() => selectComp(x.key)}>
          <span className={m.name}>{x.name}</span>
          <span style={{ color: 'var(--s-text3)', fontSize: 11 }}>{usageText(x)}</span>
        </button>
      ))}
      {!xs.length && <div className={m.hint}>{tip}</div>}
      {xs.length > 8 && <div className={m.hint}>ほか {xs.length - 8} 件（左の絞り込みで見られます）</div>}
    </div>
  );
  return (
    <div className={m.detail}>
      <div className={m.sub}>
        {pages} ページのサイト・部品候補 {parts.length}・共通スタイル {items.length - parts.length}
      </div>
      <div className={c.stats}>
        <div>
          <b>{parts.length}</b>部品候補
        </div>
        <div>
          <b>{items.length - parts.length}</b>共通スタイル
        </div>
        <div>
          <b>{unused.length}</b>未使用
        </div>
        <div>
          <b>{unknown.length}</b>参照不明あり
        </div>
      </div>
      <div className={m.hint}>部品を選ぶと、使用ページと使用箇所、関連する CSS を確かめられます。</div>
      {list('多くのページで使う部品候補', [...parts].sort((a, b) => b.pages.length - a.pages.length).filter((x) => x.pages.length > 1), '2 ページ以上で使う部品候補はありません')}
      {list('未使用', unused, '未使用のものはありません')}
      {list('参照不明があるもの', unknown, '参照不明のものはありません')}
    </div>
  );
}

function ItemDetail({ model, item, tab, setTab }: { model: CompModel; item: CompItem; tab: DetailTab; setTab(t: DetailTab): void }) {
  const useId = useCompView((x) => x.use);
  const cssAt = useCompView((x) => x.css);
  const u = currentUse(item, useId);
  const byPage = item.pages.map((p) => ({ p, uses: item.uses.filter((x) => x.file === p) }));
  const files = [...new Set([...item.css.map((r) => r.file), ...item.pages])];
  const tabs: [DetailTab, string, number | null][] = [
    ['about', '概要', null],
    ['uses', '使用箇所', item.uses.length],
    ['css', 'CSS・ファイル', item.css.length],
  ];
  return (
    <div className={m.detail}>
      <CompThumb model={model} use={u} height={130} />
      <div className={m.title} style={{ overflowWrap: 'anywhere' }}>
        {item.name}
      </div>
      <div className={c.badges}>
        <KindBadge item={item} />
        <span>{TYPE_LABEL[item.type]}</span>
        <StateBadge item={item} />
        <span className={c.usage}>{usageText(item)}</span>
      </div>
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${s.primary}`} disabled={!u} onClick={() => u && showUse(item, u)} title="使用箇所をページの上で確かめる（P）">
          ページで見る
        </button>
        <button type="button" className={s.btn} disabled={!u} onClick={() => u && openUseInEditor(u)} title="「ページを作る」でこの要素を選んでコードを開く（E）">
          「ページを作る」で開く
        </button>
        <button type="button" className={s.btn} disabled={!u} onClick={() => u && openUseInEditor(u, true)} title="「ページを作る」で選び、Style Trace（スタイルの設定元）で効いている CSS を見る（S）">
          Style Trace
        </button>
        <button type="button" className={s.btn} disabled={!item.pages.length} onClick={() => showPagesOf(item)} title="ページ構成で、この部品を使うページをまとめて選ぶ">
          使用ページをページ構成で見る
        </button>
      </div>
      {/* ← → は Components の「次・前の使用箇所」のキーなので、ここでは使わない（ふつうのボタンとして Tab で移る） */}
      <div className={c.detailTabs} role="group" aria-label="詳細の中身">
        {tabs.map(([k, t, n]) => (
          <button key={k} id={`comp-tab-${k}`} type="button" aria-pressed={tab === k} aria-controls="comp-tab-panel" onClick={() => setTab(k)}>
            {t}
            {n !== null && <span className={m.n}>{n}</span>}
          </button>
        ))}
      </div>
      <div id="comp-tab-panel" role="region" aria-labelledby={`comp-tab-${tab}`} className={c.tabPanel}>
        {tab === 'about' && (
          <>
            <div className={c.stats}>
              <div>
                <b>{item.pages.length}</b>使用ページ
              </div>
              <div>
                <b>{item.uses.length}</b>使用か所
              </div>
              <div>
                <b>{item.status === 'unknown' ? '?' : item.unknown}</b>参照不明
              </div>
              <div>
                <b style={{ fontSize: 13 }}>{item.status === 'used' ? '使用中' : item.status === 'unused' ? '未使用' : '参照不明'}</b>状態
              </div>
            </div>
            <div className={c.reason}>
              <b>判定の根拠</b>
              <div>{item.reason}</div>
              {item.kind === 'part' && <div className={c.future}>将来：共通部品の定義元（どこから作ったか）と、変更の影響範囲を示す仕組みは、まだありません。ここからは何も書き換えません</div>}
            </div>
            <div className={m.hint}>
              使用箇所は「使用箇所」、関連する CSS と関係するファイルは「CSS・ファイル」で見られます。
            </div>
          </>
        )}
        {tab === 'uses' && (
          <div className={m.sec}>
            {!item.uses.length && <div className={m.hint}>{item.status === 'unknown' ? 'HTML には使用箇所がありません。JavaScript から使われているかは分かりません（参照不明）' : 'どのページの HTML にも使われていません'}</div>}
            {byPage.map(({ p, uses }) => (
              <div key={p} className={c.useGroup}>
                <div className={c.useHead}>
                  {pageName(model, p)} <span>{p}</span>
                  <span style={{ marginLeft: 'auto' }}>{uses.length} か所</span>
                </div>
                {uses.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className={c.useRow}
                    aria-selected={u?.id === x.id}
                    onClick={() => cv().patch({ use: x.id })}
                    onDoubleClick={() => showUse(item, x)}
                    title="押すと選び、ダブルクリックでページの上で見る"
                  >
                    <span className={c.label}>
                      {x.unknown && <span className={`${c.kind} ${c.unknown}`}>?</span>} {x.section}・{x.label}
                    </span>
                    <span className={c.ln}>{x.line} 行</span>
                  </button>
                ))}
              </div>
            ))}
          </div>
        )}
        {tab === 'css' && (
          <>
            <div className={m.sec}>
              <div className={m.secHead}>
                関連する CSS <span className={m.n}>{item.css.length}</span>
              </div>
              {item.css.map((r, i) => (
                <button key={`${r.file}:${r.start}`} type="button" className={c.cssRow} aria-selected={cssAt === i} onClick={() => cv().patch({ css: i, code: true, codeTab: 'css' })} onDoubleClick={() => openCssInEditor(r)} title="押すと下のコード欄に出します。ダブルクリックすると「ページを作る」で開く">
                  <code>{r.selector}</code>
                  <span className={c.ln} style={{ fontFamily: 'var(--s-mono)', fontSize: 11, color: 'var(--s-text3)' }}>
                    {r.file}:{r.line}
                  </span>
                </button>
              ))}
              {!item.css.length && <div className={m.hint}>クラス名・タグ名が出てくる CSS はありません</div>}
              {item.kind === 'part' && item.css.length > 0 && <div className={m.hint}>クラス名・タグ名が出てくるルールです。要素に実際に効いている指定は Style Trace で確かめられます</div>}
            </div>
            <div className={m.sec}>
              <div className={m.secHead}>
                関係するファイル <span className={m.n}>{files.length}</span>
              </div>
              <div className={c.badges}>
                {files.map((p) => (
                  <button key={p} type="button" className={s.btn} onClick={() => openInFiles(p)} title={`ファイルで ${p} の参照関係を見る`}>
                    {p}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// 下のコード欄：使用箇所の HTML（要素の行を強調）と、関連する CSS のルール。見るだけ
export function CompCode({ model }: { model: CompModel }) {
  const open = useCompView((x) => x.code);
  const tab = useCompView((x) => x.codeTab);
  const sel = useCompView((x) => x.sel);
  const useId = useCompView((x) => x.use);
  const cssAt = useCompView((x) => x.css);
  const item = sel ? model.data.byKey.get(sel) ?? null : null;
  const box = useRef<HTMLElement>(null);
  // 知らせがコード欄を隠さないよう、コード欄の上に出す（Page Flow と同じ）
  useToastAbove(box, [open]);
  if (!open) return null;
  const u = currentUse(item, useId);
  const r: CssRef | null = item?.css[Math.min(cssAt, item.css.length - 1)] ?? null;
  const close = (
    <button type="button" className={s.iconBtn} onClick={() => cv().patch({ code: false })} title="コード欄を閉じる（C）" aria-label="コード欄を閉じる">
      ×
    </button>
  );
  const tabs = (
    <span className={c.codeTabs} role="group" aria-label="コード欄の中身">
      <button type="button" aria-pressed={tab === 'html'} onClick={() => cv().patch({ codeTab: 'html' })}>
        使用箇所
      </button>
      <button type="button" aria-pressed={tab === 'css'} onClick={() => cv().patch({ codeTab: 'css' })}>
        CSS
      </button>
    </span>
  );
  let body: React.ReactNode;
  if (!item) body = <div className={f.codeHead}>{tabs}<span className={f.grow} style={{ color: 'var(--s-text3)' }}>部品を選ぶと、使用箇所の HTML と関連する CSS を示します</span>{close}</div>;
  else if (tab === 'html') {
    body = u ? (
      <>
        <div className={f.codeHead}>
          {tabs}
          <b className={f.mono}>
            {u.file} : {u.line}
            {u.endLine > u.line ? `–${u.endLine}` : ''}
          </b>
          <span className={f.grow}>
            {item.name} › {pageName(model, u.file)} › {u.section}
          </span>
          <button type="button" className={s.btn} onClick={() => openUseInEditor(u)} title="「ページを作る」で開く（E）">
            「ページを作る」で開く
          </button>
          {close}
        </div>
        <Lines src={model.files[u.file] ?? ''} start={u.start} end={u.end} />
      </>
    ) : (
      <div className={f.codeHead}>{tabs}<span className={f.grow} style={{ color: 'var(--s-text3)' }}>HTML に使用箇所がありません</span>{close}</div>
    );
  } else {
    body = r ? (
      <>
        <div className={f.codeHead}>
          {tabs}
          <b className={f.mono}>
            {r.file} : {r.line}
            {r.endLine > r.line ? `–${r.endLine}` : ''}
          </b>
          <span className={f.grow}>
            <code>{r.selector}</code>（関連する CSS {Math.min(cssAt, item.css.length - 1) + 1} / {item.css.length}）
          </span>
          <button type="button" className={s.btn} onClick={() => openCssInEditor(r)} title="「ページを作る」でこの CSS を開く">
            「ページを作る」で開く
          </button>
          {close}
        </div>
        <Lines src={model.files[r.file] ?? ''} start={r.start} end={r.end} />
      </>
    ) : (
      <div className={f.codeHead}>{tabs}<span className={f.grow} style={{ color: 'var(--s-text3)' }}>関連する CSS はありません</span>{close}</div>
    );
  }
  return (
    <section ref={box} className={f.code} aria-label="コード（選んだ部品）">
      {body}
    </section>
  );
}

// コードの行：対象の範囲を琥珀色で示し、前後 1 行を添える（長い要素は始めの 40 行まで）
function Lines({ src, start, end }: { src: string; start: number; end: number }) {
  const pre = useRef<HTMLPreElement>(null);
  const lineStart = (off: number) => src.lastIndexOf('\n', off - 1) + 1;
  let from = lineStart(start);
  const firstHot = src.slice(0, from).split('\n').length;
  if (from > 0) from = lineStart(from - 1);
  let to = src.indexOf('\n', Math.max(start, end - 1));
  to = to < 0 ? src.length : to;
  const next = src.indexOf('\n', to + 1);
  to = next < 0 ? src.length : next;
  const all = src.slice(from, to).split('\n');
  const lines = all.slice(0, 42);
  const first = firstHot - (lineStart(start) === from ? 0 : 1);
  let off = from;
  useLayoutEffect(() => {
    pre.current?.scrollTo({ top: 0 });
  }, [src, start]);
  return (
    <pre ref={pre} className={`${f.lines} ${c.codeLines}`}>
      {lines.map((t, i) => {
        const a = off;
        off += t.length + 1;
        const hot = a + t.length >= start && a < end;
        return (
          <div key={i} className={`${f.line} ${hot ? f.hot : ''}`}>
            <span className={f.no}>{first + i}</span>
            <span>{t}</span>
          </div>
        );
      })}
      {all.length > lines.length && <div style={{ padding: '2px 54px', color: 'var(--s-text3)' }}>…（ほか {all.length - lines.length} 行。「ページを作る」で開くと全体を見られます）</div>}
    </pre>
  );
}

export function CompStatus({ model }: { model: CompModel }) {
  const sel = useCompView((x) => x.sel);
  const useId = useCompView((x) => x.use);
  const item = sel ? model.data.byKey.get(sel) ?? null : null;
  const u = currentUse(item, useId);
  const parts = model.data.items.filter((x) => x.kind === 'part').length;
  return (
    <footer className={s.status}>
      <span className={m.viewName} title="今の画面">
        <b>共通パーツ</b>部品と使用箇所
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className={s.dot} />
        {item ? (
          <>
            <b style={{ color: 'var(--s-text)' }}>{item.name}</b>
            {u && (
              <span className={s.mono}>
                {u.file}:{u.line}
              </span>
            )}
            <span>{usageText(item)}</span>
          </>
        ) : (
          <span>
            選択なし・部品候補 {parts}・共通スタイル {model.data.items.length - parts}
          </span>
        )}
      </span>
      <StatusRight></StatusRight>
    </footer>
  );
}

