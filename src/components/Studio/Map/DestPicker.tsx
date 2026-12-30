// 行き先の選び方（全体図・ページ詳細・リンク一覧・つないでいる途中の帯・Enter で共通）。
// 縮小画像・ページ名・ファイル・書き込む href・今の行き先の印・ページの中の場所（#）・変更前後を見てから選ぶ
import { useEffect, useMemo, useRef, useState } from 'react';
import { anchorsOf, locate, nextHref, targetOf, writeHref, type LinkItem } from '../../../doc/links';
import { useFlowView } from '../../../store/flowView';
import { docOf, useStudio } from '../../../store/studio';
import { PageThumb } from './PagesCanvas';
import { connect, disconnect } from './flowOps';
import type { FlowModel } from './flowModel';
import s from '../Studio.module.css';
import f from './Flow.module.css';

const fv = () => useFlowView.getState();

interface Cand {
  key: string;
  name: string;
  concept: boolean;
}

// この href にしたときの開始タグ（変更前後の表示用）
export function previewTag(item: LinkItem, href: string | null): string | null {
  const src = useStudio.getState().project?.files[item.file];
  if (src === undefined) return null;
  const n = locate(src, targetOf(item), docOf);
  if (!n) return null;
  const out = writeHref(src, n, href);
  return out.slice(n.start, n.tagEnd + (out.length - src.length));
}

