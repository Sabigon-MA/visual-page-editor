// Style Trace（設計書 ST-01〜16 / UI デザイン 02 の右パネル）。
// 選んだ要素に効いている値と、その値を決めている定義（ファイル・行・セレクター）を示し、そこを書き換える。
// 基本の操作 → 詳細（上書き・継承・効いていない定義）→ コードの順に、必要な分だけ見せる（ST-13）。
import { useMemo, useRef, useState } from 'react';
import { lineOf, type StyleState } from '../../doc/css';
import { nodeName, TAG_LABEL } from '../../doc/html';
import { CATEGORY_LABEL, CATEGORY_ORDER, COMMON_PROPS, isColorProp, matchesQuery, propInfo, splitNumber, UNITS, type PropCategory } from '../../doc/props';
import type { TraceDecl } from '../../doc/trace';
import { FONT_LIST } from '../../model/fonts';
import { DEVICE_LABEL, DEVICE_RANGE, deviceOf, pageDoc, renderFiles, sheetOf, useStudio } from '../../store/studio';
import { traceOf, useFrame } from './bridge';
import { effectiveScope, goToCode, nodeLine, removeDeclaration, setStyleValue, sharedInfo, toggleDeclaration } from './styleOps';
import { ImageCard } from './ImageCard';
import i from './Inspector.module.css';

const STATES: { id: StyleState; label: string }[] = [
  { id: 'default', label: 'Default' },
  { id: 'hover', label: 'Hover' },
  { id: 'focus', label: 'Focus' },
  { id: 'active', label: 'Active' },
  { id: 'disabled', label: 'Disabled' },
];

// 基本の操作として、いつも出しておくプロパティ（値がなくても）
const BASIC: Partial<Record<PropCategory, string[]>> = {
  text: ['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing', 'text-align'],
  appearance: ['color', 'background-color'],
  layout: ['display'],
};

const KEYWORDS: Record<string, string[]> = {
  display: ['block', 'flex', 'grid', 'inline-block', 'inline', 'none'],
  'flex-direction': ['row', 'column', 'row-reverse', 'column-reverse'],
  'justify-content': ['flex-start', 'center', 'flex-end', 'space-between', 'space-around'],
  'align-items': ['stretch', 'flex-start', 'center', 'flex-end', 'baseline'],
  'flex-wrap': ['nowrap', 'wrap'],
  'text-align': ['left', 'center', 'right', 'justify'],
  'font-weight': ['100', '200', '300', '400', '500', '600', '700', '800', '900'],
  position: ['static', 'relative', 'absolute', 'fixed', 'sticky'],
  'object-fit': ['fill', 'contain', 'cover', 'none', 'scale-down'],
  'font-style': ['normal', 'italic'],
  'text-decoration': ['none', 'underline', 'line-through'],
};

const shortFile = (f: string | null) => (f === null ? 'style 属性' : f.split('/').pop()!);

