// Pages の左（ページ一覧）と右（選んだものの詳細）
import { useEffect, useRef, useState } from 'react';
import { conceptKey, descendants, groupOf, intrudersOf, packGroup, setGroup, setParent } from '../../../doc/map';
import { useMapView } from '../../../store/mapView';
import { ICONS } from '../../Shell/icons';
import { Icon } from '../../common/Fields';
import { commitMap, groupKey, isGroupKey, isMemoKey, memoKey, type MapModel } from './model';
import { deleteSelection, duplicate, groupSelection, matches, openInEditor, renamePage, select } from './ops';
import { PageThumb } from './PagesCanvas';
import { openInFiles } from './filesModel';
import s from '../Studio.module.css';
import m from './Map.module.css';
import { toast } from '../../common/Toast';
import { undoAction } from '../undoToast';

const mv = () => useMapView.getState();

// ---------- 左：ページ一覧（グループごと） ----------
export function PageListPanel({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const q = useMapView((x) => x.q);
  const collapsed = useMapView((x) => x.collapsed);
  const inGroup = new Set(model.map.groups.flatMap((g) => g.members));
  const show = (k: string) => matches(model, k, q);
  const issues = model.nodes.filter((n) => n.file && model.broken.get(n.file)?.length);
  const row = (k: string, top: boolean) => {
    const n = model.byKey.get(k);
    if (!n || !show(k)) return null;
    const broken = n.file ? model.broken.get(n.file)?.length ?? 0 : 0;
    return (
      <button
        key={k}
        type="button"
        className={`${m.row} ${top ? m.top : ''}`}
        aria-selected={sel.includes(k)}
        onClick={(e) => (e.shiftKey || e.ctrlKey || e.metaKey ? mv().select(sel.includes(k) ? sel.filter((x) => x !== k) : [...sel, k]) : select(k))}
        onDoubleClick={() => n.file && openInEditor(n.file)}
        title={n.file ? `${n.name}（${n.file}）　ダブルクリックすると「ページを作る」で開く` : `構想ページ「${n.name}」`}
      >
        <Icon path={n.kind === 'concept' ? ICONS.wand : k === 'index.html' ? ICONS.home : ICONS.pages} size={14} />
        <span className={m.name}>{n.name}</span>
        {n.kind === 'concept' ? <span className={`${m.badge} ${m.concept}`}>構想</span> : <span className={m.file}>{n.file}</span>}
        {broken > 0 && <span className={`${m.badge} ${m.warn}`} title="リンク切れ">⚠ {broken}</span>}
      </button>
    );
  };
  const free = model.nodes.filter((n) => !inGroup.has(n.key));
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="ページ一覧">
      <div className={m.panelHead}>
        ページ一覧 <span className={m.n}>{model.nodes.filter((n) => n.kind === 'page').length}</span>
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => mv().patch({ left: false })} title="一覧を閉じる（[）" aria-label="一覧を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>
        {model.map.groups.map((g) => {
          const open = !collapsed.includes(g.id);
          const members = g.members.filter((k) => model.byKey.has(k));
          if (q.trim() && !members.some(show)) return null;
          return (
            <div key={g.id}>
              <button type="button" className={m.groupRow} aria-selected={sel.includes(groupKey(g.id))} onClick={() => mv().select([groupKey(g.id)])} title="グループ（「サイト全体」の中だけの整理）">
                <span
                  className={m.twisty}
                  role="button"
                  aria-label={open ? 'たたむ' : '開く'}
                  onClick={(e) => {
                    e.stopPropagation();
                    mv().patch({ collapsed: open ? [...collapsed, g.id] : collapsed.filter((x) => x !== g.id) });
                  }}
                >
                  {open ? '▼' : '▶'}
                </span>
                <Icon path={ICONS.group} size={13} />
                <span className={m.name}>{g.name}</span>
                <span className={m.n} style={{ fontWeight: 400 }}>{members.length}</span>
              </button>
              {open && members.map((k) => row(k, false))}
            </div>
          );
        })}
        {free.length > 0 && model.map.groups.length > 0 && <div className={m.secTitle}>グループに入っていないページ</div>}
        {free.map((n) => row(n.key, true))}
        {q.trim() && !model.nodes.some((n) => show(n.key)) && <p className={s.empty}>「{q}」に合うページはありません</p>}
      </div>
      <div className={m.panelFoot}>
        <span>{model.nodes.filter((n) => n.kind === 'page').length} ページ</span>
        <span>構想 {model.map.concepts.length}</span>
        <span>メモ {model.map.memos.length}</span>
        {issues.length > 0 && <span className={s.warnText}>⚠ 要確認 {issues.length}</span>}
      </div>
    </aside>
  );
}

