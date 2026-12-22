// Page Flow のパネル：左のページ一覧、右の詳細（リンク元と行き先）、下のコード欄（HTML の行と href の簡易入力）
import { useLayoutEffect, useRef } from 'react';
import { STATUS_LABEL, classify, targetOf, type LinkItem } from '../../../doc/links';
import { useFlowView } from '../../../store/flowView';
import { useMapView } from '../../../store/mapView';
import { docOf, useStudio } from '../../../store/studio';
import { previewTag } from './DestPicker';
import { StatusMark } from './FlowCanvas';
import { destLabel } from './FlowList';
import { PageThumb } from './PagesCanvas';
import { applyDraft, dirtyDraft, disconnect, draftOf, openLinkInEditor, removeTent, revealPage, selectLink, selectPage, staleDraft } from './flowOps';
import type { FlowModel } from './flowModel';
import s from '../Studio.module.css';
import m from './Map.module.css';
import f from './Flow.module.css';

const fv = () => useFlowView.getState();

export function FlowPageList({ model }: { model: FlowModel }) {
  const page = useFlowView((x) => x.page);
  const mode = useFlowView((x) => x.mode);
  const sel = useFlowView((x) => x.sel);
  const selFile = sel ? model.byId.get(sel)?.file : null;
  const pick = (key: string) => {
    if (mode === 'page') {
      if (model.base.byKey.get(key)?.kind === 'page') fv().patch({ detail: key, page: key, sel: null });
      return;
    }
    void selectLink(model, null).then((ok) => ok && selectPage(key, true));
  };
  return (
    <aside className={`${m.panel} ${m.left}`} aria-label="ページ一覧">
      <div className={m.panelHead}>
        ページ一覧 <span className={m.n}>{model.base.nodes.length}</span>
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ left: false })} title="一覧を閉じる（[）" aria-label="一覧を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>
        {model.base.nodes.map((n) => {
          const ls = model.byFile.get(n.key) ?? [];
          const bad = ls.filter((l) => l.status === 'broken').length;
          const chk = ls.filter((l) => l.status === 'check').length;
          const none = ls.filter((l) => l.status === 'none' && !model.tentOf.has(l.id)).length;
          return (
            <button key={n.key} type="button" className={m.row} aria-selected={page === n.key || selFile === n.key} onClick={() => pick(n.key)} title={n.file ?? '構想ページ（HTML はまだありません）'}>
              <span className={m.name}>{n.kind === 'concept' ? `構想：${n.name}` : n.name}</span>
              <span style={{ display: 'flex', gap: 3, flex: 'none', fontSize: 11 }}>
                {n.kind === 'page' && <span style={{ color: 'var(--s-text3)' }}>{ls.length}</span>}
                {bad > 0 && <span className={`${f.badge} ${f.b_broken}`}>⚠{bad}</span>}
                {chk > 0 && <span className={`${f.badge} ${f.b_check}`}>?{chk}</span>}
                {none > 0 && <span className={`${f.badge} ${f.b_none}`}>○{none}</span>}
              </span>
            </button>
          );
        })}
      </div>
      <div className={m.panelFoot}>
        <span>リンク {model.counts.all}</span>
        <span>✓ {model.counts.ok}</span>
        <span>○ {model.counts.none}</span>
        <span className={model.counts.broken ? s.warnText : undefined}>⚠ {model.counts.broken}</span>
        <span>? {model.counts.check}</span>
      </div>
    </aside>
  );
}

export function FlowDetail({ model }: { model: FlowModel }) {
  const sel = useFlowView((x) => x.sel);
  const page = useFlowView((x) => x.page);
  const item = sel ? model.byId.get(sel) ?? null : null;
  return (
    <aside className={`${m.panel} ${m.right}`} aria-label="詳細">
      <div className={m.panelHead}>
        {item ? 'リンク' : page ? 'ページのリンク' : 'リンクの概要'}
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ right: false })} title="詳細を閉じる（]）" aria-label="詳細を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>{item ? <LinkDetail model={model} l={item} /> : page ? <PageLinks model={model} file={page} /> : <Overview model={model} />}</div>
    </aside>
  );
}

