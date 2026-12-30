// 削除の確認・容量の内訳・壊れた共有素材の修復（段階 6-6C）
import { useCallback, useEffect, useState } from 'react';
import { readHistoryUsage, type DeleteImpact, type HistoryUsage } from '../../../history/historyDB';
import type { AssetHash, HistoryHead } from '../../../history/types';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { toast } from '../../common/Toast';
import { deleteImpact, formatBytes, repairFromFile, repairSource, repairUsers, runDelete, runRepair, type FileRepair } from './manageOps';
import { setPlanArchived } from './planOps';
import { freeSpace } from './restoreOps';
import { HICON, longDate, PointThumb, shortDate } from './Thumbs';
import s from '../Studio.module.css';
import h from './History.module.css';

const hv = () => useHistoryView.getState();

function Shell({ title, onClose, busy, children }: { title: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!busy) onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [busy, onClose]);
  return (
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className={h.dialog} role="dialog" aria-modal="true" aria-label={title}>
        <h2>{title}</h2>
        {children}
      </div>
    </div>
  );
}

// --- 削除 ---

export function DeleteDialog() {
  const head = useHistoryView((x) => x.head);
  const what = useHistoryView((x) => x.delAsk);
  if (!head || !what) return null;
  return <DeleteForm key={`${what.kind}:${what.id}`} head={head} kind={what.kind} id={what.id} />;
}

