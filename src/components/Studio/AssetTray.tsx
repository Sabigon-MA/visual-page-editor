// 素材トレイ（設計書 AS-01〜08、UI デザイン 13）。キャンバスの下に開く。閉じても選択・コードの位置は変わらない。
// 左：素材の一覧（検索・種類・使用状況で絞り込み）。右：選んだ素材の詳しい情報と、置いた場所の一覧。
// 素材（ファイル）と、置いた場所ごとの設定（説明・見え方）は分けて見せる。
import { useEffect, useMemo, useState } from 'react';
import { placeCount, STATUS_LABEL, type AssetRef, type AssetStatus } from '../../doc/assetRefs';
import { brokenAssets, PROBLEM_LABEL } from '../../doc/assetCheck';
import { IMAGE_ACCEPT, isImagePath } from '../../doc/images';
import { classUsage, ownClass } from '../../doc/styleEdit';
import { isHtml, pageLabel } from '../../doc/types';
import { docOf, pageDoc, useStudio } from '../../store/studio';
import { useFrame } from './bridge';
import { ASSET_DRAG, bytesOf, currentScan, deleteAsset, fixBroken, refillAsset, formatBytes, formatOf, goToRef, imageSize, placeAsset, refPlace, renameAsset, replaceHere, showInCode, statusOf, unknownPlace } from './assetOps';
import { imageFilesOf, importImages } from './imageOps';
import t from './Tray.module.css';

type KindFilter = 'all' | 'photo' | 'svg' | 'gif';
type UseFilter = 'all' | AssetStatus | 'damaged';
const KIND_LABEL: Record<KindFilter, string> = { all: 'すべての形式', photo: '写真（PNG・JPG・WebP・AVIF）', svg: 'SVG（図・アイコン）', gif: 'GIF' };
const kindOf = (a: string): KindFilter => (/\.svg$/i.test(a) ? 'svg' : /\.gif$/i.test(a) ? 'gif' : 'photo');