function Overview({ model }: { model: FlowModel }) {
  const go = (k: 'all' | 'none' | 'broken' | 'check' | 'ok') => fv().patch({ mode: 'list', filter: k });
  return (
    <div className={m.detail}>
      <dl className={f.kv}>
        <dt>リンク</dt>
        <dd>{model.counts.all} 件（HTML から読み取り）</dd>
        <dt>接続済み</dt>
        <dd>{model.counts.ok}</dd>
        <dt>未接続</dt>
        <dd>{model.counts.none}</dd>
        <dt>リンク切れ</dt>
        <dd className={model.counts.broken ? s.warnText : undefined}>{model.counts.broken}</dd>
        <dt>要確認</dt>
        <dd>{model.counts.check}</dd>
        <dt>仮接続</dt>
        <dd>{model.tents.length}（Map の中だけ）</dd>
      </dl>
      <div className={m.actions}>
        <button type="button" className={s.btn} onClick={() => go('broken')} disabled={!model.counts.broken}>リンク切れを見る</button>
        <button type="button" className={s.btn} onClick={() => go('none')} disabled={!model.counts.none}>未接続を見る</button>
        <button type="button" className={s.btn} onClick={() => go('check')} disabled={!model.counts.check}>要確認を見る</button>
      </div>
      <div className={m.note}>
        リンクの行き先は HTML の href が正本です。ここでつなぐと、その &lt;a&gt; の href だけを書き換えます（class・画像・ほかの属性はそのまま）。構想ページへの仮接続は Map の中だけに残り、HTML には書きません。
      </div>
    </div>
  );
}