function DeleteForm({ head, kind, id }: { head: HistoryHead; kind: 'point' | 'plan'; id: string }) {
  const point = kind === 'point' ? head.points.find((p) => p.id === id) : null;
  const plan = kind === 'plan' ? head.plans.find((p) => p.id === id) : head.plans.find((p) => p.id === point?.planId);
  const [impact, setImpact] = useState<DeleteImpact | { error: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [changed, setChanged] = useState(false);
  const close = useCallback(() => hv().set({ delAsk: null }), []);
  useEffect(() => {
    let live = true;
    void deleteImpact({ kind, id }).then((x) => live && setImpact(x));
    return () => {
      live = false;
    };
  }, [kind, id]);
  const ok = impact && !('error' in impact) ? impact : null;
  const name = kind === 'point' ? (point?.name ?? '') : (plan?.name ?? '');
  const submit = async () => {
    if (!ok) return;
    setBusy(true);
    setError('');
    const r = await runDelete({ kind, id }, ok);
    setBusy(false);
    if (r.ok) return close();
    setError(r.message);
    // ほかのタブが変えた：最新の影響で確かめ直してもらう（もう一度押すまで消さない）
    if (r.changed) {
      setImpact(r.changed);
      setChanged(true);
    }
  };
  const title = kind === 'point' ? `記録「${name}」を削除する` : `案「${name}」を削除する`;
  return (
    <Shell title={title} onClose={close} busy={busy}>
      {kind === 'plan' && plan && (
        <div className={h.okBox}>
          <b>しまう（おすすめ）</b>：一覧と履歴マップから隠すだけで、記録は消えません。あとで「再表示」で戻せます。
          <div style={{ marginTop: 6 }}>
            <button
              type="button"
              className={`${s.btn} ${s.primary}`}
              disabled={busy || plan.archived || plan.id === head.mainPlanId || plan.id === head.editingPlanId}
              onClick={() => void setPlanArchived(plan.id, true).then((e) => (e ? toast.warn(e) : close()))}
              title={plan.archived ? 'すでにしまってあります' : undefined}
            >
              しまう（おすすめ）
            </button>
          </div>
        </div>
      )}
      {point && (
        <div className={h.summary}>
          <div className={h.thumbBox}>
            <PointThumb projectId={head.projectId} info={point} />
          </div>
          <dl className={h.info} style={{ flex: 1, margin: 0 }}>
            <dt>記録</dt>
            <dd>
              {point.name}（{longDate(point.createdAt)}）
            </dd>
            <dt>制作案</dt>
            <dd>{plan?.name}</dd>
          </dl>
        </div>
      )}
      {!impact ? (
        <p className={h.muted}>影響を調べています…</p>
      ) : 'error' in impact ? (
        <div className={h.error} role="alert">
          {impact.error}
        </div>
      ) : (
        <>
          {impact.blocked && (
            <div className={h.error} role="alert">
              {impact.blocked}
            </div>
          )}
          <dl className={h.info}>
            <dt>消えるもの</dt>
            <dd>
              {kind === 'point' ? 'この記録 1 件' : `この案と、その記録 ${impact.points.length} 件・案のいまの作業`}
              {impact.points.length > 1 && kind === 'point' ? '' : ''}
            </dd>
            {kind === 'plan' && impact.points.length > 0 && (
              <>
                <dt>消える記録</dt>
                <dd>
                  {impact.points
                    .slice(0, 4)
                    .map((p) => `「${p.name}」（${shortDate(p.createdAt)}）`)
                    .join('・')}
                  {impact.points.length > 4 ? ` ほか ${impact.points.length - 4} 件` : ''}
                </dd>
              </>
            )}
            <dt>空く容量</dt>
            <dd>{impact.unknown ? '読めない・確かめられない記録や案の作業があるため、画像のデータは消しません（記録の中身の分だけ空きます）' : `約 ${formatBytes(impact.freedBytes)}（ほかの記録・案・いまの作業で使っている画像は残します。消える画像 ${impact.freed.length} 件）`}</dd>
            {kind === 'point' && (
              <>
                <dt>つなぎ直し</dt>
                <dd>{impact.relink ? `このあとの記録 ${impact.relink} 件は、この記録の 1 つ前の記録につなぎ直します` : 'つなぎ直す記録はありません'}</dd>
              </>
            )}
            <dt>元に戻す</dt>
            <dd className={h.warnText}>削除は元に戻せません（ごみ箱はありません）</dd>
          </dl>
          {changed && <div className={h.draftNote}>ほかのタブ（または画面）で制作物か履歴が変わったため、最新の内容に入れ替えました。確かめてから、もう一度押してください。</div>}
        </>
      )}
      {error && !changed && (
        <div className={h.error} role="alert">
          {error}
        </div>
      )}
      <div className={h.dialogFoot}>
        <button type="button" className={s.btn} onClick={close} disabled={busy}>
          やめる
        </button>
        <button type="button" className={`${s.btn} ${h.dangerBtn}`} disabled={busy || !ok || !!ok.blocked} onClick={() => void submit()} data-primary>
          {busy ? '削除しています…' : '削除する'}
        </button>
      </div>
    </Shell>
  );
}

// --- 容量の内訳 ---

export function CapacityDialog() {
  const open = useHistoryView((x) => x.capOpen);
  const projectId = useStudio((x) => x.project?.id);
  if (!open || !projectId) return null;
  return <CapacityForm projectId={projectId} />;
}

function CapacityForm({ projectId }: { projectId: string }) {
  const [u, setU] = useState<HistoryUsage | { error: string } | null>(null);
  const [est, setEst] = useState<{ usage: number; quota: number; free: number } | null | undefined>(undefined);
  const close = useCallback(() => hv().set({ capOpen: false }), []);
  useEffect(() => {
    let live = true;
    void readHistoryUsage(projectId).then(
      (x) => live && setU(x),
      (e: unknown) => live && setU({ error: `内訳を読めませんでした（${e instanceof Error ? e.message : String(e)}）` }),
    );
    void freeSpace().then((x) => live && setEst(x));
    return () => {
      live = false;
    };
  }, [projectId]);
  const ok = u && !('error' in u) ? u : null;
  const low = est ? est.usage / est.quota >= 0.9 : false;
  return (
    <Shell title="容量の内訳" onClose={close}>
      <p className={h.dialogLead}>この制作物の履歴が使っている量です（目安）。同じ画像は、何回使っていても 1 つだけ保存しています。</p>
      {!u ? (
        <p className={h.muted}>調べています…</p>
      ) : 'error' in u ? (
        <div className={h.error}>{u.error}</div>
      ) : (
        <dl className={h.info}>
          <dt>記録</dt>
          <dd>
            {ok!.points + ok!.backups} 件（ふつうの記録 {ok!.points}・戻す前の記録 {ok!.backups}）
          </dd>
          <dt>制作案</dt>
          <dd>
            {ok!.plans} 案{ok!.archived ? `（しまってある案 ${ok!.archived}）` : ''}
          </dd>
          <dt>画像のデータ</dt>
          <dd>
            {ok!.blobs} 件・約 {formatBytes(ok!.blobBytes)}（重ねて数えていません）
          </dd>
          <dt>記録と案の中身</dt>
          <dd>約 {formatBytes(ok!.pointBytes + ok!.workBytes)}（ページ・CSS・「サイト全体」の情報を縮めたもの）</dd>
          <dt>履歴の合計</dt>
          <dd>
            <b>約 {formatBytes(ok!.blobBytes + ok!.pointBytes + ok!.workBytes)}</b>
          </dd>
          <dt>全体の目安</dt>
          <dd className={low ? h.warnText : undefined}>{est ? `${formatBytes(est.usage)} / ${formatBytes(est.quota)}（このブラウザーの PageEdit 全体。空き 約 ${formatBytes(Math.max(0, est.free))}）` : est === null ? '取得できません' : '調べています…'}</dd>
        </dl>
      )}
      <div className={low ? h.error : h.explain}>
        <b>空きを作るには</b>
        <br />・使わない記録を削除する（記録の ⋯ → 削除。消える量を確かめてから消せます）
        <br />・使わない案を削除する（しまうだけでは容量は減りません）
        <br />・大きな画像を小さくする・使っていない画像を消す（画像置き場）
        <br />・ホームで、使っていない制作物を削除する（先にバックアップを保存しておくと安心です）
      </div>
      <div className={h.dialogFoot}>
        <button type="button" className={s.btn} onClick={close}>
          閉じる
        </button>
      </div>
    </Shell>
  );
}

// --- 壊れた共有素材の修復 ---

export function RepairDialog({ hash, name, onClose }: { hash: AssetHash; name: string; onClose: (fixed: boolean) => void }) {
  const head = useHistoryView((x) => x.head);
  const [info, setInfo] = useState<{ src: { name: string } | null; users: { points: string[]; plans: string[]; data: string | undefined } | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [picked, setPicked] = useState<FileRepair | null>(null);
  const close = useCallback(() => onClose(false), [onClose]);
  useEffect(() => {
    let live = true;
    void Promise.all([repairSource(hash), repairUsers(hash)]).then(([src, users]) => live && setInfo({ src, users }));
    return () => {
      live = false;
    };
  }, [hash]);
  const pts = info?.users?.points.map((id) => head?.points.find((p) => p.id === id)).filter((p) => !!p) ?? [];
  const plans = info?.users?.plans.map((id) => head?.plans.find((p) => p.id === id)?.name).filter(Boolean) ?? [];
  const fromFile = picked?.kind === 'ok' ? picked : null;
  const can = (!!info?.src || !!fromFile) && info?.users?.data !== undefined;
  const pick = async () => {
    setError('');
    setBusy(true);
    const r = await repairFromFile(hash);
    setBusy(false);
    if (r.kind !== 'cancel') setPicked(r); // やめたときは、前の結果のまま
  };
  return (
    <Shell title={`画像「${name}」のデータを直す`} onClose={close} busy={busy}>
      <p className={h.dialogLead}>この画像は、保存したあとでデータが壊れました。いま編集中の案に同じ画像の正しいデータがあるときか、元の画像ファイルを選んで中身が完全に一致したときだけ、それで直せます。</p>
      {!info ? (
        <p className={h.muted}>調べています…</p>
      ) : (
        <>
          <dl className={h.info}>
            <dt>修復元</dt>
            <dd className={info.src || fromFile ? undefined : h.warnText}>
              {info.src ? `編集中の案の「${info.src.name}」（中身が保存したときと同じことを確かめました）` : fromFile ? `選んだファイル「${fromFile.file}」（中身が保存したときの画像と完全に一致しました）` : '編集中の案にはありません。推測で別の画像に置き換えることはしません'}
              {!info.src && (
                <div style={{ marginTop: 6 }}>
                  <button type="button" className={s.btn} onClick={() => void pick()} disabled={busy}>
                    <Icon path={HICON.restore} size={13} /> {fromFile ? '別のファイルを選び直す…' : '画像ファイルを選んで直す…'}
                  </button>
                  <div className={h.muted} style={{ marginTop: 4 }}>
                    PageEdit に取り込む前の元の画像か、PageEdit で書き出した zip・バックアップから取り出した画像を選んでください。ファイルの名前は違っていてもかまいません
                  </div>
                </div>
              )}
              {picked?.kind === 'bad' && (
                <div className={h.error} role="alert" style={{ marginTop: 6 }}>
                  {picked.reason}
                </div>
              )}
            </dd>
            <dt>使っている記録</dt>
            <dd>{pts.length ? pts.slice(0, 5).map((p) => `「${p!.name}」`).join('・') + (pts.length > 5 ? ` ほか ${pts.length - 5} 件` : '') : 'なし'}</dd>
            <dt>使っている案</dt>
            <dd>{plans.length ? plans.map((n) => `「${n}」`).join('・') : 'なし（編集中ではない案の作業）'}</dd>
            <dt>変わるもの</dt>
            <dd>この画像のデータだけ。記録のファイル・「サイト全体」の情報・指紋・日時は変わりません</dd>
          </dl>
        </>
      )}
      {error && (
        <div className={h.error} role="alert">
          {error}
        </div>
      )}
      <div className={h.dialogFoot}>
        <button type="button" className={s.btn} onClick={close} disabled={busy}>
          やめる
        </button>
        <button
          type="button"
          className={`${s.btn} ${s.primary}`}
          disabled={busy || !can}
          onClick={async () => {
            setBusy(true);
            setError('');
            const err = await runRepair(hash, info!.users!.data!, info?.src ? undefined : fromFile?.data);
            setBusy(false);
            if (err) setError(err);
            else {
              toast.ok(`画像「${name}」のデータを直しました。使っている記録 ${pts.length} 件で、正しく表示されます`);
              onClose(true);
            }
          }}
          data-primary
        >
          <Icon path={HICON.restore} size={13} /> {busy ? '直しています…' : '直す'}
        </button>
      </div>
    </Shell>
  );
}
