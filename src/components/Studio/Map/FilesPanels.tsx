// Files の右（詳細・プレビュー・使用ページ・使用箇所）、下（コード欄）、状態の帯。見るだけで、何も書き換えない
import { useLayoutEffect, useRef, useState } from 'react';
import { STATUS_LABEL } from '../../../doc/assetRefs';
import { KIND_TEXT, reasonOf, TYPE_LABEL, type FileNode } from '../../../doc/files';
import { useFileView } from '../../../store/fileView';
import { useMapView } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { bytesOf, formatBytes, formatOf, imageSize } from '../assetOps';
import { currentScan, statusOf } from '../assetScan';
import { findRef, openInEditor, openInFlow, openInPages, openInTray, pageName, refFile, selectFile, showRef, type AnyRef, type FilesModel } from './filesModel';
import { StatusBadge, TypeMark } from './FilesViews';
import s from '../Studio.module.css';
import m from './Map.module.css';
import f from './Flow.module.css';
import x from './Files.module.css';

const fv = () => useFileView.getState();

function ImageInfo({ path, data }: { path: string; data: string }) {
  const [, redraw] = useState(0);
  const size = imageSize(data, () => redraw((n) => n + 1));
  return (
    <>
      <img className={x.preview} src={data} alt="" />
      <div className={x.facts}>
        <span>{size ? `${size.w} × ${size.h} px` : '大きさを調べています…'}</span>
        <span>{formatBytes(bytesOf(data))}</span>
        <span>{formatOf(path)}</span>
      </div>
    </>
  );
}

export function FileDetail({ model }: { model: FilesModel }) {
  const sel = useFileView((y) => y.sel);
  const node = sel ? model.data.byPath.get(sel) ?? null : null;
  return (
    <aside className={`${m.panel} ${m.right}`} aria-label="ファイルの詳細">
      <div className={m.panelHead}>
        詳細
        <span className={m.grow} />
        <button type="button" className={s.iconBtn} onClick={() => useMapView.getState().patch({ right: false })} title="閉じる（]）" aria-label="詳細を閉じる">
          ×
        </button>
      </div>
      <div className={m.panelBody}>{node ? <NodeDetail model={model} node={node} /> : <div className={m.hint}>ファイルを選ぶと、名前・場所・プレビュー・使用箇所を示します。</div>}</div>
    </aside>
  );
}