// ---------- 右：詳細 ----------
export function DetailPanel({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const one = sel.length === 1 ? sel[0] : null;
  let body: React.ReactNode;
  let title = 'サイトの概要';
  if (sel.length > 1) {
    title = `${sel.length} 件を選択中`;
    body = <MultiDetail model={model} />;
  } else if (one && isMemoKey(one)) {
    title = 'メモ';
    body = <MemoDetail model={model} k={one} />;
  } else if (one && isGroupKey(one)) {
    title = 'グループ';
    body = <GroupDetail model={model} k={one} />;
  } else if (one && model.byKey.get(one)?.kind === 'concept') {
    title = '構想ページ';
    body = <ConceptDetail model={model} k={one} />;
  } else if (one && model.byKey.get(one)?.kind === 'page') {
    title = 'ページ';
    body = <PageDetail model={model} file={one} />;
  } else body = <Overview model={model} />;
  return (
    <aside className={`${m.panel} ${m.right}`} aria-label="詳細">
      <div className={m.panelHead}>
        {title}
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => mv().patch({ right: false })} title="詳細を閉じる（]）" aria-label="詳細を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody} style={{ padding: 0 }}>
        {body}
      </div>
    </aside>
  );
}

function Overview({ model }: { model: MapModel }) {
  const issues = model.nodes.filter((n) => n.file && model.broken.get(n.file)?.length);
  return (
    <div className={m.detail}>
      <dl className={m.stats}>
        <dt>ページ</dt>
        <dd>{model.nodes.filter((n) => n.kind === 'page').length} 件</dd>
        <dt>構想</dt>
        <dd>{model.map.concepts.length} 件（HTML はまだありません）</dd>
        <dt>グループ</dt>
        <dd>{model.map.groups.length} 件（「サイト全体」の中だけの整理）</dd>
        <dt>リンク</dt>
        <dd>{model.links.filter((l) => !l.broken).length} 本（HTML から読み取り）</dd>
      </dl>
      {issues.length > 0 && (
        <div className={m.sec}>
          <div className={m.secHead}>
            要確認 <span className={m.n}>{issues.length}</span>
          </div>
          {issues.map((n) => (
            <button key={n.key} type="button" className={m.linkRow} onClick={() => select(n.key)}>
              <span className={`${m.badge} ${m.warn}`}>⚠ リンク切れ {model.broken.get(n.file!)!.length}</span>
              <span className={m.name}>{n.name}</span>
            </button>
          ))}
        </div>
      )}
      <div className={m.note}>
        カードを選ぶと、ここに詳細と操作が出ます。カードを動かしても、ファイルやリンクは変わりません。親子とグループは「サイト全体」の中だけの整理です。実際のリンクは HTML から読み取っています（リンクを直すのは、これから作るページのつながりで行います）。
      </div>
    </div>
  );
}