export function StyleTrace() {
  const selected = useStudio((s) => s.selected);
  const styleState = useStudio((s) => s.styleState);
  const scopeSetting = useStudio((s) => s.scope);
  const viewWidth = useStudio((s) => s.viewWidth);
  const project = useStudio((s) => s.project);
  const lastChange = useStudio((s) => s.lastChange);
  const tick = useFrame((f) => f.tick);
  const [query, setQuery] = useState('');
  const [onlySet, setOnlySet] = useState(false);
  const [detail, setDetail] = useState(false);
  const [adding, setAdding] = useState(false);
  const path = selected[0];
  const st = useStudio.getState;

  const data = useMemo(() => {
    if (!path || !project) return null;
    const t = traceOf(path, styleState);
    const node = pageDoc(st())?.byPath.get(path);
    if (!t || !node) return null;
    const cs = t.el.ownerDocument.defaultView!.getComputedStyle(t.el);
    return { ...t, node, cs, info: sharedInfo(path) };
    // tick：キャンバスの表示が新しくなったら調べ直す
  }, [path, project, styleState, tick, viewWidth, st]);

  if (!path) return null;
  if (!data) return <p className={i.empty}>選んだ要素は、今の画面に表示されていません。</p>;

  const { trace, node, cs, info } = data;
  const scope = effectiveScope(info);
  const device = deviceOf(viewWidth);
  const files = renderFiles(st());
  const multi = selected.length > 1;

  // 複数選んだときは、値が違えば「混在」（ST-12）
  const mixed = (prop: string) => {
    if (!multi) return false;
    const d = useFrame.getState().doc;
    const vals = new Set(selected.map((p) => {
      const e = d?.querySelector(`[data-pe="${p}"]`);
      return e ? e.ownerDocument.defaultView!.getComputedStyle(e).getPropertyValue(prop) : '';
    }));
    return vals.size > 1;
  };

  const props = [...trace.props.keys()];
  const rows = new Map<PropCategory, string[]>();
  const add = (p: string) => {
    const cat = propInfo(p).cat;
    const list = rows.get(cat) ?? [];
    if (!list.includes(p)) list.push(p);
    rows.set(cat, list);
  };
  for (const p of props) {
    const ent = trace.props.get(p)!;
    if (onlySet && !ent.some((d) => d.status !== 'inherited')) continue;
    if (/^(margin|padding)(-|$)/.test(p) || p === 'width' || p === 'height') continue; // 余白とサイズは図で見せる
    if (!detail && ent.every((d) => d.status === 'inherited') && !Object.values(BASIC).flat().includes(p)) continue;
    add(p);
  }
  if (!onlySet) for (const list of Object.values(BASIC)) list.forEach(add);
  for (const [cat, list] of rows) rows.set(cat, list.filter((p) => matchesQuery(p, query)));

  const set = (prop: string, value: string, key?: string) => setStyleValue(path, prop, value, { key });

  const scopeLabel = info?.selector ? `共通（${info.base || info.selector} ${info.count}件）` : '共通（定義なし）';

  return (
    <div className={i.wrap}>
      <div className={i.head}>
        <div className={i.target}>
          <span className={i.tag}>{node.tag}</span>
          <b className={i.name}>{multi ? `${selected.length}個の要素` : nodeName(node).replace(/^[a-z0-9]+/, '') || TAG_LABEL[node.tag]}</b>
          <span className={i.what}>{TAG_LABEL[node.tag] ?? ''}</span>
        </div>
        {!node.implied && (
          <button type="button" className={i.fileLink} onClick={() => goToCode(st().page, node.start)} title="コードでこの要素を見る">
            {st().page} {nodeLine(path)}行
          </button>
        )}
      </div>

      <div className={i.scope} role="radiogroup" aria-label="変える範囲">
        <button type="button" role="radio" aria-checked={scope === 'shared'} disabled={!info?.selector} onClick={() => st().set({ scope: 'shared' })} title={info?.file ? `${info.file} ${info.line}行の ${info.selector} を書き換えます。同じクラスのほかの要素も変わります` : ''}>
          {scopeLabel}
        </button>
        <button type="button" role="radio" aria-checked={scope === 'single'} onClick={() => st().set({ scope: 'single' })} title="この要素にだけ効くクラスを付けて書きます。共通の定義はそのまま残ります">
          この要素だけ
        </button>
      </div>
      {scopeSetting === null && node.tag === 'img' && !multi && <p className={i.note}>画像は、ほかの画像（後から追加する画像も）に影響しないよう「この要素だけ」を変えます。同じ見た目の画像をまとめて変えるときは「共通」を選びます。</p>}
      {scopeSetting === null && node.tag !== 'img' && info && info.selector && !/[.#]/.test(info.base || info.selector) && <p className={i.note}>{info.base || info.selector} のようなタグ全体の定義は、後から追加する要素にも効くため、「この要素だけ」を変えます。</p>}
      {scopeSetting === null && node.tag !== 'img' && info && /[.#]/.test(info.base || info.selector) && info.count > 1 && <p className={i.note}>同じ見た目の要素がほかに {info.count - 1} 個あるため、「この要素だけ」を変えます。まとめて変えるときは「共通」を選びます。</p>}

      <div className={i.states}>
        {STATES.map((x) => (
          <button key={x.id} type="button" aria-pressed={styleState === x.id} onClick={() => st().set({ styleState: x.id })} title={x.id === 'default' ? 'ふだんの見た目' : x.id === 'hover' ? 'マウスを乗せたとき' : x.id === 'focus' ? 'キーボードで選ばれたとき' : x.id === 'active' ? '押している間' : '使えないとき'}>
            {x.label}
          </button>
        ))}
        <span className={i.bp} title="この画面幅に書きます。PC 以外の幅では、その幅だけに効く書き方（メディアクエリ）で書きます">
          {DEVICE_LABEL[device]} {DEVICE_RANGE[device]}
        </span>
      </div>

      {node.tag === 'img' && !multi && styleState === 'default' && <ImageCard path={path} node={node} el={data.el as HTMLImageElement} />}

      <div className={i.searchRow}>
        <input className={i.search} value={query} onChange={(e) => setQuery(e.target.value)} placeholder="日本語・CSS 名で探す" aria-label="プロパティを探す" />
        <label className={i.check}>
          <input type="checkbox" checked={onlySet} onChange={(e) => setOnlySet(e.target.checked)} />
          設定済みのみ
        </label>
      </div>

      {CATEGORY_ORDER.map((cat) => {
        const list = rows.get(cat) ?? [];
        const showBox = cat === 'spacing' && (!query || matchesQuery('margin', query) || matchesQuery('padding', query) || matchesQuery('width', query));
        if (!list.length && !showBox) return null;
        return (
          <section key={cat} className={i.section}>
            <h3 className={i.sectionTitle}>{cat === 'spacing' ? 'サイズ・余白' : CATEGORY_LABEL[cat]}</h3>
            {showBox && <BoxModel cs={cs} trace={trace.props} onSet={set} mixed={mixed} />}
            {list.map((p) => (
              <PropRow
                key={p}
                prop={p}
                entries={trace.props.get(p) ?? []}
                computed={cs.getPropertyValue(p)}
                mixed={mixed(p)}
                detail={detail}
                files={files}
                onSet={(v, key) => set(p, v, key)}
                path={path}
                change={lastChange?.prop === p ? lastChange : null}
              />
            ))}
          </section>
        );
      })}

      <section className={i.section}>
        <h3 className={i.sectionTitle}>定義元</h3>
        {!trace.rules.length && <p className={i.muted}>この要素に当たる CSS のルールはありません。値を変えると、ルールを新しく書きます。</p>}
        {trace.rules.filter((r) => detail || r.active).map((r, n) => {
          const over = [...trace.props.values()].flat().filter((d) => d.rule === r.rule && d.status === 'overridden');
          return (
            <div key={n} className={i.source} data-off={!r.active || undefined}>
              <span className={i.mono}>
                {shortFile(r.file)}:{lineOf(files[r.file] ?? '', r.rule.selStart)}
              </span>
              <b className={i.mono}>{r.selector}</b>
              {r.rule.media && <span className={i.media}>{r.active ? '' : '効いていない：'}@media {r.rule.media}</span>}
              {over.length > 0 && <span className={i.struck}>{over.map((d) => `${d.prop}: ${d.value}`).join(' / ')}</span>}
              {over.length > 0 && <span className={i.muted}>上書き済み</span>}
              <button type="button" className={i.toCode} onClick={() => goToCode(r.file, r.rule.selStart)}>
                コードへ →
              </button>
            </div>
          );
        })}
        <label className={i.check} style={{ marginTop: 6 }}>
          <input type="checkbox" checked={detail} onChange={(e) => setDetail(e.target.checked)} />
          詳しく見る（継承・上書き・効いていない定義も表示）
        </label>
      </section>

      <div className={i.addRow}>
        {adding ? (
          <AddProp
            onAdd={(p, v) => {
              set(p, v);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        ) : (
          <button type="button" className={i.addBtn} onClick={() => setAdding(true)}>
            ＋ CSS プロパティを追加
          </button>
        )}
      </div>
    </div>
  );
}

// 数値を、ラベルの左右ドラッグで変える（ST-04）
function useScrub(value: string, onSet: (v: string, key: string) => void) {
  const key = useRef('');
  return (e: React.PointerEvent) => {
    const n = splitNumber(value);
    if (!n) return;
    e.preventDefault();
    const x0 = e.clientX;
    key.current = `scrub:${Date.now()}`;
    const step = n[1] === 'px' || n[1] === '' ? 1 : 0.1;
    const move = (ev: PointerEvent) => {
      const v = Math.round((n[0] + Math.round((ev.clientX - x0) / 3) * step) * 100) / 100;
      onSet(`${v}${n[1]}`, key.current);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };
}

function ValueInput({ prop, value, placeholder, onSet, mixed }: { prop: string; value: string; placeholder: string; onSet(v: string, key?: string): void; mixed: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const num = splitNumber(value || placeholder);
  const commit = () => {
    if (draft !== null && draft.trim() !== value) onSet(draft.trim());
    setDraft(null);
  };
  if (KEYWORDS[prop]) {
    const opts = KEYWORDS[prop].includes(value) || !value ? KEYWORDS[prop] : [value, ...KEYWORDS[prop]];
    return (
      <select className={i.input} value={mixed ? '' : value || ''} onChange={(e) => onSet(e.target.value)} aria-label={propInfo(prop).label}>
        {(!value || mixed) && <option value="">{mixed ? '混在' : placeholder ? `（${placeholder}）` : '—'}</option>}
        {opts.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    );
  }
  if (prop === 'font-family') {
    const known = FONT_LIST.some((f) => f.value === value);
    return (
      <select className={i.input} value={mixed ? '' : value} onChange={(e) => onSet(e.target.value)} aria-label="フォント">
        {(!value || mixed) && <option value="">{mixed ? '混在' : `（${placeholder.split(',')[0].replace(/"/g, '')}）`}</option>}
        {value && !known && <option value={value}>{value.split(',')[0].replace(/["']/g, '')}</option>}
        {FONT_LIST.map((f) => (
          <option key={f.value} value={f.value}>
            {f.label}
          </option>
        ))}
      </select>
    );
  }
  const step = (d: number) => {
    const n = splitNumber(value || placeholder);
    if (!n) return;
    onSet(`${Math.round((n[0] + d * (n[1] === 'em' || n[1] === 'rem' || n[1] === '' ? 0.1 : 1)) * 100) / 100}${n[1]}`, `step:${prop}`);
  };
  return (
    <div className={i.valueBox}>
      {isColorProp(prop) && <ColorSwatch value={value || placeholder} onSet={onSet} />}
      {num && !isColorProp(prop) && (
        <button type="button" className={i.stepBtn} onClick={() => step(-1)} aria-label="小さくする">
          −
        </button>
      )}
      <input
        className={i.text}
        value={draft ?? (mixed ? '' : value)}
        placeholder={mixed ? '混在' : placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setDraft(null);
          if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && num) {
            e.preventDefault();
            step(e.key === 'ArrowUp' ? (e.shiftKey ? 10 : 1) : e.shiftKey ? -10 : -1);
          }
        }}
        aria-label={propInfo(prop).label}
      />
      {num && !isColorProp(prop) && (
        <>
          <select className={i.unit} value={num[1]} onChange={(e) => onSet(`${num[0]}${e.target.value}`)} aria-label="単位">
            {[...new Set([num[1], ...UNITS])].map((u) => (
              <option key={u} value={u}>
                {u || '倍'}
              </option>
            ))}
          </select>
          <button type="button" className={i.stepBtn} onClick={() => step(1)} aria-label="大きくする">
            ＋
          </button>
        </>
      )}
    </div>
  );
}

// 色：テーマの色（:root の変数）からも選べる
function ColorSwatch({ value, onSet }: { value: string; onSet(v: string, key?: string): void }) {
  const doc = useFrame.getState().doc;
  const resolved = (() => {
    if (!doc || !value) return '#000000';
    const probe = doc.createElement('span');
    probe.style.color = value;
    doc.body.appendChild(probe);
    const c = doc.defaultView!.getComputedStyle(probe).color;
    probe.remove();
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(c);
    return m ? `#${[m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')}` : '#000000';
  })();
  const vars = themeVars();
  return (
    <span className={i.swatchWrap}>
      <label className={i.swatch} style={{ background: value || resolved }} title="色を選ぶ">
        <input type="color" value={resolved} onChange={(e) => onSet(e.target.value, 'color-pick')} />
      </label>
      {vars.length > 0 && (
        <select className={i.varSelect} value="" onChange={(e) => e.target.value && onSet(`var(${e.target.value})`)} aria-label="サイトの色から選ぶ" title="サイトの色から選ぶ">
          <option value="">サイトの色</option>
          {vars.map((v) => (
            <option key={v.name} value={v.name}>
              {v.name}（{v.value}）
            </option>
          ))}
        </select>
      )}
    </span>
  );
}

// :root に書いた色の変数（テーマの色）
export function themeVars(): { name: string; value: string; file: string }[] {
  const s = useStudio.getState();
  if (!s.project) return [];
  const out: { name: string; value: string; file: string }[] = [];
  for (const f of useFrame.getState().sheets) {
    for (const r of sheetOf(s.project.files[f] ?? '').rules) {
      if (r.selector !== ':root' || r.media) continue;
      for (const d of r.decls) if (d.prop.startsWith('--') && !d.disabled && /^(#|rgb|hsl|oklch|[a-z]+$)/i.test(d.value)) out.push({ name: d.prop, value: d.value, file: f });
    }
  }
  return out;
}

function PropRow({ prop, entries, computed, mixed, detail, files, onSet, path, change }: { prop: string; entries: TraceDecl[]; computed: string; mixed: boolean; detail: boolean; files: Record<string, string>; onSet(v: string, key?: string): void; path: string; change: { before: string; after: string } | null }) {
  const win = entries.find((d) => d.status === 'applied') ?? null;
  const inh = entries.find((d) => d.status === 'inherited') ?? null;
  const info = propInfo(prop);
  const scrub = useScrub(win?.value ?? computed, onSet);
  const st = useStudio.getState;
  const others = entries.filter((d) => d !== win && d.status !== 'inherited');
  return (
    <div className={i.row}>
      <div className={i.label}>
        <span className={splitNumber(win?.value ?? computed) ? i.scrub : undefined} onPointerDown={scrub} title={splitNumber(win?.value ?? computed) ? '左右にドラッグして値を変えられます' : undefined}>
          {info.label}
        </span>
        <span className={i.css}>{prop}</span>
        {win && (
          <button type="button" className={i.srcTag} onClick={() => goToCode(win.file ?? st().page, win.file === null ? (pageDoc(st())?.byPath.get(path)?.start ?? 0) : win.decl.start)} title="定義元をコードで見る">
            {shortFile(win.file)}
            {win.file && `:${lineOf(files[win.file] ?? '', win.decl.start)}`}
          </button>
        )}
        {!win && inh && <span className={i.inherit} title="親の要素から受け継いでいる値です">継承：{inh.from ? inh.from.tagName.toLowerCase() : ''}</span>}
        <span className={i.rowActions}>
          {win?.file && (
            <button type="button" onClick={() => toggleDeclaration(win.file!, win.decl)} title="一時的に無効にする（コメントにします）">
              無効
            </button>
          )}
          {win && (
            <button type="button" onClick={() => removeDeclaration(win.file, win.decl, path)} title="この設定を消す（リセット）">
              消す
            </button>
          )}
        </span>
      </div>
      <ValueInput prop={prop} value={win?.value ?? ''} placeholder={inh?.value ?? computed} onSet={onSet} mixed={mixed} />
      {change && (
        <div className={i.change}>
          変更前 <s>{change.before || '（なし）'}</s> → <b>{change.after}</b>
          <button type="button" onClick={() => st().undo()}>
            戻す
          </button>
        </div>
      )}
      {(detail ? others : others.filter((d) => d.status === 'disabled')).map((d, n) => (
        <div key={n} className={i.other} data-status={d.status}>
          <button type="button" onClick={() => goToCode(d.file ?? st().page, d.decl.start)} className={i.mono}>
            {shortFile(d.file)}
            {d.file && `:${lineOf(files[d.file] ?? '', d.decl.start)}`} {d.selector}
          </button>
          <span className={d.status === 'overridden' ? i.struck : undefined}>{d.value}</span>
          <span>{d.status === 'overridden' ? '上書き済み' : d.status === 'disabled' ? '無効' : `効いていない（@media ${d.media}）`}</span>
          {d.status === 'disabled' && d.file && (
            <button type="button" onClick={() => toggleDeclaration(d.file!, d.decl)}>
              有効にする
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

// サイズ・余白の図（外側の余白 → 内側の余白 → 幅 × 高さ）
function BoxModel({ cs, trace, onSet, mixed }: { cs: CSSStyleDeclaration; trace: Map<string, TraceDecl[]>; onSet(p: string, v: string, key?: string): void; mixed(p: string): boolean }) {
  const val = (p: string) => trace.get(p)?.find((d) => d.status === 'applied')?.value ?? '';
  const side = (base: string, s: string) => {
    const p = `${base}-${s}`;
    const own = val(p);
    return <BoxInput key={p} prop={p} value={own} placeholder={mixed(p) ? '混在' : String(Math.round(parseFloat(cs.getPropertyValue(p)) || 0))} onSet={onSet} />;
  };
  return (
    <div className={i.box}>
      <span className={i.boxLabel}>margin {val('margin') && <code>{val('margin')}</code>}</span>
      <div className={i.boxTop}>{side('margin', 'top')}</div>
      <div className={i.boxMid}>
        {side('margin', 'left')}
        <div className={i.boxPad}>
          <span className={i.boxLabel}>padding {val('padding') && <code>{val('padding')}</code>}</span>
          <div className={i.boxTop}>{side('padding', 'top')}</div>
          <div className={i.boxMid}>
            {side('padding', 'left')}
            <div className={i.boxContent}>
              <BoxInput prop="width" value={val('width')} placeholder={val('width') ? '' : 'auto'} onSet={onSet} wide />
              ×
              <BoxInput prop="height" value={val('height')} placeholder={String(Math.round(parseFloat(cs.height) || 0))} onSet={onSet} wide />
            </div>
            {side('padding', 'right')}
          </div>
          <div className={i.boxTop}>{side('padding', 'bottom')}</div>
        </div>
        {side('margin', 'right')}
      </div>
      <div className={i.boxTop}>{side('margin', 'bottom')}</div>
    </div>
  );
}

function BoxInput({ prop, value, placeholder, onSet, wide }: { prop: string; value: string; placeholder: string; onSet(p: string, v: string, key?: string): void; wide?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft.trim() !== value) {
      const v = draft.trim();
      onSet(prop, /^-?\d*\.?\d+$/.test(v) && v !== '0' ? `${v}px` : v);
    }
    setDraft(null);
  };
  return (
    <input
      className={wide ? i.boxInputWide : i.boxInput}
      value={draft ?? value}
      placeholder={placeholder}
      title={`${propInfo(prop).label}（${prop}）`}
      aria-label={propInfo(prop).label}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
        if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}

function AddProp({ onAdd, onCancel }: { onAdd(p: string, v: string): void; onCancel(): void }) {
  const [prop, setProp] = useState('');
  const [value, setValue] = useState('');
  return (
    <form
      className={i.addForm}
      onSubmit={(e) => {
        e.preventDefault();
        if (prop.trim() && value.trim()) onAdd(prop.trim().toLowerCase(), value.trim());
      }}
    >
      <input className={i.input} list="pe-props" value={prop} onChange={(e) => setProp(e.target.value)} placeholder="プロパティ（例：gap・影）" autoFocus aria-label="プロパティ" />
      <datalist id="pe-props">
        {COMMON_PROPS.map((p) => (
          <option key={p} value={p}>
            {propInfo(p).label}
          </option>
        ))}
      </datalist>
      <input className={i.input} value={value} onChange={(e) => setValue(e.target.value)} placeholder="値（例：16px）" aria-label="値" onKeyDown={(e) => e.key === 'Escape' && onCancel()} />
      <div className={i.addBtns}>
        <button type="submit">追加</button>
        <button type="button" onClick={onCancel}>
          やめる
        </button>
      </div>
    </form>
  );
}