function NodeDetail({ model, node }: { model: FilesModel; node: FileNode }) {
  const project = useStudio((y) => y.project)!;
  useStudio((y) => y.past.length + y.future.length); // 履歴が変わったら素材の状態（履歴で使用）を調べ直す
  const refId = useFileView((y) => y.ref);
  const data = project.assets[node.path];
  const src = model.files[node.path];
  const live = node.refsIn.filter((r) => model.data.byPath.get(r.from)?.exists);
  const byFile = new Map<string, typeof live>();
  for (const r of live) byFile.set(r.from, [...(byFile.get(r.from) ?? []), r]);
  const outs = new Set(node.refsOut.map((r) => r.to)).size;
  // 素材トレイと同じ判定の名前（履歴で使用・改名前の名前は、ここでは未使用に含めている）
  const tray = node.asset ? STATUS_LABEL[statusOf(node.path, currentScan()!)] : null;
  const first = live[0];
  return (
    <div className={m.detail}>
      <div className={x.detailName}>
        <TypeMark type={node.type} />
        <div style={{ minWidth: 0 }}>
          <div className={`${m.title} ${node.exists ? '' : x.gone}`} style={{ overflowWrap: 'anywhere' }}>
            {node.name}
          </div>
          <div className={x.path}>{node.path}</div>
        </div>
      </div>
      <div className={x.badgeRow}>
        <span>{TYPE_LABEL[node.type]}</span>
        <StatusBadge node={node} />
        {node.entry && <span className={`${m.badge} ${m.home}`}>トップページ</span>}
        {tray && tray !== '使用中' && tray !== '未使用' && tray !== '参照不明' && <span className={`${x.badge} ${x.b_unused}`} title="素材トレイでの状態">{tray}</span>}
      </div>
      {node.type === 'image' && data ? (
        <ImageInfo path={node.path} data={data} />
      ) : src !== undefined ? (
        <div className={x.facts}>
          <span>{src.split('\n').length} 行</span>
          <span>{formatBytes(new Blob([src]).size)}</span>
        </div>
      ) : null}
      <div className={x.stats}>
        <div>
          <b>{node.pages.length}</b>使用ページ
        </div>
        <div>
          <b>{node.indirect.length}</b>間接
        </div>
        <div>
          <b>{node.places}</b>使用箇所
        </div>
        <div>
          <b>{outs}</b>参照先
        </div>
      </div>
      <div className={x.reason}>
        <b>判定の根拠</b>
        <div>{reasonOf(node)}</div>
        {node.status === 'missing' && <div className={m.hint} style={{ padding: '4px 0 0' }}>直すときは、読んでいる行を Editor で開いてパスを書き直してください{node.type === 'image' ? '（素材トレイの「見つからない画像」から画像を指定し直すこともできます）' : ''}。ここからは何も書き換えません。</div>}
        {node.status === 'unused' && <div className={m.hint} style={{ padding: '4px 0 0' }}>未使用でも自動では消しません。</div>}
      </div>
      <div className={m.actions}>
        {node.exists && !node.asset && (
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => openInEditor(node.path)} title="Editor でこのファイルを開く（E）">
            Editor で開く
          </button>
        )}
        {node.type === 'image' && (
          <button type="button" className={`${s.btn} ${node.exists ? s.primary : ''}`} onClick={() => openInTray(node.path)} title="素材トレイで、この画像の情報と置いた場所を見る（T）">
            素材トレイで見る
          </button>
        )}
        {!node.exists && first && (
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => openInEditor(first.from, first.start)} title="読んでいる行を Editor で開く（E）">
            読んでいる行を開く
          </button>
        )}
        {node.type === 'html' && node.exists && (
          <>
            <button type="button" className={s.btn} onClick={() => openInPages(node.path)} title="Pages でこのページのカードを見る">
              Pages
            </button>
            <button type="button" className={s.btn} onClick={() => openInFlow(node.path)} title="Page Flow でこのページのリンクを見る">
              Page Flow
            </button>
          </>
        )}
      </div>
      <div className={m.sec}>
        <div className={m.secHead}>
          使用ページ <span className={m.n}>{node.pages.length + node.indirect.length}</span>
        </div>
        {node.pages.map((p) => (
          <button key={p} type="button" className={x.row} onClick={() => selectFile(p)} title={`${p} を中心にする`}>
            <TypeMark type="html" />
            <span className={x.rowText}>{pageName(model, p)}</span>
            <span className={x.ln}>直接</span>
          </button>
        ))}
        {node.indirect.map((p) => (
          <button key={p.page} type="button" className={x.row} onClick={() => selectFile(p.page)} title={`${p.page} を中心にする`}>
            <TypeMark type="html" />
            <span className={x.rowText}>{pageName(model, p.page)}</span>
            <span className={x.ln}>{p.via} 経由</span>
          </button>
        ))}
        {!node.pages.length && !node.indirect.length && <div className={m.hint}>使っているページはありません</div>}
      </div>
      <div className={m.sec}>
        <div className={m.secHead}>
          使用箇所 <span className={m.n}>{node.places} か所</span>
        </div>
        {live.length > 0 && <div className={m.hint}>選ぶとコードの行を示します。ダブルクリックで Editor で開きます</div>}
        {[...byFile].map(([file, rs]) => (
          <div key={file} className={x.useGroup}>
            <div className={x.useHead}>
              <TypeMark type={model.data.byPath.get(file)!.type} /> {file.endsWith('.html') ? pageName(model, file) : file}
              <span>{file}</span>
            </div>
            {rs.map((r) => (
              <button key={r.id} type="button" className={x.row} aria-selected={r.id === refId} onClick={() => showRef(r.id)} onDoubleClick={() => openInEditor(r.from, r.start)} title={`${r.from}:${r.line}　${r.text}`}>
                <span className={x.rowText}>{r.label}</span>
                <span className={x.kind}>{KIND_TEXT[r.kind]}</span>
                <span className={x.ln}>{r.line} 行</span>
              </button>
            ))}
          </div>
        ))}
        {!live.length && <div className={m.hint}>{node.entry ? 'トップページは、ほかのファイルから読まれなくても使われます' : '確かな使用箇所はありません'}</div>}
      </div>
      {node.mentions.length > 0 && (
        <div className={m.sec}>
          <div className={m.secHead}>
            参照不明 <span className={m.n}>{node.mentions.length} か所</span>
          </div>
          <div className={m.hint}>名前は書いてありますが、読み込みかどうか確かめられません（未使用とは分けています）</div>
          {node.mentions.map((u) => (
            <button key={u.id} type="button" className={x.row} aria-selected={u.id === refId} onClick={() => showRef(u.id)} onDoubleClick={() => openInEditor(u.file, u.start)} title={u.snippet}>
              <span className={`${x.badge} ${x.b_unknown}`}>?</span>
              <span className={x.rowText}>{u.built ? '名前を組み立てている' : u.snippet}</span>
              <span className={x.ln}>
                {u.file}:{u.line}
              </span>
            </button>
          ))}
        </div>
      )}
      {node.dynamic.length > 0 && (
        <div className={m.sec}>
          <div className={m.secHead}>
            確定できない読み込み <span className={m.n}>{node.dynamic.length}</span>
          </div>
          {node.dynamic.map((y) => (
            <button key={y.id} type="button" className={x.row} aria-selected={y.id === refId} onClick={() => showRef(y.id)} onDoubleClick={() => openInEditor(y.file, y.start)} title={y.snippet}>
              <span className={x.rowText} style={{ fontFamily: 'var(--s-mono)', fontSize: 11 }}>
                {y.snippet}
              </span>
              <span className={x.ln}>{y.line} 行</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

// 行の一覧（hot：Code Focus と同じ色で示す範囲、marks：ほかの参照の行）。hot の行が見える位置まで動かす
function CodeLines({ src, hot, marks }: { src: string; hot: [number, number] | null; marks: [number, number][] }) {
  const pre = useRef<HTMLPreElement>(null);
  const lines = src.split('\n');
  const max = 3000;
  let off = 0;
  const rows = lines.slice(0, max).map((t) => {
    const a = off;
    off += t.length + 1;
    const isHot = !!hot && a + t.length >= hot[0] && a < Math.max(hot[1], hot[0] + 1);
    const isMark = !isHot && marks.some(([s0, e0]) => a + t.length >= s0 && a < Math.max(e0, s0 + 1));
    return { t, isHot, isMark };
  });
  useLayoutEffect(() => {
    const el = pre.current?.querySelector<HTMLElement>('[data-hot]');
    if (el && pre.current) pre.current.scrollTop = Math.max(0, el.offsetTop - pre.current.clientHeight / 3);
    else pre.current?.scrollTo({ top: 0 });
  }, [src, hot?.[0]]);
  return (
    <pre ref={pre} className={`${f.lines} ${x.codeLines}`}>
      {rows.map((r, i) => (
        <div key={i} className={`${f.line} ${r.isHot ? f.hot : ''} ${r.isMark ? x.mark2 : ''}`} data-hot={r.isHot || undefined}>
          <span className={f.no}>{i + 1}</span>
          <span>{r.t}</span>
        </div>
      ))}
      {lines.length > max && <div style={{ padding: '2px 54px', color: 'var(--s-text3)' }}>…（ほか {lines.length - max} 行。Editor で開くと全体を見られます）</div>}
    </pre>
  );
}

const refRange = (a: AnyRef): [number, number] => [a.ref.start, a.ref.end];
const refLabel = (a: AnyRef) => (a.type === 'ref' ? '使用箇所' : a.type === 'mention' ? '参照不明' : '確定できない読み込み');

// 下のコード欄：このファイル／使用箇所の行。見るだけ
export function FilesCode({ model }: { model: FilesModel }) {
  const open = useFileView((y) => y.code);
  const tab = useFileView((y) => y.codeTab);
  const sel = useFileView((y) => y.sel);
  const refId = useFileView((y) => y.ref);
  const node = sel ? model.data.byPath.get(sel) ?? null : null;
  const box = useRef<HTMLElement>(null);
  // 知らせがコード欄を隠さないよう、コード欄の上に出す（Page Flow・Components と同じ）
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const root = document.documentElement;
    const put = () => root.style.setProperty('--toast-bottom', `${Math.max(28, window.innerHeight - el.getBoundingClientRect().top + 12)}px`);
    put();
    const ro = new ResizeObserver(put);
    ro.observe(el);
    return () => {
      ro.disconnect();
      root.style.removeProperty('--toast-bottom');
    };
  }, [open]);
  if (!open)
    return (
      <button type="button" className={x.codeBar} onClick={() => fv().patch({ code: true })} title="コード欄を開く（C）">
        ▴ コード<span>{node ? `${node.path} のコードと、参照している行を示します` : 'ファイルを選ぶと、そのファイルのコードと、参照している行を示します'}</span>
      </button>
    );
  // 使用箇所：選んだもの（なければ最初の確かな使用箇所）
  const picked = findRef(model, refId);
  const fallback = node?.refsIn.find((r) => model.files[r.from] !== undefined);
  const use: AnyRef | null = picked && model.files[refFile(picked)] !== undefined ? picked : fallback ? { type: 'ref', ref: fallback } : null;
  const close = (
    <button type="button" className={s.iconBtn} onClick={() => fv().patch({ code: false })} title="コード欄を閉じる（C）" aria-label="コード欄を閉じる">
      ×
    </button>
  );
  const text = node && model.files[node.path] !== undefined;
  const tabs = (
    <span className={x.codeTabs} role="group" aria-label="コード欄の中身">
      <button type="button" aria-pressed={tab === 'file'} disabled={!text} onClick={() => fv().patch({ codeTab: 'file' })} title={text ? 'このファイルの中身（読んでいる行に印）' : '画像・見つからないファイルにはコードがありません'}>
        このファイル
      </button>
      <button type="button" aria-pressed={tab === 'ref' || !text} onClick={() => fv().patch({ codeTab: 'ref' })} title="このファイルを読んでいる行">
        使用箇所の行
      </button>
    </span>
  );
  let body: React.ReactNode;
  if (!node) body = <div className={f.codeHead}>{tabs}<span className={f.grow} style={{ color: 'var(--s-text3)' }}>ファイルを選ぶと、そのファイルのコードと、参照している行を示します</span>{close}</div>;
  else if (tab === 'file' && text) {
    const hot = picked && refFile(picked) === node.path ? refRange(picked) : null;
    body = (
      <>
        <div className={f.codeHead}>
          {tabs}
          <b className={f.mono}>{node.path}</b>
          <span className={f.grow}>{hot ? `${refLabel(picked!)}：${picked!.ref.line} 行` : `${node.refsOut.length} か所でほかのファイルを読んでいます（左の青い印）`}</span>
          <button type="button" className={s.btn} onClick={() => openInEditor(node.path, hot?.[0])} title="Editor で開く（E）">
            Editor で開く
          </button>
          {close}
        </div>
        <CodeLines src={model.files[node.path]} hot={hot} marks={[...node.refsOut, ...node.dynamic].map((r) => [r.start, r.end])} />
      </>
    );
  } else if (use) {
    const file = refFile(use);
    const others = use.type === 'ref' ? node.refsIn.filter((r) => r.from === file && r.id !== use.ref.id).map((r): [number, number] => [r.start, r.end]) : [];
    body = (
      <>
        <div className={f.codeHead}>
          {tabs}
          <span className={`${x.badge} ${use.type === 'ref' ? x.b_used : x.b_unknown}`}>{refLabel(use)}</span>
          <b className={f.mono}>
            {file} : {use.ref.line}
          </b>
          <span className={f.grow}>{use.type === 'ref' ? `${use.ref.label}　${use.ref.text}` : use.ref.snippet}</span>
          <button type="button" className={s.btn} onClick={() => openInEditor(file, use.ref.start)} title="Editor でこの行を開く（E）">
            Editor で開く
          </button>
          {close}
        </div>
        <CodeLines src={model.files[file]} hot={refRange(use)} marks={others} />
      </>
    );
  } else body = <div className={f.codeHead}>{tabs}<span className={f.grow} style={{ color: 'var(--s-text3)' }}>このファイルを読んでいる行はありません</span>{close}</div>;
  return (
    <section ref={box} className={f.code} aria-label="コード（見るだけ）">
      {body}
    </section>
  );
}

export function FilesStatus({ model }: { model: FilesModel }) {
  const sel = useFileView((y) => y.sel);
  const refId = useFileView((y) => y.ref);
  const code = useFileView((y) => y.code);
  const errors = useStudio((y) => y.errors);
  const errCount = Object.values(errors).reduce((a, e) => a + e.length, 0);
  const node = sel ? model.data.byPath.get(sel) ?? null : null;
  const r = findRef(model, refId);
  return (
    <footer className={s.status}>
      <span className={m.viewName} title="今の画面">
        <b>Files</b>ファイルと参照関係
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className={s.dot} />
        <b style={{ color: 'var(--s-text)' }}>{node ? node.path : '選択なし'}</b>
        {node && r && (
          <span className={s.mono}>
            {refFile(r)}:{r.ref.line}
          </span>
        )}
        {!node && <span>{model.data.counts.all} ファイル</span>}
      </span>
      <span className={s.statusRight}>
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
          <span className={s.dot} style={{ background: 'var(--s-ok)' }} />
          同期済み
        </span>
        <span>エラー {errCount}</span>
        <span>コード欄 {code ? 'オン' : 'オフ'}</span>
      </span>
    </footer>
  );
}