export function AssetTray() {
  const project = useStudio((s) => s.project)!;
  const height = useStudio((s) => s.trayHeight);
  const pin = useStudio((s) => s.trayPin);
  const current = useStudio((s) => s.trayAsset);
  useStudio((s) => s.past.length + s.future.length); // 履歴が変わったら「履歴で使用」を調べ直す
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<KindFilter>('all');
  const [use, setUse] = useState<UseFilter>('all');
  const [over, setOver] = useState(false);
  const [showBroken, setShowBroken] = useState(false);
  // Files の見つからない画像から移ってきたら、見つからない画像の一覧を開く（開いたら頼みを消す）
  const wantBroken = useStudio((s) => s.trayBroken);
  useEffect(() => {
    if (!wantBroken) return;
    setShowBroken(true);
    useStudio.getState().set({ trayBroken: false });
  }, [wantBroken]);
  const [, setReady] = useState(0);
  const st = useStudio.getState;
  const scan = currentScan()!;

  const assets = useMemo(() => Object.keys(project.assets).filter(isImagePath), [project.assets]);
  const broken = brokenAssets(project.assets);
  const damaged = assets.filter((a) => broken[a]).length;
  const rows = assets
    .map((a) => ({ a, status: statusOf(a, scan), uses: placeCount(scan.refs.filter((r) => r.asset === a)), bad: !!broken[a] }))
    .filter((r) => (!q || r.a.toLowerCase().includes(q.toLowerCase())) && (kind === 'all' || kindOf(r.a) === kind) && (use === 'all' || (use === 'damaged' ? r.bad : r.status === use)))
    // 壊れた素材は前に（直してもらうため）。履歴にだけ残っている素材と、改名前の名前は後ろに
    .sort((x, y) => Number(y.bad) - Number(x.bad) || Number(x.status === 'history' || x.status === 'retired') - Number(y.status === 'history' || y.status === 'retired') || x.a.localeCompare(y.a));
  const usable = assets.filter((a) => !broken[a]);

  // 一覧から消えた素材は、詳しい情報も閉じる
  useEffect(() => {
    if (current && project.assets[current] === undefined) st().set({ trayAsset: null });
  }, [current, project.assets, st]);

  const startResize = (e: React.PointerEvent) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = height;
    const col = (e.currentTarget as HTMLElement).closest('[data-canvas-col]') as HTMLElement | null;
    // キャンバスが見えなくならないように、上限を決める
    const max = Math.max(160, (col?.clientHeight ?? 700) - 240);
    const move = (ev: PointerEvent) => st().setLayout({ trayHeight: Math.round(Math.min(max, Math.max(140, h0 - (ev.clientY - y0)))) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const addFiles = async (files: File[]) => {
    if (!files.length) return;
    const added = await importImages(files);
    if (added?.length) st().set({ trayAsset: added[added.length - 1] });
  };
  const pick = () => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = IMAGE_ACCEPT;
    input.multiple = true;
    input.onchange = () => void addFiles([...(input.files ?? [])]);
    input.click();
  };

  return (
    <section className={t.tray} style={{ height }} aria-label="素材トレイ">
      <div className={t.resizer} onPointerDown={startResize} title="ドラッグで高さを変える" />
      <div className={t.head}>
        <b>素材</b>
        <span className={t.count}>{assets.length}</span>
        <input className={t.search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="名前で探す" aria-label="素材を名前で探す" />
        <select className={t.select} value={kind} onChange={(e) => setKind(e.target.value as KindFilter)} aria-label="種類で絞り込む">
          {(Object.keys(KIND_LABEL) as KindFilter[]).map((k) => (
            <option key={k} value={k}>
              {KIND_LABEL[k]}
            </option>
          ))}
        </select>
        <select className={t.select} value={use} onChange={(e) => setUse(e.target.value as UseFilter)} aria-label="使用状況で絞り込む">
          <option value="all">すべての使用状況</option>
          {(Object.keys(STATUS_LABEL) as AssetStatus[]).map((k) => (
            <option key={k} value={k}>
              {STATUS_LABEL[k]}
            </option>
          ))}
          {damaged > 0 && <option value="damaged">データが壊れている（{damaged}）</option>}
        </select>
        {scan.broken.length > 0 && (
          <button type="button" className={t.brokenBtn} aria-pressed={showBroken} onClick={() => setShowBroken(!showBroken)} title="ファイルが見つからない画像の場所">
            見つからない画像 {scan.broken.length}
          </button>
        )}
        <span className={t.spacer} />
        <button type="button" className={t.btn} onClick={pick} title="パソコンから画像を素材に追加する（まとめて選べます。ページには置きません）">
          ＋ 追加
        </button>
        <button type="button" className={t.btn} aria-pressed={pin} onClick={() => st().setLayout({ trayPin: !pin })} title={pin ? 'ピン留め中：置いたあとも開いたまま（続けて置けます）' : 'ピン留めすると、置いたあとも開いたままになります'}>
          {pin ? '固定中' : '固定'}
        </button>
        <button type="button" className={t.close} onClick={() => st().setLayout({ trayOpen: false })} aria-label="素材トレイを閉じる" title="閉じる（選択とコードの位置はそのまま）">
          ×
        </button>
      </div>
      {showBroken && scan.broken.length > 0 && <BrokenList refs={scan.broken} assets={usable} />}
      <div className={t.body}>
        <div
          className={t.grid}
          data-over={over || undefined}
          onDragOver={(e) => {
            if (![...e.dataTransfer.types].includes('Files')) return;
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            if (![...e.dataTransfer.types].includes('Files')) return;
            e.preventDefault();
            setOver(false);
            void addFiles(imageFilesOf(e.dataTransfer));
          }}
        >
          {rows.length === 0 && (
            <p className={t.empty}>
              {assets.length ? '条件に合う素材はありません。' : '素材はまだありません。「＋ 追加」か、画像ファイルをここへドラッグすると、ページに置かずに素材だけ登録できます。'}
            </p>
          )}
          {rows.map(({ a, status, uses, bad }) => (
            <button
              key={a}
              type="button"
              className={t.item}
              aria-pressed={current === a}
              data-status={status}
              data-broken={bad || undefined}
              draggable={!bad}
              onDragStart={(e) => {
                e.dataTransfer.setData(ASSET_DRAG, a);
                e.dataTransfer.setData('text/plain', a);
                e.dataTransfer.effectAllowed = 'copy';
              }}
              onClick={() => st().set({ trayAsset: a })}
              onDoubleClick={() => !bad && void placeAsset(a)}
              title={bad ? `${a}\nデータが壊れています。クリックして直し方を見る` : `${a}\nクリックで詳しく見る・ダブルクリックで選んでいる要素の後ろに置く・キャンバスへドラッグして置く（画像の上なら差し替え、Shift で背景）`}
            >
              <span className={t.thumb}>{bad ? <span className={t.thumbBroken}>表示できません</span> : <img src={project.assets[a]} alt="" draggable={false} />}</span>
              <span className={t.name}>{a.split('/').pop()}</span>
              <span className={t.badge} data-status={bad ? 'broken' : status}>
                {bad ? '壊れている' : status === 'used' ? `${uses}か所` : STATUS_LABEL[status]}
              </span>
            </button>
          ))}
        </div>
        {current && project.assets[current] !== undefined && <Detail asset={current} onReady={() => setReady((n) => n + 1)} />}
      </div>
    </section>
  );
}

// 選んだ素材の詳しい情報（AS-03）と、置いた場所（AS-04）
function Detail({ asset, onReady }: { asset: string; onReady(): void }) {
  const project = useStudio((s) => s.project)!;
  const selected = useStudio((s) => s.selected);
  const page = useStudio((s) => s.page);
  useFrame((f) => f.tick);
  const scan = currentScan()!;
  const data = project.assets[asset];
  const problem = brokenAssets(project.assets)[asset] ?? null;
  const size = problem ? null : imageSize(data, onReady);
  const status = statusOf(asset, scan);
  const refs = scan.refs.filter((r) => r.asset === asset);
  const unknown = scan.unknown.filter((u) => u.asset === asset);
  const places = placeCount(refs);
  const sel = selected.length === 1 ? pageDoc(useStudio.getState())?.byPath.get(selected[0]) : null;
  const selImg = sel?.tag === 'img' ? sel : null;
  const selSrc = selImg ? scan.refs.find((r) => r.file === page && r.path === selImg.path && r.kind === 'src')?.asset : null;

  // ページごとにまとめ（CSS の参照は、そのファイルでまとめる）、置いた場所ごとに1行にする（src と srcset は1か所）
  const groups = new Map<string, AssetRef[][]>();
  for (const r of refs) {
    const list = groups.get(r.file) ?? [];
    const same = list.find((x) => x[0].place === r.place);
    if (same) same.push(r);
    else list.push([r]);
    groups.set(r.file, list);
  }

  return (
    <aside className={t.detail} aria-label="素材の詳しい情報">
      <div className={t.info}>
        {problem ? <span className={`${t.preview} ${t.thumbBroken}`}>表示できません</span> : <img className={t.preview} src={data} alt="" />}
        <div className={t.meta}>
          <b className={t.title} title={asset}>
            {asset.split('/').pop()}
          </b>
          <span className={t.mono}>{asset}</span>
          <span className={t.muted}>
            {formatOf(asset)}・{problem ? '大きさは分かりません' : size ? `${size.w}×${size.h}` : '大きさを確認中…'}・{formatBytes(bytesOf(data))}
          </span>
          <span className={t.badge} data-status={status}>
            {status === 'used' ? `使用中（${places}か所に配置）` : STATUS_LABEL[status]}
          </span>
        </div>
        <button type="button" className={t.close} onClick={() => useStudio.getState().set({ trayAsset: null })} aria-label="詳しい情報を閉じる" title="詳しい情報を閉じる">
          ×
        </button>
      </div>
      {problem && (
        <p className={t.brokenNote} role="alert">
          ⚠ {PROBLEM_LABEL[problem]}。このままでは、ページでも書き出した zip でもこの画像は表示されません。「画像を選び直す」で、名前と置いた場所はそのままに、中身だけを元と同じ形式（{formatOf(asset)}）の画像に入れ替えられます。
        </p>
      )}
      <div className={t.actions}>
        {problem && (
          <button type="button" className={t.primary} onClick={() => void refillAsset(asset)} title={`パソコンから ${formatOf(asset)} の画像を選んで、この素材の中身を入れ替える`}>
            画像を選び直す
          </button>
        )}
        {!problem && <button type="button" className={t.primary} onClick={() => void placeAsset(asset)} disabled={!project.files[page]} title="選んでいる要素の後ろに、この素材を置く（何も選んでいなければページの最後）">
          ページに置く
        </button>}
        {!problem && selImg && selSrc !== asset && (
          <button type="button" className={t.btn} onClick={() => void replaceHere(selImg.path, asset)} title="選んでいる画像（この箇所だけ）をこの素材に替える。ほかの場所と元のファイルはそのまま">
            選んでいる画像を替える
          </button>
        )}
        <button type="button" className={t.btn} onClick={() => void renameAsset(asset)}>
          名前を変える
        </button>
        <button type="button" className={t.danger} onClick={() => void deleteAsset(asset)} title="素材（ファイル）そのものを削除する。ページの画像を消すときは、ページで画像を選んで削除します">
          素材を削除
        </button>
      </div>
      <p className={t.note}>素材（ファイル）は1つのまま、置いた場所ごとに説明（alt）と見え方（切り抜き・角丸など）を別々に設定できます。場所を選ぶと、その画像を編集できます。</p>
      <div className={t.places}>
        <div className={t.placesTitle}>置いた場所</div>
        {refs.length === 0 && <p className={t.muted}>{status === 'history' ? '今は使っていません（元に戻すと使われる場所があります）。' : status === 'retired' ? `名前を変える前の古い名前です（新しい名前：${project.meta.retiredAssets?.[asset] ?? ''}）。書き出しには入らず、不要になれば開き直したときに整理します。` : unknown.length ? '確かに使っている場所は見つかりませんでした。' : 'どのページにも置いていません。'}</p>}
        {[...groups].map(([file, list]) => (
          <div key={file} className={t.group}>
            <div className={t.groupName}>{isHtml(file) ? pageLabel(project, file) : refPlace(list[0][0])}</div>
            {list.map((rs) => (
              <Place key={rs[0].place} refs={rs} />
            ))}
          </div>
        ))}
        {unknown.length > 0 && (
          <div className={t.group}>
            <div className={t.groupName}>参照不明（使い方が分からない所。未使用とはみなしません）</div>
            {unknown.map((u) => (
              <button key={`${u.file}:${u.offset}`} type="button" className={t.place} onClick={() => showInCode(u.file, u.offset)} title="コードで見る">
                <span className={t.mono}>{unknownPlace(u)}</span>
                <span className={t.muted}>{u.snippet}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}

// 置いた場所の1行。画像なら、その場所の説明（alt）と個別の見え方があるかを示す
function Place({ refs }: { refs: AssetRef[] }) {
  const r = refs[0];
  const project = useStudio((s) => s.project)!;
  const selected = useStudio((s) => s.selected);
  const page = useStudio((s) => s.page);
  const node = isHtml(r.file) && r.path ? docOf(project.files[r.file]).byPath.get(r.path) : null;
  const here = r.file === page && !!r.path && selected.includes(r.path);
  const what = r.kind === 'css' ? `${r.label}（背景など）` : r.kind === 'style' ? `${r.label}（背景）` : refs.every((x) => x.kind === 'srcset') ? `${r.label}（高解像度用）` : refs.some((x) => x.kind === 'srcset') ? `${r.label}（高解像度用にも使用）` : r.label;
  let detail = '';
  if (node?.tag === 'img') {
    const alt = node.attrs.alt;
    detail = alt === undefined ? '説明なし' : alt === '' ? '飾りの画像' : `説明：${alt}`;
    if (ownClass(node, classUsage(project.files))) detail += '・個別の見え方あり';
  }
  return (
    <div className={t.placeRow}>
      <button type="button" className={t.place} aria-current={here || undefined} onClick={() => goToRef(r)} title={isHtml(r.file) ? 'この場所の要素を選ぶ（コードを開いていれば、その位置も見せます）' : 'コードを開いていれば、その位置を見せます'}>
        <span className={t.mono}>{what}</span>
        {detail && <span className={t.muted}>{detail}</span>}
      </button>
      <button type="button" className={t.codeBtn} onClick={() => showInCode(r.file, r.start)} title={`${r.file} のこのパスをコードで見る`}>
        コード
      </button>
    </div>
  );
}

// 見つからない画像（AS-08）：場所を示し、別の素材を指定し直せる。推測で別のファイルを当てない
function BrokenList({ refs, assets }: { refs: AssetRef[]; assets: string[] }) {
  const [choosing, setChoosing] = useState<string | null>(null);
  return (
    <div className={t.broken} role="region" aria-label="見つからない画像">
      {refs.map((r) => {
        const key = `${r.file}:${r.start}`;
        return (
          <div key={key} className={t.brokenRow}>
            <button type="button" className={t.place} onClick={() => goToRef(r)} title="この場所を選ぶ">
              <span className={t.mono}>{r.text}</span>
              <span className={t.muted}>
                {refPlace(r)} {r.label}
              </span>
            </button>
            <button type="button" className={t.btn} onClick={() => setChoosing(choosing === key ? null : key)} disabled={!assets.length} title={assets.length ? '素材から選んで、この場所の画像を指定し直す' : '素材がありません。先に「＋ 追加」で登録してください'}>
              素材を指定
            </button>
            {choosing === key && (
              <div className={t.chooser}>
                {assets.map((a) => (
                  <button key={a} type="button" className={t.chooseItem} onClick={() => { setChoosing(null); fixBroken(r, a); }} title={a}>
                    <img src={useStudio.getState().project!.assets[a]} alt="" />
                    <span>{a.split('/').pop()}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
