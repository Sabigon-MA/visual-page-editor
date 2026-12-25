// 過去の地点の確認（読み取り専用）。見ているだけで、いまの制作物も元に戻すの記録も変わらない
import { useEffect, useMemo, useState } from 'react';
import { brokenAssets } from '../../../doc/assetCheck';
import { readLinks } from '../../../doc/map';
import { renderPage } from '../../../doc/render';
import { fileList, isCss, isHtml, pageLabel, pageList } from '../../../doc/types';
import { DEVICE_LABEL, DEVICE_WIDTH, type Device } from '../../../store/studio';
import { useHistoryView } from '../../../store/historyView';
import { Icon } from '../../common/Fields';
import { dataBytes } from '../../../history/snapshot';
import { closeLook } from './ops';
import { openCompare } from './compareOps';
import { planWork } from './planOps';
import { RepairDialog } from './ManageDialogs';
import { WORK } from '../../../store/historyView';
import { releaseHistoryScope, scopedAssetUrl, usePointView } from './pointData';
import { HICON, longDate } from './Thumbs';
import s from '../Studio.module.css';
import m from '../Map/Map.module.css';
import h from './History.module.css';

type Tab = 'design' | 'pages' | 'code' | 'images' | 'links';
// pre：狭いときに省く前半（読み上げには、いつも全体の名前を使う）
const TABS: { id: Tab; pre?: string; label: string }[] = [
  { id: 'design', pre: 'ページの', label: 'デザイン' },
  { id: 'pages', label: 'ページ一覧' },
  { id: 'code', label: 'HTML・CSS' },
  { id: 'images', pre: '使っていた', label: '画像' },
  { id: 'links', pre: 'ページの', label: 'つながり' },
];