// href の「?…」「#…」の部分（なければ空）
export function droppedParts(href: string): string {
  const q = /\?[^#]*/.exec(href)?.[0] ?? '';
  const h = /#.*/.exec(href)?.[0] ?? '';
  return [q && `「${q}」`, h && `「${h}」`].filter(Boolean).join('と');
}

export function DestPicker({ model }: { model: FlowModel }) {
  const linkId = useFlowView((x) => x.picker);
  const item = linkId ? model.byId.get(linkId) ?? null : null;
  if (!item) return null;
  return <Picker key={item.id} model={model} item={item} />;
}

function Picker({ model, item }: { model: FlowModel; item: LinkItem }) {
  const base = model.base;
  const tent = model.tentOf.get(item.id);
  const current = tent?.to ?? (item.kind === 'page' || item.kind === 'anchor' ? item.to : null);
  const [q, setQ] = useState('');
  const cands: Cand[] = useMemo(() => {
    const t = q.trim().toLowerCase();
    return base.nodes
      .filter((n) => !t || n.name.toLowerCase().includes(t) || (n.file ?? '').toLowerCase().includes(t))
      .map((n) => ({ key: n.key, name: n.name, concept: n.kind === 'concept' }));
  }, [base.nodes, q]);
  const [at, setAt] = useState(() => Math.max(0, cands.findIndex((c) => c.key === current)));
  const [hash, setHash] = useState<string | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  // 閉じたら、開く前にフォーカスがあった所（リンク一覧の行など）へ戻す。読み上げソフトで今いる場所を見失わないように
  const [back] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    input.current?.focus();
    return () => {
      requestAnimationFrame(() => {
        if (back?.isConnected && (document.activeElement === document.body || !document.activeElement)) back.focus({ preventScroll: true });
      });
    };
  }, [back]);
  useEffect(() => {
    if (at >= cands.length) setAt(Math.max(0, cands.length - 1));
  }, [cands.length]);
  const cur = cands[at] ?? null;
  useEffect(() => setHash(undefined), [cur?.key]);
  const close = () => fv().set({ picker: null });
  const href = cur && !cur.concept ? nextHref(item, cur.key, hash) : null;
  const after = cur && !cur.concept ? previewTag(item, href) : cur?.concept ? previewTag(item, null) : null;
  const anchors = cur && !cur.concept ? anchorsOf(model.files[cur.key] ?? '', docOf) : [];
  // 別のページへ付け替えると、今の href の ? と # は引き継がない（同じページなら残す）。何が外れるかを書いておく
  const dropped = cur && !cur.concept && cur.key !== current && item.href ? droppedParts(item.href) : '';

  const choose = async (c: Cand | null, h?: string) => {
    if (!c) return;
    close();
    await connect(model, item, c.concept ? { kind: 'concept', key: c.key } : { kind: 'page', file: c.key, hash: h });
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setAt((x) => Math.min(cands.length - 1, x + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((x) => Math.max(0, x - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void choose(cur, hash);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
    }
  };
  return (
    <div className={f.pickerBack} onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div className={f.picker} role="dialog" aria-modal="true" aria-label="行き先を選ぶ" onKeyDown={onKey}>
        <div className={f.pickerHead}>
          <div>
            <b>行き先を選ぶ</b>　「{item.text}」<span className={f.mono}>（{item.file}:{item.line}・{item.section}）</span>
          </div>
          <input ref={input} value={q} onChange={(e) => setQ(e.target.value)} placeholder="ページ名・ファイル名で探す（↑↓ で選び、Enter で決定）" aria-label="行き先のページを探す" />
        </div>
        <div className={f.pickerBody}>
          {/* ポインターを動かしたときだけ候補を選ぶ（開いた直後にポインターの下にある候補で、今の行き先の選択が変わらないように） */}
          <div className={f.cands} role="listbox" aria-label="行き先の候補">
            {cands.map((c, i) => (
              <button key={c.key} type="button" role="option" className={f.cand} aria-selected={i === at} onMouseMove={() => i !== at && setAt(i)} onClick={() => void choose(c, i === at ? hash : undefined)}>
                <span className={f.mini}>{c.concept ? <span style={{ fontSize: 10, color: 'var(--s-text3)', padding: 4, display: 'block' }}>構想</span> : <PageThumb file={c.key} width={72} height={46} />}</span>
                <span className={f.info}>
                  <b>{c.concept ? `構想：${c.name}` : c.name}</b>
                  <small>{c.concept ? '仮接続（HTML には書きません）' : `${c.key}　→ href="${nextHref(item, c.key)}"`}</small>
                </span>
                {c.key === current && <span className={`${f.badge} ${f.b_ok}`}>今の行き先</span>}
                {c.key === item.file && <span className={`${f.badge} ${f.b_none}`}>このページ</span>}
              </button>
            ))}
            {!cands.length && <div className={f.empty}>見つかりません</div>}
          </div>
          <div className={f.side}>
            {cur && !cur.concept && (
              <>
                <h4>ページの中の場所（#）</h4>
                <button type="button" className={f.anchor} aria-pressed={hash === undefined} onClick={() => setHash(undefined)}>
                  {current === cur.key && item.hash ? `今のまま（#${item.hash}）` : 'ページの先頭（# なし）'}
                </button>
                {anchors.map((a) => (
                  <button key={a.id} type="button" className={f.anchor} aria-pressed={hash === a.id} onClick={() => setHash(a.id)}>
                    #{a.id} <span style={{ color: 'var(--s-text3)' }}>{a.label}</span>
                  </button>
                ))}
                {!anchors.length && <div style={{ color: 'var(--s-text3)' }}>id を持つ要素はありません</div>}
              </>
            )}
            {cur?.concept && <div className={f.mono} style={{ fontFamily: 'inherit' }}>構想ページへの仮接続は「サイト全体」の中だけに残ります。HTML の href は{item.href !== null ? '外します（確認が出ます）' : '書きません'}。</div>}
            <h4>href の変更</h4>
            <div className={f.diff}>
              <span>変更前</span>
              <code>{item.href ?? '（href なし）'}</code>
              <span>変更後</span>
              <code>{cur?.concept ? (item.href !== null ? '（href を外す）' : '（href なし）') : href ?? '—'}</code>
            </div>
            {dropped && <div style={{ color: 'var(--s-text3)', marginTop: 4 }}>別のページを選んだため、今の href の {dropped} は引き継ぎません（同じページを選び直すと残ります）</div>}
            <h4>書き込まれる行（{item.file}:{item.line}）</h4>
            <div className={f.diff}>
              <span>変更前</span>
              <code>{item.openTag}</code>
              <span>変更後</span>
              <code>{after ?? '（このリンクは HTML が変わったため、選び直してください）'}</code>
            </div>
          </div>
        </div>
        <div className={f.pickerFoot}>
          {(item.href !== null || tent) && (
            <button type="button" className={s.btn} onClick={() => { close(); void disconnect(model, item); }}>
              {item.href !== null ? 'つなぎ先を外す（href を外す）' : '仮接続を外す'}
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className={s.btn} onClick={close}>
            やめる（Esc）
          </button>
          <button type="button" className={`${s.btn} ${s.primary}`} disabled={!cur || !after} onClick={() => void choose(cur, hash)}>
            {cur ? `「${cur.name}」につなぐ` : 'つなぐ'}
          </button>
        </div>
      </div>
    </div>
  );
}
