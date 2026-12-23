// リンク一覧：サイトの中のリンクを 1 行ずつ点検する。状態で絞り込み、行から行き先を選び直す・全体図やページ詳細のその場所へ移る
import { useEffect, useRef } from 'react';
import { STATUS_LABEL, type LinkItem } from '../../../doc/links';
import { useFlowView, type FlowFilter } from '../../../store/flowView';
import { useMapView } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { StatusMark } from './FlowCanvas';
import { dirtyDraft, removeTent, revealPage, selectLink } from './flowOps';
import type { FlowModel } from './flowModel';
import s from '../Studio.module.css';
import f from './Flow.module.css';

const fv = () => useFlowView.getState();

const FILTERS: [FlowFilter, string][] = [
  ['all', 'すべて'],
  ['ok', '接続済み'],
  ['none', '未接続'],
  ['broken', 'リンク切れ'],
  ['check', '要確認'],
];

export function destLabel(model: FlowModel, l: LinkItem): string {
  const tent = model.tentOf.get(l.id);
  if (tent) return `構想：${model.base.byKey.get(tent.to)?.name ?? tent.to}（仮接続）`;
  if (l.kind === 'page' && l.to) return `${model.base.byKey.get(l.to)?.name ?? l.to}${l.hash ? ` #${l.hash}` : ''}`;
  if (l.kind === 'anchor') return l.hash ? `このページ #${l.hash}` : 'このページの先頭';
  if (l.kind === 'external') return '外のサイト';
  if (l.kind === 'mail') return l.note;
  if (l.kind === 'file') return `ファイル ${l.to ?? ''}`;
  if (l.kind === 'none') return '—';
  return l.note;
}

export function matchesLink(l: LinkItem, q: string, model: FlowModel): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  return [l.text, l.file, l.href ?? '', model.base.byKey.get(l.file)?.name ?? '', l.section].some((x) => x.toLowerCase().includes(t));
}