const formatKB = (n: number) => (n < 1024 * 1024 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`);

export function PointLook({ projectId, id }: { projectId: string; id: string }) {
  const head = useHistoryView((x) => x.head);
  const info = head?.points.find((p) => p.id === id) ?? null;
  const plan = info ? head!.plans.find((p) => p.id === info.planId) : null;
  // 画像を直したら読み直す（画像の一覧のまま、続けてほかの画像も直せる）
  const [seq, setSeq] = useState(0);
  const view = usePointView(projectId, info, seq);
  const [tab, setTab] = useState<Tab>('design');
  const [page, setPage] = useState(info?.page ?? '');
  const [device, setDevice] = useState<Device>('pc');
  const [file, setFile] = useState('');
  const ok = view?.ok ? view : null;
  // 確認の画面の画像の URL は、この画面だけのもの。閉じたら解放する（6-17）
  const scope = `hist:${projectId}:look:${id}`;
  useEffect(() => () => releaseHistoryScope(scope), [scope]);
  const url = useMemo(() => (ok ? scopedAssetUrl(ok.state, scope) : () => null), [ok, scope]);
  const pages = useMemo(() => (ok ? pageList(ok.project) : []), [ok]);
  const files = useMemo(() => (ok ? fileList(ok.project).filter((f) => ok.project.files[f] !== undefined) : []), [ok]);
  const curPage = ok && ok.project.files[page] !== undefined ? page : pages[0] ?? '';
  const curFile = ok && ok.project.files[file] !== undefined ? file : files.find((f) => isHtml(f)) ?? files[0] ?? '';

  if (!info) {
    return (
      <div className={h.look}>
        <div className={h.stateMsg}>
          この保存地点は見つかりません。
          <div style={{ marginTop: 10 }}>
            <button type="button" className={s.btn} onClick={closeLook}>
              閉じる
            </button>
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className={h.look} role="region" aria-label={`確認中：${info.name}（読み取り専用）`}>
      <div className={h.lookHead}>
        {/* 名前と日時は、入りきらなければ末尾を「…」にする（ボタンは 1 段に残す） */}
        <div className={h.lookInfo} title={`確認中：${info.name}（${plan?.name ?? ''}・${longDate(info.createdAt)}）`}>
          <Icon path={HICON.eye} size={15} />
          <b>確認中：{info.name}</b>
          <span className={h.muted}>
            {plan?.name ?? ''}・{longDate(info.createdAt)}
          </span>
          <span className={`${h.tag} ${h.ro}`}>
            <Icon path={HICON.lock} size={11} />
            読み取り専用
          </span>
          <span className={`${h.muted} ${h.lookHint}`}>見ているだけで、いまの制作物は変わりません</span>
        </div>
        <button type="button" className={s.btn} onClick={() => useHistoryView.getState().set({ branchFrom: info.id })} title="この地点と同じ中身で、新しい案を作ります。元の案・地点・編集中の案は変わりません">
          <Icon path={HICON.branch} size={13} /> 別案を作る…
        </button>
        <button type="button" className={s.btn} onClick={() => void openCompare(info.id, info.planId === head!.editingPlanId ? WORK : planWork(info.planId))} title="この地点と、その案のいまの作業を並べて見ます（閉じると、この確認に戻ります）">
          <Icon path={HICON.compare} size={13} /> 比較
        </button>
        <button type="button" className={s.btn} onClick={() => useHistoryView.getState().set({ restoreAsk: info.id })} title="この地点の状態に戻します（先に確認を出します。ほかの案の地点なら、先に切り替えます）">
          <Icon path={HICON.restore} size={13} /> 復元…
        </button>
        <button type="button" className={s.btn} onClick={closeLook}>
          閉じる（Esc）
        </button>
      </div>
      <div className={h.lookTabs} role="tablist">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} aria-label={(t.pre ?? '') + t.label} onClick={() => setTab(t.id)}>
            {t.pre && <span className={h.tabPre}>{t.pre}</span>}
            {t.label}
          </button>
        ))}
        {tab === 'design' && ok && (
          <>
            <span className={m.vsep} />
            <select className={s.pageSelect} value={curPage} onChange={(e) => setPage(e.target.value)} aria-label="見るページ">
              {pages.map((p) => (
                <option key={p} value={p}>
                  {pageLabel(ok.project, p)}（{p}）
                </option>
              ))}
            </select>
            <div className={m.seg}>
              {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
                <button key={d} type="button" aria-pressed={device === d} onClick={() => setDevice(d)}>
                  {DEVICE_LABEL[d]}
                </button>
              ))}
            </div>
          </>
        )}
      </div>
      {ok && (ok.missing.length > 0 || ok.damaged.length > 0) && (
        <div className={h.lookWarn} role="alert">
          ⚠ この地点の画像のうち、{ok.missing.length ? `見つからないもの ${ok.missing.length} 件（${ok.missing.slice(0, 3).join('、')}）` : ''}
          {ok.missing.length && ok.damaged.length ? '、' : ''}
          {ok.damaged.length ? `中身が保存したときと一致しないもの ${ok.damaged.length} 件（${ok.damaged.slice(0, 3).join('、')}）` : ''}
          があります。表示されない画像があります。
        </div>
      )}
      <div className={h.lookBody}>
        {!view ? (
          <div className={h.stateMsg}>地点を読み込み中…</div>
        ) : !view.ok ? (
          <div className={h.stateMsg}>⚠ {view.reason}</div>
        ) : tab === 'design' ? (
          <PageView html={curPage ? renderPage(view.project.files, curPage, { mode: 'edit', inert: true, assetUrl: url }).html : ''} width={DEVICE_WIDTH[device]} />
        ) : tab === 'pages' ? (
          <div className={h.listPad}>
            {pages.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  setPage(p);
                  setTab('design');
                }}
              >
                <b>{pageLabel(view.project, p)}</b>
                <span className={m.sub}>{p}</span>
              </button>
            ))}
          </div>
        ) : tab === 'code' ? (
          <div className={h.codeLayout}>
            <div className={h.codeFiles} role="listbox" aria-label="ファイル">
              {files.map((f) => (
                <button key={f} type="button" role="option" aria-selected={f === curFile} onClick={() => setFile(f)} title={f}>
                  {f}
                </button>
              ))}
            </div>
            <pre className={h.code} aria-label={`${curFile}（読み取り専用）`} tabIndex={0}>
              {view.project.files[curFile] ?? ''}
            </pre>
          </div>
        ) : tab === 'images' ? (
          <Images assets={view.project.assets} missing={view.missing} damaged={view.damaged} hashes={view.state.assets} url={url} onFixed={() => setSeq((x) => x + 1)} />
        ) : (
          <Links files={view.project.files} label={(p) => pageLabel(view.project, p)} />
        )}
      </div>
    </div>
  );
}

// ページのデザイン（幅に合わせて縮める。中は見るだけ）
function PageView({ html, width }: { html: string; width: number }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    if (!box) return;
    const ro = new ResizeObserver(() => setSize({ w: box.clientWidth, h: box.clientHeight }));
    ro.observe(box);
    return () => ro.disconnect();
  }, [box]);
  const avail = Math.max(0, size.w - 32);
  const z = avail ? Math.min(1, avail / width) : 0;
  const hgt = Math.max(200, size.h - 32);
  return (
    <div ref={setBox} style={{ height: '100%', padding: 16, boxSizing: 'border-box' }}>
      {z > 0 && (
        <div className={h.pageFrame} style={{ width: width * z, height: hgt }}>
          <iframe title="保存地点のページ（読み取り専用）" sandbox="allow-same-origin" srcDoc={html} style={{ width, height: hgt / z, transform: `scale(${z})` }} />
        </div>
      )}
    </div>
  );
}

function Images({ assets, missing, damaged, hashes, url, onFixed }: { assets: Record<string, string>; missing: string[]; damaged: string[]; hashes: Record<string, string>; url: (p: string) => string | null; onFixed: () => void }) {
  const broken = brokenAssets(assets);
  const [fix, setFix] = useState<string | null>(null);
  const names = Object.keys(assets).sort();
  if (!names.length && !missing.length && !damaged.length) return <div className={h.stateMsg}>この地点には画像がありません。</div>;
  return (
    <div className={h.imgGrid}>
      {names.map((n) => {
        const u = url(n);
        return (
          <div key={n} className={h.imgCard}>
            <div>{u ? <img src={u} alt="" /> : <span className={h.muted}>表示できません</span>}</div>
            <span>
              {n}
              <br />
              <span className={h.muted}>{broken[n] ? '⚠ データが壊れています（保存したときのまま）' : formatKB(dataBytes(assets[n]))}</span>
            </span>
          </div>
        );
      })}
      {missing.map((n) => (
        <div key={`x:${n}`} className={h.imgCard}>
          <div>
            <span className={h.muted}>⚠ 見つかりません</span>
          </div>
          <span>{n}</span>
        </div>
      ))}
      {/* 保存したあとで壊れたもの（保存したときから壊れていたものは、上に「保存したときのまま」と出る） */}
      {damaged.map((n) => (
        <div key={`d:${n}`} className={h.imgCard}>
          <div>
            <span className={h.muted}>⚠ 保存したあとで壊れました</span>
          </div>
          <span>
            {n}
            <br />
            <button type="button" className={s.btn} onClick={() => setFix(n)} title="編集中の案に同じ画像の正しいデータがあるか、元の画像ファイルを選んで中身が一致すれば、直せます">
              直す…
            </button>
          </span>
        </div>
      ))}
      {fix && hashes[fix] && (
        <RepairDialog
          hash={hashes[fix]}
          name={fix}
          onClose={(fixed) => {
            setFix(null);
            if (fixed) onFixed();
          }}
        />
      )}
    </div>
  );
}

function Links({ files, label }: { files: Record<string, string>; label: (p: string) => string }) {
  const links = readLinks(files);
  const css = Object.keys(files).filter(isCss).length;
  if (!links.length) return <div className={h.stateMsg}>ページ同士のリンクはありません（CSS {css} 件）。</div>;
  return (
    <div className={h.listPad}>
      {links.map((l) => (
        <div key={`${l.from}>${l.to}`}>
          <b>{label(l.from)}</b>
          <span className={h.muted}>→</span>
          <b>{l.broken ? l.to : label(l.to)}</b>
          <span className={m.sub}>
            {l.from} → {l.to}
          </span>
          {l.count > 1 && <span className={h.muted}>{l.count} か所</span>}
          {l.broken && <span className={`${m.badge} ${m.warn}`}>行き先がない</span>}
        </div>
      ))}
    </div>
  );
}
