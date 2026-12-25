// 右の詳細を閉じているときの、選んだものの要約（1 行）。狭い画面でもキャンバスを狭くせずに、選んだものの要点を見せる。
// 詳細は自動では開かない（押したときだけ開く）。利用者が閉じたパネルの状態はそのまま
import { STATUS_LABEL } from '../../../doc/links';
import { reasonOf } from '../../../doc/files';
import { useCompView } from '../../../store/compView';
import { useFileView } from '../../../store/fileView';
import { useFlowView } from '../../../store/flowView';
import { useMapView } from '../../../store/mapView';
import type { CompModel } from './compModel';
import type { FilesModel } from './filesModel';
import type { FlowModel } from './flowModel';
import type { MapModel } from './model';
import { usageText } from './CompViews';
import m from './Map.module.css';

// float：キャンバスの右上に浮かべる（Pages・Page Flow。キャンバスの大きさを変えない）
function Bar({ children, float = false }: { children: React.ReactNode; float?: boolean }) {
  return (
    <div className={`${m.summary} ${float ? m.summaryFloat : ''}`} role="status">
      <span className={m.summaryText}>{children}</span>
      <button type="button" onClick={() => useMapView.getState().patch({ right: true })} title="右に詳細を開く（]）">
        詳細を開く
      </button>
    </div>
  );
}

export function PagesSummary({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const n = sel.length === 1 ? model.byKey.get(sel[0]) : null;
  if (!n) return null;
  const broken = n.file ? model.broken.get(n.file)?.length ?? 0 : 0;
  return (
    <Bar float>
      <b>{n.name}</b>
      {n.file ? <code>{n.file}</code> : <span>構想（HTML はまだありません）</span>}
      {n.file && (
        <span>
          → 出 {model.outCount.get(n.file) ?? 0}・← 入 {model.inCount.get(n.file) ?? 0}
        </span>
      )}
      {broken > 0 && <span className={m.summaryWarn}>⚠ リンク切れ {broken}</span>}
    </Bar>
  );
}

export function FlowSummary({ model }: { model: FlowModel }) {
  const sel = useFlowView((x) => x.sel);
  const page = useFlowView((x) => x.page);
  const l = sel ? model.byId.get(sel) : null;
  if (l)
    return (
      <Bar float>
        <b>「{l.text}」</b>
        <code>
          {l.file}:{l.line}
        </code>
        <span>→ {l.href === null ? '（行き先なし）' : l.href || '""'}</span>
        <span className={l.status === 'broken' ? m.summaryWarn : undefined}>{STATUS_LABEL[l.status]}</span>
      </Bar>
    );
  if (!page) return null;
  const rows = model.byFile.get(page) ?? [];
  return (
    <Bar float>
      <b>{model.base.byKey.get(page)?.name ?? page}</b>
      <span>リンク {rows.length}</span>
      {rows.some((x) => x.status === 'broken') && <span className={m.summaryWarn}>⚠ リンク切れ {rows.filter((x) => x.status === 'broken').length}</span>}
    </Bar>
  );
}

export function CompSummary({ model }: { model: CompModel }) {
  const sel = useCompView((x) => x.sel);
  const item = sel ? model.data.byKey.get(sel) : null;
  if (!item) return null;
  return (
    <Bar>
      <b>{item.name}</b>
      <span>{usageText(item)}</span>
      <span className={item.status === 'used' ? undefined : m.summaryWarn}>{item.status === 'used' ? '使用中' : item.status === 'unused' ? '未使用' : '参照不明'}</span>
    </Bar>
  );
}

export function FilesSummary({ model }: { model: FilesModel }) {
  const sel = useFileView((x) => x.sel);
  const n = sel ? model.data.byPath.get(sel) : null;
  if (!n) return null;
  return (
    <Bar>
      <code>{n.path}</code>
      <span>
        {n.pages.length} ページ（間接 {n.indirect.length}）・{n.places} か所
      </span>
      <span className={n.status === 'used' && !n.brokenOut ? undefined : m.summaryWarn}>{reasonOf(n)}</span>
    </Bar>
  );
}