function PageLinks({ model, file }: { model: FlowModel; file: string }) {
  const node = model.base.byKey.get(file);
  const ls = model.byFile.get(file) ?? [];
  const inc = model.incoming.get(file) ?? [];
  return (
    <div className={m.detail}>
      <div className={m.title}>{node?.kind === 'concept' ? `構想：${node.name}` : node?.name ?? file}</div>
      <div className={m.sub}>{node?.kind === 'concept' ? '構想ページ（HTML はまだありません）' : file}</div>
      {node?.kind === 'page' && (
        <div className={m.actions}>
          <button type="button" className={s.btn} onClick={() => fv().patch({ mode: 'page', detail: file })}>ページ詳細で見る</button>
        </div>
      )}
      <div className={m.sec}>
        <div className={m.secHead}>このページのリンク <span className={m.n}>{ls.length}</span></div>
        {ls.map((l) => (
          <button key={l.id} type="button" className={m.linkRow} onClick={() => void selectLink(model, l.id)} title={l.note}>
            <StatusMark l={l} tent={model.tentOf.has(l.id)} />
            <span className={m.name}>{l.text}</span>
            <span style={{ color: 'var(--s-text3)', fontSize: 11 }}>{destLabel(model, l)}</span>
          </button>
        ))}
        {!ls.length && <div className={m.hint}>リンクはありません</div>}
      </div>
      <div className={m.sec}>
        <div className={m.secHead}>このページへ来るリンク <span className={m.n}>{inc.length}</span></div>
        {inc.map((l) => (
          <button key={l.id} type="button" className={m.linkRow} onClick={() => void selectLink(model, l.id, { reveal: true })}>
            ← <span className={m.name}>{model.base.byKey.get(l.file)?.name ?? l.file}「{l.text}」</span>
          </button>
        ))}
        {model.tents.filter((x) => x.t.to === file).map((x, i) => (
          <div key={i} className={m.linkRow}>
            ◌ <span className={m.name}>{model.base.byKey.get(x.t.from)?.name ?? x.t.from}「{x.t.src?.text ?? 'ページ全体'}」（仮接続）</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function LinkDetail({ model, l }: { model: FlowModel; l: LinkItem }) {
  const tent = model.tentOf.get(l.id);
  const toPage = l.kind === 'page' && l.status === 'ok' && l.to ? l.to : null;
  return (
    <div className={m.detail}>
      <div className={m.title}>「{l.text}」</div>
      <div className={m.sub}>
        {model.base.byKey.get(l.file)?.name ?? l.file} › {l.section}
      </div>
      <div>
        <span className={`${f.badge} ${tent ? f.b_tent : f[`b_${l.status}`]}`}>
          <StatusMark l={l} tent={!!tent} />
          {tent ? '構想へ仮接続' : STATUS_LABEL[l.status]}
        </span>
      </div>
      <dl className={f.kv}>
        <dt>ファイル</dt>
        <dd className={f.mono}>
          {l.file} : {l.line} 行
        </dd>
        <dt>href</dt>
        <dd className={f.mono}>{l.href === null ? '（なし）' : l.href === '' ? '""（空）' : l.href}</dd>
        <dt>種類</dt>
        <dd>{l.image ? '画像のリンク' : /class="[^"]*(btn|button)/i.test(l.openTag) ? 'ボタンの形のリンク' : l.editable ? 'テキストのリンク' : 'JavaScript'}</dd>
        <dt>説明</dt>
        <dd>{tent ? '構想ページへ仮につないでいます（Map の中だけ。HTML には書いていません）' : l.note}</dd>
      </dl>
      <div className={m.secHead}>行き先</div>
      {tent ? (
        <div className={f.dest} style={{ borderStyle: 'dashed' }}>
          <span>◌ 構想：{model.base.byKey.get(tent.to)?.name ?? tent.to}</span>
        </div>
      ) : toPage ? (
        <div className={f.dest}>
          <span className={f.mini}>
            <PageThumb file={toPage} width={84} height={54} />
          </span>
          <span style={{ minWidth: 0 }}>
            <b>{model.base.byKey.get(toPage)?.name ?? toPage}</b>
            <div className={f.mono} style={{ color: 'var(--s-text3)' }}>
              {toPage}
              {l.hash ? `#${l.hash}` : ''}
            </div>
          </span>
        </div>
      ) : (
        <div className={f.dest}>{destLabel(model, l)}</div>
      )}
      <div className={m.actions}>
        <button type="button" className={`${s.btn} ${s.primary}`} disabled={!l.editable} onClick={() => fv().set({ picker: l.id })} title="行き先を選ぶ（Enter）">
          行き先を選ぶ…
        </button>
        <button type="button" className={s.btn} onClick={() => fv().set({ connecting: { linkId: l.id, via: 'click' }, mode: 'graph' })} disabled={!l.editable} title="全体図で、行き先のカードを押してつなぐ">
          図から選ぶ
        </button>
        {l.href !== null && l.editable && (
          <button type="button" className={s.btn} onClick={() => void disconnect(model, l)} title="href 属性だけを外します（Delete）。中の文字・画像は残ります">
            つなぎ先を外す
          </button>
        )}
        {tent && (
          <button type="button" className={s.btn} onClick={() => removeTent(model, tent)}>
            仮接続を外す
          </button>
        )}
      </div>
      <div className={m.actions}>
        <button type="button" className={s.btn} onClick={() => openLinkInEditor(l)} title="Editor でこの要素とコードを開く（E）">
          Editor で開く
        </button>
        <button type="button" className={s.btn} onClick={() => fv().patch({ mode: 'page', detail: l.file })} title="ページ詳細（P）">
          ページで見る
        </button>
        <button type="button" className={s.btn} onClick={() => { fv().patch({ mode: 'graph' }); revealPage(l.file); }} title="全体図（G）">
          全体図で見る
        </button>
      </div>
    </div>
  );
}

// 下のコード欄：選んだリンクの HTML の行（href を強調）と、href だけの簡易入力（下書き）
export function FlowCode({ model }: { model: FlowModel }) {
  const sel = useFlowView((x) => x.sel);
  const open = useFlowView((x) => x.code);
  useFlowView((x) => x.drafts);
  const l = sel ? model.byId.get(sel) ?? null : null;
  const box = useRef<HTMLElement>(null);
  // 知らせ（画面下の黒い帯）がコード欄の「適用」を隠さないよう、コード欄の上に出す
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const put = () => root.style.setProperty('--toast-bottom', `${Math.max(28, window.innerHeight - el.getBoundingClientRect().top + 12)}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(el);
    window.addEventListener('resize', put);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', put);
      root.style.removeProperty('--toast-bottom');
    };
  }, [open]);
  if (!open) return null;
  return (
    <section ref={box} className={f.code} aria-label="コード（選んだリンク）">
      {l ? <CodeBody key={l.id} model={model} l={l} /> : (
        <div className={f.codeHead}>
          <span className={f.grow} style={{ color: 'var(--s-text3)' }}>リンクを選ぶと、ここに HTML の行と href が出ます</span>
          <button type="button" className={s.iconBtn} onClick={() => fv().patch({ code: false })} title="コード欄を閉じる（C）" aria-label="コード欄を閉じる">
            ×
          </button>
        </div>
      )}
    </section>
  );
}

function CodeBody({ model, l }: { model: FlowModel; l: LinkItem }) {
  const project = useStudio((x) => x.project)!;
  const session = useStudio((x) => x.saveSession);
  const src = model.files[l.file] ?? '';
  const draft = draftOf(l.id);
  const value = draft ? draft.value : l.href ?? '';
  const dirty = !!dirtyDraft(model, l.id);
  const stale = staleDraft(model, l.id);
  const input = useRef<HTMLInputElement>(null);
  // 表示する行：開始タグの前後 1 行
  const node = docOf(src).all.find((n) => n.start === l.start);
  const tagEnd = node?.tagEnd ?? l.start + l.openTag.length;
  const lineStart = (off: number) => src.lastIndexOf('\n', off - 1) + 1;
  let from = lineStart(l.start);
  from = from > 0 ? lineStart(from - 1) : from;
  let to = src.indexOf('\n', tagEnd);
  to = to < 0 ? src.length : to;
  const next = src.indexOf('\n', to + 1);
  to = next < 0 ? src.length : next;
  const hl = node?.attrLoc.href;
  const firstLine = l.line - (lineStart(l.start) === from ? 0 : 1);
  const lines = src.slice(from, to).split('\n');
  let off = from;
  const resolved = value.trim() ? classify(l.file, value.trim(), project.files, docOf, project.assets) : null;
  const after = dirty && !stale ? previewTag(l, value.trim()) : null;
  const setValue = (v: string) => fv().setDraft({ linkId: l.id, base: draft?.base ?? targetOf(l), page: draft?.page ?? project.files[l.file] ?? '', value: v, session }, l.id);
  return (
    <>
      <div className={f.codeHead}>
        <b className={f.mono}>
          {l.file} : {l.line}
        </b>
        <span className={f.grow}>「{l.text}」 › {l.section}</span>
        {dirty && <span className={`${f.badge} ${f.b_draft}`}>● 未確定</span>}
        {stale && <span className={`${f.badge} ${f.b_broken}`}>古い下書き</span>}
        <button type="button" className={s.btn} onClick={() => openLinkInEditor(l)} title="Editor でこの要素とコードを開く（E）">
          Editor で開く
        </button>
        <button type="button" className={s.iconBtn} onClick={() => fv().patch({ code: false })} title="コード欄を閉じる（C）。下書きは消えません" aria-label="コード欄を閉じる">
          ×
        </button>
      </div>
      <pre className={f.lines}>
        {lines.map((t, i) => {
          const a = off;
          off += t.length + 1;
          const hot = a + t.length >= l.start && a <= tagEnd;
          const parts: React.ReactNode[] = [];
          if (hl && hl[0] < a + t.length && hl[1] > a) {
            const s0 = Math.max(0, hl[0] - a);
            const s1 = Math.min(t.length, hl[1] - a);
            parts.push(t.slice(0, s0), <span key="h" className={f.hrefMark}>{t.slice(s0, s1)}</span>, t.slice(s1));
          } else parts.push(t);
          return (
            <div key={i} className={`${f.line} ${hot ? f.hot : ''}`}>
              <span className={f.no}>{firstLine + i}</span>
              <span>{parts}</span>
            </div>
          );
        })}
      </pre>
      <div className={f.quick}>
        <b style={{ fontSize: 12 }}>href</b>
        <input
          ref={input}
          className={dirty ? f.dirty : undefined}
          value={value}
          disabled={!l.editable}
          placeholder={l.href === null ? '（href なし）行き先を入力（例：rooms.html、booking.html#dates）' : ''}
          aria-label="href（行き先）を入力"
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              if (dirty) applyDraft(model, l.id);
            } else if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              fv().setDraft(null, l.id);
              input.current?.blur();
            }
          }}
        />
        <button type="button" className={`${s.btn} ${s.primary}`} disabled={!dirty || stale || !value.trim()} onClick={() => applyDraft(model, l.id)} title="HTML に書き込む（Enter）。元に戻すで戻せます">
          適用
        </button>
        <button type="button" className={s.btn} disabled={!draft} onClick={() => fv().setDraft(null, l.id)} title="下書きを取り消す（Esc）">
          キャンセル
        </button>
        <span className={f.resolve}>
          {!l.editable ? (
            <span style={{ color: 'var(--s-text3)' }}>JavaScript などで動くため、ここでは書き換えません</span>
          ) : stale ? (
            <span className={s.warnText}>下書きのあとでこのページの HTML が変わりました。上書きしないよう、適用できません（キャンセルして入力し直すか、元に戻すで戻せば適用できます）</span>
          ) : resolved ? (
            resolved.status === 'ok' ? (
              <span style={{ color: 'var(--s-ok)' }}>✓ {resolved.kind === 'page' ? `つながる：${model.base.byKey.get(resolved.to!)?.name ?? resolved.to}${resolved.hash ? ` #${resolved.hash}` : ''}` : resolved.note}</span>
            ) : (
              <span className={resolved.status === 'broken' ? s.warnText : undefined}>✕ {resolved.note}</span>
            )
          ) : null}
        </span>
        {after && (
          <div className={f.diff}>
            <span>変更前</span>
            <code>{l.openTag}</code>
            <span>変更後</span>
            <code>{after}</code>
          </div>
        )}
      </div>
    </>
  );
}