export function FlowList({ model }: { model: FlowModel }) {
  const filter = useFlowView((x) => x.filter);
  const sel = useFlowView((x) => x.sel);
  const q = useMapView((x) => x.q);
  useFlowView((x) => x.drafts);
  useStudio((x) => x.saveSession);
  const rows = model.items.filter((l) => (filter === 'all' || l.status === filter) && matchesLink(l, q, model));
  const lost = filter === 'all' || filter === 'check' ? model.lostTents : [];
  const body = useRef<HTMLTableSectionElement>(null);
  // 選んだ行が見えるように
  useEffect(() => {
    body.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [sel, filter]);
  // キーで選び直したら、その行へフォーカスを移す（読み上げソフトが新しい行を読む）
  const focusRow = (id: string) => requestAnimationFrame(() => body.current?.querySelector<HTMLElement>(`tr[data-row="${CSS.escape(id)}"]`)?.focus());
  const go = (i: number) => {
    const next = rows[Math.min(rows.length - 1, Math.max(0, i))];
    if (next) void selectLink(model, next.id).then((ok) => ok && focusRow(next.id));
  };
  const cur = rows.findIndex((l) => l.id === sel);
  const onRowKey = (e: React.KeyboardEvent, l: LinkItem) => {
    if (e.target !== e.currentTarget) return; // 行の中のボタンのキーはそのまま
    const i = rows.indexOf(l);
    const page = Math.max(1, Math.floor((e.currentTarget.closest(`.${f.tableWrap}`)?.clientHeight ?? 300) / 34) - 1);
    const to: Record<string, number> = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: rows.length - 1, PageDown: i + page, PageUp: i - page };
    if (e.key in to) {
      e.preventDefault();
      e.stopPropagation();
      go(to[e.key]);
    } else if (e.key === 'Enter' && !l.editable) {
      // 書き換えられないリンクは、行き先を選ぶ代わりにページ詳細のその場所へ
      e.preventDefault();
      e.stopPropagation();
      void selectLink(model, l.id, { mode: 'page' }).then((ok) => ok && fv().patch({ detail: l.file }));
    }
    // 書き換えられるリンクの Enter は、Page Flow 共通のキー（行き先を選ぶ）に任せる
  };
  // 読み上げ用の行の説明：状態、リンク元、表示の文字、行き先
  const speak = (l: LinkItem, tent: boolean, draft: boolean) =>
    `${tent ? '仮接続' : STATUS_LABEL[l.status]}${draft ? '・未確定の下書きあり' : ''}。リンク元 ${model.base.byKey.get(l.file)?.name ?? l.file}、「${l.text || '文字なし'}」、行き先 ${destLabel(model, l)}${l.editable ? '' : '（書き換えできません）'}`;
  return (
    <div className={f.list}>
      <div className={f.filters} role="group" aria-label="リンクの状態で絞り込む">
        {FILTERS.map(([k, t]) => (
          <button key={k} type="button" className={f.chip} aria-pressed={filter === k} onClick={() => fv().patch({ filter: k })}>
            {t} <b>{model.counts[k]}</b>
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <span style={{ color: 'var(--s-text3)', fontSize: 11.5 }} aria-live="polite">{q ? `「${q}」で絞り込み中・` : ''}{rows.length} 件</span>
      </div>
      <div className={f.tableWrap}>
        <table className={f.table} aria-label="リンクの一覧" aria-describedby="flow-list-keys">
          <caption id="flow-list-keys" className={f.srOnly}>
            ↑↓ で行を移る。Home・End で最初・最後、PageUp・PageDown で 1 画面ずつ。Enter で行き先を選ぶ（書き換えられないリンクはページ詳細で見る）。Tab で行のボタンへ
          </caption>
          <thead>
            <tr>
              <th>状態</th>
              <th>リンク元ページ</th>
              <th>表示の文字</th>
              <th>場所</th>
              <th>行き先</th>
              <th>href</th>
              <th>ファイル : 行</th>
              <th />
            </tr>
          </thead>
          <tbody ref={body}>
            {rows.map((l, i) => {
              const btn = sel === l.id ? 0 : -1; // ボタンに Tab で入れるのは今の行だけ
              const tent = model.tentOf.has(l.id);
              const draft = dirtyDraft(model, l.id);
              return (
                <tr
                  key={l.id}
                  data-row={l.id}
                  tabIndex={(cur < 0 ? i === 0 : sel === l.id) ? 0 : -1}
                  aria-label={speak(l, tent, !!draft)}
                  aria-selected={sel === l.id}
                  onKeyDown={(e) => onRowKey(e, l)}
                  onFocus={(e) => e.target === e.currentTarget && sel !== l.id && void selectLink(model, l.id)}
                  onClick={() => void selectLink(model, l.id)} onDoubleClick={() => void selectLink(model, l.id).then((ok) => ok && fv().set({ picker: l.id }))} title={l.note}>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <span className={`${f.badge} ${tent ? f.b_tent : f[`b_${l.status}`]}`}>
                      <StatusMark l={l} tent={tent} />
                      {tent ? '仮接続' : STATUS_LABEL[l.status]}
                    </span>
                    {draft && <span className={`${f.badge} ${f.b_draft}`} style={{ marginLeft: 4 }} title={`未確定：${draft.value}`}>● 未確定</span>}
                  </td>
                  <td className={f.cellText}>{model.base.byKey.get(l.file)?.name ?? l.file}</td>
                  <td className={f.cellText}>{l.text}</td>
                  <td className={f.cellText} style={{ maxWidth: 120, color: 'var(--s-text2)' }}>{l.section}</td>
                  <td className={f.cellText} style={{ maxWidth: 170 }}>{destLabel(model, l)}</td>
                  <td className={f.cellHref}>{l.href === null ? <span style={{ color: 'var(--s-text3)' }}>（なし）</span> : l.href === '' ? '""' : l.href}</td>
                  <td className={f.mono} style={{ whiteSpace: 'nowrap', color: 'var(--s-text2)' }}>{l.file} : {l.line}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" tabIndex={btn} className={`${s.btn} ${f.small}`} disabled={!l.editable} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id).then((ok) => ok && fv().set({ picker: l.id })); }} title={l.editable ? '行き先を選ぶ（href と変更前後を見てから選べます）' : 'JavaScript などで動くため、書き換えません'}>
                      行き先を選ぶ
                    </button>{' '}
                    <button type="button" tabIndex={btn} className={`${s.btn} ${f.small}`} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id, { mode: 'graph' }).then((ok) => ok && revealPage(l.file)); }} title="全体図のこのリンクへ">
                      全体図
                    </button>{' '}
                    <button type="button" tabIndex={btn} className={`${s.btn} ${f.small}`} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id, { mode: 'page' }).then((ok) => ok && fv().patch({ detail: l.file })); }} title="ページ詳細で、デザインの上のこのリンクを見る">
                      ページで見る
                    </button>
                  </td>
                </tr>
              );
            })}
            {lost.map((x, i) => (
              <tr key={`lost${i}`}>
                <td>
                  <span className={`${f.badge} ${f.b_check}`}>? 要確認</span>
                </td>
                <td className={f.cellText}>{model.base.byKey.get(x.t.from)?.name ?? x.t.from}</td>
                <td className={f.cellText}>{x.t.src?.text}</td>
                <td colSpan={4} style={{ color: 'var(--s-text2)' }}>
                  リンク元が見つからない、または同じ文字のリンクが複数あって決められない仮接続（→ 構想：{model.base.byKey.get(x.t.to)?.name ?? x.t.to}）。HTML の文字が変わったかもしれません。消さずに残しています
                </td>
                <td>
                  <button type="button" className={`${s.btn} ${f.small}`} onClick={() => removeTent(model, x.t)}>
                    仮接続を外す
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && !lost.length && <div className={f.empty}>{filter === 'all' ? 'リンクはありません' : `「${FILTERS.find((x) => x[0] === filter)![1]}」のリンクはありません`}</div>}
      </div>
    </div>
  );
}
