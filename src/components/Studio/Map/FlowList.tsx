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
  const move = (d: number) => {
    const i = rows.findIndex((l) => l.id === sel);
    const next = rows[Math.min(rows.length - 1, Math.max(0, i + d))];
    if (next) void selectLink(model, next.id);
  };
  return (
    <div className={f.list}>
      <div className={f.filters} role="group" aria-label="リンクの状態で絞り込む">
        {FILTERS.map(([k, t]) => (
          <button key={k} type="button" className={f.chip} aria-pressed={filter === k} onClick={() => fv().patch({ filter: k })}>
            {t} <b>{model.counts[k]}</b>
          </button>
        ))}
        <span style={{ flex: 1 }} />
        <span style={{ color: 'var(--s-text3)', fontSize: 11.5 }}>{q ? `「${q}」で絞り込み中・` : ''}{rows.length} 件</span>
      </div>
      <div
        className={f.tableWrap}
        tabIndex={0}
        aria-label="リンクの一覧（↑↓ で選ぶ、Enter で行き先を選ぶ）"
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            move(e.key === 'ArrowDown' ? 1 : -1);
          }
        }}
      >
        <table className={f.table}>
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
            {rows.map((l) => {
              const tent = model.tentOf.has(l.id);
              const draft = dirtyDraft(model, l.id);
              return (
                <tr key={l.id} aria-selected={sel === l.id} onClick={() => void selectLink(model, l.id)} onDoubleClick={() => void selectLink(model, l.id).then((ok) => ok && fv().set({ picker: l.id }))} title={l.note}>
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
                    <button type="button" className={`${s.btn} ${f.small}`} disabled={!l.editable} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id).then((ok) => ok && fv().set({ picker: l.id })); }} title={l.editable ? '行き先を選ぶ（href と変更前後を見てから選べます）' : 'JavaScript などで動くため、書き換えません'}>
                      行き先を選ぶ
                    </button>{' '}
                    <button type="button" className={`${s.btn} ${f.small}`} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id, { mode: 'graph' }).then((ok) => ok && revealPage(l.file)); }} title="全体図のこのリンクへ">
                      全体図
                    </button>{' '}
                    <button type="button" className={`${s.btn} ${f.small}`} onClick={(e) => { e.stopPropagation(); void selectLink(model, l.id, { mode: 'page' }).then((ok) => ok && fv().patch({ detail: l.file })); }} title="ページ詳細で、デザインの上のこのリンクを見る">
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