// 親ページとグループ（ページ・構想で共通）
function Organize({ model, k }: { model: MapModel; k: string }) {
  const parent = model.map.parent[k] ?? '';
  const group = groupOf(model.map, k)?.id ?? '';
  const ban = descendants(model.map, k);
  const candidates = model.nodes.filter((n) => n.key !== k && !ban.has(n.key));
  return (
    <div className={m.sec}>
      <div className={m.secHead}>整理（「サイト全体」の中だけ）</div>
      <label className={m.field}>
        親ページ（論理的な親子。リンクやフォルダは変わりません）
        <select value={parent} onChange={(e) => commitMap(model, (x) => setParent(x, k, e.target.value || null), '親ページの変更')} disabled={model.readOnly}>
          <option value="">なし（いちばん上）</option>
          {candidates.map((n) => (
            <option key={n.key} value={n.key}>
              {n.name}
              {n.file ? `（${n.file}）` : '（構想）'}
            </option>
          ))}
        </select>
      </label>
      <label className={m.field}>
        グループ（カードの位置は変わりません）
        <select value={group} onChange={(e) => commitMap(model, (x) => setGroup(x, k, e.target.value || null), e.target.value ? 'グループへの所属の変更' : 'グループから外す', { view: mv().view ?? undefined })} disabled={model.readOnly}>
          <option value="">なし</option>
          {model.map.groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

function LinkList({ model, file }: { model: MapModel; file: string }) {
  const out = model.links.filter((l) => l.from === file);
  const inn = model.links.filter((l) => l.to === file && !l.broken);
  const name = (f: string) => model.byKey.get(f)?.name ?? f;
  // 行にフォーカス（Tab キー）・ポインターがあるあいだ、その線を 1 本だけ強調する
  const hot = (key: string) => ({
    onFocus: () => useMapView.setState({ hotLink: key }),
    onBlur: () => useMapView.setState({ hotLink: null }),
    onMouseEnter: () => useMapView.setState({ hotLink: key }),
    onMouseLeave: () => useMapView.setState({ hotLink: null }),
  });
  useEffect(() => () => useMapView.setState({ hotLink: null }), [file]);
  return (
    <>
      <div className={m.sec}>
        <div className={m.secHead}>
          リンク先（このページから出る） <span className={m.n}>{out.length}</span>
        </div>
        {out.length === 0 && <span className={m.hint}>ありません</span>}
        {out.map((l) => (
          <button key={l.to} type="button" className={m.linkRow} {...(l.broken ? {} : hot(`${l.from}>${l.to}`))} onClick={() => !l.broken && select(l.to)} title={l.broken ? `${l.to} が見つかりません` : `${name(l.to)} を選ぶ`}>
            {l.broken ? <span className={`${m.badge} ${m.warn}`}>⚠ リンク切れ</span> : <span>→</span>}
            <span className={m.name}>{l.broken ? l.to : name(l.to)}</span>
            {l.count > 1 && <span className={m.hint}>{l.count} か所</span>}
          </button>
        ))}
      </div>
      <div className={m.sec}>
        <div className={m.secHead}>
          リンク元（このページへ来る） <span className={m.n}>{inn.length}</span>
        </div>
        {inn.length === 0 && <span className={m.hint}>{file === 'index.html' ? 'ありません（トップページ）' : 'ほかのページからのリンクはありません'}</span>}
        {inn.map((l) => (
          <button key={l.from} type="button" className={m.linkRow} {...hot(`${l.from}>${l.to}`)} onClick={() => select(l.from)}>
            <span>←</span>
            <span className={m.name}>{name(l.from)}</span>
            {l.count > 1 && <span className={m.hint}>{l.count} か所</span>}
          </button>
        ))}
        <span className={m.hint}>リンクは HTML の &lt;a href&gt; から読み取っています。直すのはページのつながりです。</span>
      </div>
    </>
  );
}

function PageDetail({ model, file }: { model: MapModel; file: string }) {
  const n = model.byKey.get(file)!;
  return (
    <div className={m.detail}>
      <div className={`${m.thumb} ${m.bigThumb}`}>
        <PageThumb file={file} width={278} height={150} />
      </div>
      <div>
        <h3 className={m.title}>{n.name}</h3>
        <div className={m.sub}>{file}</div>
      </div>
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => openInEditor(file)} title="「ページを作る」でこのページを開く（Enter）">
          <Icon path={ICONS.open} size={14} />「ページを作る」で開く
        </button>
        <button type="button" className={s.btn} onClick={() => openInFiles(file)} title="ファイルで、このページが読むファイル（CSS・画像など）と、このページへのリンクを見る">
          ファイルで見る
        </button>
        <button type="button" className={s.btn} onClick={() => void renamePage(file)} title="ファイル名を変え、ほかのページからのリンクも書き換えます（1 回で元に戻せます）">
          名前を変える
        </button>
        <button type="button" className={s.btn} onClick={() => void duplicate(file)}>
          <Icon path={ICONS.duplicate} size={13} /> 複製
        </button>
        <button type="button" className={`${s.btn} ${m.danger}`} onClick={() => void deleteSelection(model)} title="ページ（HTML ファイル）を削除します。確認が出ます">
          <Icon path={ICONS.delete} size={13} /> 削除
        </button>
      </div>
      <LinkList model={model} file={file} />
      <Organize model={model} k={file} />
    </div>
  );
}

// 文字の入力欄：入力中は 1 回の変更にまとめる（同じ key）。Map の情報だけを書き換える
function TextField({ label, value, onCommit, area, k, readOnly }: { label: string; value: string; onCommit(v: string): void; area?: boolean; k: string; readOnly: boolean }) {
  const [text, setText] = useState(value);
  const focusSeq = useMapView((x) => x.focusSeq);
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  useEffect(() => setText(value), [value, k]);
  useEffect(() => {
    if (focusSeq) ref.current?.focus();
  }, [focusSeq]);
  const props = {
    ref,
    value: text,
    disabled: readOnly,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setText(e.target.value);
      onCommit(e.target.value);
    },
  };
  return (
    <label className={m.field}>
      {label}
      {area ? <textarea {...props} /> : <input {...props} />}
    </label>
  );
}

function ConceptDetail({ model, k }: { model: MapModel; k: string }) {
  const c = model.map.concepts.find((x) => conceptKey(x.id) === k)!;
  const edit = (patch: { name?: string; note?: string }, what: string) =>
    commitMap(model, (x) => ({ ...x, concepts: x.concepts.map((y) => (y.id === c.id ? { ...y, ...patch, ...(patch.note === '' ? { note: undefined } : {}) } : y)) }), what, { key: `concept:${c.id}:${what}` });
  return (
    <div className={m.detail}>
      <div className={m.note}>まだ HTML のないページの案です。HTML・リンク・書き出しには入りません。</div>
      <TextField k={k} label="ページの名前" value={c.name} onCommit={(v) => v.trim() && edit({ name: v }, '構想ページの名前の変更')} readOnly={model.readOnly} />
      <TextField k={k} label="メモ（どんなページにするか）" value={c.note ?? ''} onCommit={(v) => edit({ note: v }, '構想ページのメモの変更')} area readOnly={model.readOnly} />
      <Organize model={model} k={k} />
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${m.danger}`} onClick={() => void deleteSelection(model)}>
          <Icon path={ICONS.delete} size={13} /> 構想ページを削除
        </button>
      </div>
    </div>
  );
}

function MemoDetail({ model, k }: { model: MapModel; k: string }) {
  const x = model.map.memos.find((y) => memoKey(y.id) === k);
  if (!x) return null;
  return (
    <div className={m.detail}>
      <TextField k={k} label="メモ（「サイト全体」の中だけ。HTML には入りません）" value={x.text} area onCommit={(v) => commitMap(model, (mp) => ({ ...mp, memos: mp.memos.map((y) => (y.id === x.id ? { ...y, text: v } : y)) }), 'メモの書き換え', { key: `memo:${x.id}` })} readOnly={model.readOnly} />
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${m.danger}`} onClick={() => void deleteSelection(model)}>
          <Icon path={ICONS.delete} size={13} /> メモを削除
        </button>
      </div>
    </div>
  );
}

function GroupDetail({ model, k }: { model: MapModel; k: string }) {
  const g = model.map.groups.find((x) => groupKey(x.id) === k);
  if (!g) return null;
  const inside = intrudersOf(model.map, g.members);
  return (
    <div className={m.detail}>
      <TextField k={k} label="グループの名前" value={g.name} onCommit={(v) => v.trim() && commitMap(model, (mp) => ({ ...mp, groups: mp.groups.map((y) => (y.id === g.id ? { ...y, name: v } : y)) }), 'グループの名前の変更', { key: `group:${g.id}` })} readOnly={model.readOnly} />
      <div className={m.sec}>
        <div className={m.secHead}>
          入っているカード <span className={m.n}>{g.members.length}</span>
        </div>
        {g.members.map((x) => (
          <button key={x} type="button" className={m.linkRow} onClick={() => select(x)}>
            <span className={m.name}>{model.byKey.get(x)?.name ?? x}</span>
          </button>
        ))}
      </div>
      {inside.length > 0 && (
        <div className={m.notice}>
          ⚠ グループの枠に、グループに入っていないカードが {inside.length} 枚入って見えます（{inside.slice(0, 3).map((x) => (x.startsWith('m:') ? 'メモ' : model.byKey.get(x)?.name ?? x)).join('、')}{inside.length > 3 ? ' など' : ''}）。
          <button type="button" className={s.btn} disabled={model.readOnly} onClick={() => commitMap(model, (mp) => packGroup(mp, g.members).map, `グループ「${g.name}」のカードを詰めて並べ直す`) && toast.ok('グループのカードを詰めて並べ直しました', undoAction())} title="グループのカードだけを、ほかのカードと重ならない場所に詰めて並べます（1 回で元に戻せます）">
            詰めて並べ直す
          </button>
        </div>
      )}
      <div className={m.note}>グループは「サイト全体」の中だけの整理です。フォルダやファイル名、リンクは変わりません。</div>
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${m.danger}`} onClick={() => void deleteSelection(model)} title="グループをやめます。中のカードはそのまま残ります">
          グループを解除
        </button>
      </div>
    </div>
  );
}

function MultiDetail({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const cards = sel.filter((k) => model.byKey.has(k));
  return (
    <div className={m.detail}>
      <span className={m.hint}>カードをドラッグすると、選んだものをまとめて動かせます。</span>
      <div className={m.actions}>
        <button type="button" className={s.btn} onClick={() => void groupSelection(model)} disabled={!cards.length || model.readOnly}>
          <Icon path={ICONS.group} size={13} /> グループにまとめる
        </button>
        <button type="button" className={s.btn} onClick={() => commitMap(model, (mp) => cards.reduce((acc, k) => setGroup(acc, k, null), mp), 'グループから外す', { view: mv().view ?? undefined })} disabled={!cards.length || model.readOnly}>
          グループから外す
        </button>
      </div>
    </div>
  );
}
