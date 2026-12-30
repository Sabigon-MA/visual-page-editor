// 復元（段階 6-6B。実装方針 8 章のとおり）。
// 手順：対象の確認（ほかの案の地点なら先に切り替え）→ 下書きの確認 → hold → 最新まで自動保存 → 素材の確認 → 容量の確認 →
// 必要なら退避（トランザクション 1：histories・points・blobs）→ 戻す中身の確認（指紋・素材・validateProject）→
// 復元して保存（トランザクション 2：projects・histories）→ 確定したあとだけ画面・回・元に戻すの記録を入れ替える。
// どこで止まっても「いまの作業は前のまま（退避があれば残る）」か「復元が終わった」のどちらか。途中の状態を直すしくみ（ジャーナル）は作らない
import { assetHash } from '../../../history/hash';
import { HistoryError, loadBlobs, loadHead, loadPointBody, readBaseProof, writeBackup, writeRestore } from '../../../history/historyDB';
import { newPointId } from '../../../history/head';
import { checkBody, prepareSnapshot, viewProject } from '../../../history/snapshot';
import type { AssetHash, HistoryHead, PointInfo } from '../../../history/types';
import { pendingDrafts, useFlowView } from '../../../store/flowView';
import { classifySaveError, validateProject } from '../../../store/saveQueue';
import { projectSaves, useStudio } from '../../../store/studio';
import { useHistoryView } from '../../../store/historyView';
import { STALE_MESSAGE, tabPlanOf } from '../../../store/tabPlan';
import { confirmDialog } from '../../Dialog/confirm';
import { toast } from '../../common/Toast';
import { checkTab } from './planOps';
import { longDate } from './Thumbs';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

export const backupName = (target: string) => `${target}に戻す前`;

export interface BackupNeed {
  need: boolean;
  reason: string;
  keep?: { pointId: string; sig: string; texts: string[] }; // 退避を省くとき：確かめた元の地点のしるしと素材の中身（復元のトランザクションで同じかを確かめる）
}

// 退避が要るか（6-01・段階 6-6.1）。退避を省けるのは、次のすべてを確かめられたときだけ：
// 元になった地点が head にある・本体を読めて展開と指紋の確かめに通る・いまの作業と同じ指紋・使う素材のデータがそろい hash が正しい・
// その中身で制作物を組み立てられる（実際にその地点から戻せる）。1 つでも確かめられなければ、退避する。
// 確認の画面と、実際の復元の両方がこれを使う
export async function needBackup(projectId: string, head: HistoryHead, planId: string, currentFp: string | null): Promise<BackupNeed> {
  const plan = head.plans.find((p) => p.id === planId);
  const base = plan?.basePointId ? head.points.find((p) => p.id === plan.basePointId) : null;
  if (currentFp === null) return { need: true, reason: 'いまの作業と記録が同じかどうか確かめられないため、念のため戻す前の状態を記録に残します' };
  if (!base) return { need: true, reason: 'いまの作業の元になった記録が分からないため、戻す前の状態を記録に残します' };
  if (base.fp !== currentFp) return { need: true, reason: `いまの作業は、最後の記録「${base.name}」と違う（まだ記録していない変更がある）ため、戻す前の状態を記録に残します` };
  const unsure = (why: string): BackupNeed => ({ need: true, reason: `いまの作業は記録「${base.name}」と同じですが、${why}ため、念のため戻す前の状態を記録に残します` });
  let proof: Awaited<ReturnType<typeof readBaseProof>>;
  try {
    proof = await readBaseProof(projectId, base.id);
  } catch {
    return unsure('その記録を読めない');
  }
  const body = await checkBody(proof.raw, base.fp);
  if (!body.ok) return unsure(`その記録が正しく読めない（${body.reason}）`);
  const data = new Map<AssetHash, string>();
  for (const h of new Set(Object.values(body.state.assets))) {
    const b = proof.blobs.get(h);
    if (!b || typeof b.data !== 'string') return unsure('その記録の画像のデータが見つからない');
    if ((await assetHash(b.data)) !== h) return unsure('その記録の画像のデータが壊れている');
    data.set(h, b.data);
  }
  const built = viewProject({ id: projectId, name: '' }, body.state, data).project;
  if (validateProject(built)) return unsure('その記録の中身から制作物を組み立てられない');
  return { need: false, reason: `いまの作業は記録「${base.name}」と同じで、その記録から戻せることを確かめたので、新しく残す必要はありません`, keep: { pointId: base.id, sig: proof.sig, texts: proof.texts } };
}

// 退避の地点の情報（6-02）：名前「（戻す先）に戻す前」・種類 backup・restoreOf・メモに戻す先の名前と日時
export function backupInfo(target: PointInfo, page: string, prepared: { fp: string; size: PointInfo['size'] }, now: number): Omit<PointInfo, 'planId' | 'parentId'> {
  return { id: newPointId(), kind: 'backup', name: backupName(target.name), memo: `「${target.name}」（${longDate(target.createdAt)}）に戻す前の状態`, createdAt: now, page, fp: prepared.fp, size: prepared.size, restoreOf: { pointId: target.id, name: target.name, at: now } };
}

export type Check = { state: 'ok' | 'warn' | 'unknown' | 'wait'; text: string };
export interface RestoreCheck {
  save: Check;
  assets: Check;
  space: Check;
  backup: BackupNeed;
  body: { ok: boolean; reason: string };
  rev: number;
}

const mb = (b: number) => `${Math.max(0.1, b / 1024 / 1024).toFixed(1)} MB`;

// 保存先の空き（目安）。分からなければ null
export async function freeSpace(): Promise<{ free: number; usage: number; quota: number } | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e?.quota) return null;
    return { free: e.quota - (e.usage ?? 0), usage: e.usage ?? 0, quota: e.quota };
  } catch {
    return null;
  }
}

// 事前の確認（確認画面に出す。⚠ が 1 つでもあれば、復元のボタンは押せない）
export async function checkRestore(pointId: string): Promise<RestoreCheck | { error: string }> {
  const g = await checkTab();
  if (!g.ok) return { error: g.reason };
  if (!g.head) return { error: '履歴がない制作物です' };
  const head = g.head;
  const point = head.points.find((p) => p.id === pointId);
  if (!point) return { error: new HistoryError('noPoint').message };
  if (point.planId !== tabPlanOf(head).planId) return { error: 'この記録は、編集中の案のものではありません。先にその案に切り替えてください' };
  const s = st();
  const save: Check = s.saveError || s.saveState === 'error' ? { state: 'warn', text: `自動保存に失敗しています。${s.saveError?.message ?? ''}` } : s.saveState !== 'saved' ? { state: 'wait', text: '自動保存の途中です。終わったら、確かめ直します' } : { state: 'ok', text: '最新の変更は自動保存済みです' };
  // 戻す中身：本体の形・指紋（6-12）と素材（6-13）
  const body = await loadPointBody(head.projectId, point);
  let assets: Check;
  let restoreBytes = 0;
  if (!body.ok) assets = { state: 'warn', text: `この記録は読めないため、復元できません（${body.reason}）。記録は消していません` };
  else {
    const b = await loadBlobs(head.projectId, Object.values(body.state.assets));
    const names = (hs: string[]) =>
      Object.entries(body.state.assets)
        .filter(([, h]) => hs.includes(h))
        .map(([n]) => n);
    const miss = names(b.missing);
    const bad = names(b.damaged);
    for (const d of b.data.values()) restoreBytes += d.length;
    assets = miss.length || bad.length ? { state: 'warn', text: `${miss.length ? `見つからない画像：${miss.slice(0, 3).join('、')}${miss.length > 3 ? ` ほか ${miss.length - 3} 件` : ''}` : ''}${miss.length && bad.length ? '／' : ''}${bad.length ? `保存したあとで壊れた画像：${bad.slice(0, 3).join('、')}（確認の画面の「画像」で直せることがあります）` : ''}` } : { state: 'ok', text: `必要な画像 ${Object.keys(body.state.assets).length} 件がそろっています` };
  }
  let fp: string | null = null;
  let backupBytes = 0;
  try {
    const prep = await prepareSnapshot(st().project!);
    fp = prep.fp;
    backupBytes = prep.packed.length;
    for (const d of prep.blobs.values()) backupBytes += d.length; // 多めに見積もる（すでにある素材は増えない）
  } catch {
    fp = null;
  }
  const backup = await needBackup(head.projectId, head, point.planId, fp);
  const est = await freeSpace();
  const need = (backup.need ? backupBytes : 0) + restoreBytes;
  const space: Check = !est ? { state: 'unknown', text: '空きの目安を取得できません（止めずに進めます。保存できなければ、何も変えずに知らせます）' } : est.free < need * 1.2 + 1024 * 1024 ? { state: 'warn', text: `保存先の空きが足りません（空き 約 ${mb(est.free)}・必要 約 ${mb(need)}）。容量の内訳から、使わない記録や制作物を削除してください` } : { state: 'ok', text: `空きは足ります（空き 約 ${mb(est.free)}・${backup.need ? '戻す前の状態の記録と' : ''}復元に 約 ${mb(need)}）` };
  return { save, assets, space, backup, body: body.ok ? { ok: true, reason: '' } : { ok: false, reason: body.reason }, rev: head.rev };
}

export type Step = 'save' | 'assets' | 'space' | 'backup' | 'restore' | 'done';
export type RestoreResult = { ok: true; backup: PointInfo | null } | { ok: false; step: Step; message: string; quota?: boolean; backup: PointInfo | null };

// 復元する。onStep：進み具合（画面の 6 つの手順）
export async function runRestore(pointId: string, onStep: (s: Step, skipped?: boolean) => void): Promise<RestoreResult> {
  const s0 = st();
  const p0 = s0.project;
  if (!p0) return { ok: false, step: 'save', message: '制作物が開かれていません', backup: null };
  const projectId = p0.id;
  const session = s0.saveSession;
  const same = () => st().saveSession === session && st().project?.id === projectId;
  let backup: PointInfo | null = null;
  const fail = (step: Step, message: string, quota = false): RestoreResult => ({ ok: false, step, message, quota, backup });
  try {
    // 1. 保存の状態：下書きの確認 → hold → 最新まで自動保存
    onStep('save');
    const drafts = pendingDrafts();
    if (drafts.length) {
      const ok = await confirmDialog({
        title: '未確定の href の変更があります',
        message: `ページのつながりのコード欄に、まだ HTML に書き込んでいない変更が ${drafts.length} 件あります。\n復元すると、この下書きは消えます。残すときは「編集に戻る」を押し、「サイト全体」の「ページのつながり」で「適用」してください。`,
        ok: '下書きを捨てて復元する',
        cancel: '編集に戻る',
        danger: true,
      });
      if (!ok || !same()) return fail('save', '復元は始めていません。いまの作業はそのままです');
    }
    st().set({ hold: '記録に復元しています…' });
    if (!(await projectSaves.flush(session))) return fail('save', `自動保存に失敗しているため、復元は始めていません。いまの作業はそのままです。${st().saveError?.message ?? ''}`);
    if (!same()) return fail('save', '制作物が変わったため、復元は始めていません');
    const r = await loadHead(projectId);
    if (r.kind !== 'ok') return fail('save', '履歴を読めないため、復元は始めていません。いまの作業はそのままです');
    let head = r.head;
    const tp = tabPlanOf(head);
    if (!tp.fresh) {
      hv().setHead(head);
      return fail('save', STALE_MESSAGE);
    }
    const point = head.points.find((p) => p.id === pointId);
    if (!point) return fail('save', new HistoryError('noPoint').message);
    if (point.planId !== tp.planId) return fail('save', 'この記録は、編集中の案のものではありません。先にその案に切り替えてください');
    const planId = point.planId;
    // 2. 素材：戻す地点の本体（指紋）と素材（中身まで）を確かめる。書く前に分かるものは、ここで止める
    onStep('assets');
    const body = await loadPointBody(projectId, point);
    if (!body.ok) return fail('assets', `この記録は読めないため、復元できません（${body.reason}）。いまの作業と記録はそのままです`);
    const blobs = await loadBlobs(projectId, Object.values(body.state.assets));
    if (blobs.missing.length || blobs.damaged.length) {
      const bad = new Set([...blobs.missing, ...blobs.damaged]);
      const names = Object.entries(body.state.assets).filter(([, h]) => bad.has(h)).map(([n]) => n);
      return fail('assets', `この記録で使う画像のデータが${blobs.missing.length ? '見つからない' : '壊れている'}ため、復元は始めていません（${names.slice(0, 3).join('、')}）。いまの作業はそのままです`);
    }
    const built = viewProject({ id: projectId, name: p0.name }, body.state, blobs.data).project;
    const invalid = validateProject(built);
    if (invalid) return fail('assets', `この記録の中身が正しくないため、復元は始めていません（${invalid}）`);
    // 3. 容量（分からないときは止めない。書けなければトランザクションが失敗し、何も変わらない）
    onStep('space');
    const cur = st().project!;
    const prepared = await prepareSnapshot(cur);
    if (!same()) return fail('space', '制作物が変わったため、復元は始めていません');
    // 退避を省いてよいかは、確認の画面のときの結果を使わず、ここで確かめ直す（そのあとで地点が変わっていることがある）
    const bk = await needBackup(projectId, head, planId, prepared.fp);
    const est = await freeSpace();
    let need = 0;
    for (const d of blobs.data.values()) need += d.length;
    if (bk.need) {
      need += prepared.packed.length;
      for (const d of prepared.blobs.values()) need += d.length;
    }
    if (est && est.free < need * 1.2 + 1024 * 1024) return fail('space', `保存先の空きが足りないため、復元は始めていません（空き 約 ${mb(est.free)}・必要 約 ${mb(need)}）。いまの作業はそのままです`, true);
    // 4. 退避（トランザクション 1）
    onStep('backup', !bk.need);
    if (bk.need) {
      const info = backupInfo(point, st().page, prepared, Date.now());
      try {
        head = await projectSaves.serialize(projectId, () => writeBackup({ projectId, expectRev: head.rev, planId, prepared, info, now: info.createdAt }));
      } catch (e) {
        const q = !(e instanceof HistoryError) && classifySaveError(e).kind === 'quota';
        if (e instanceof HistoryError) void hv().load(projectId, true);
        return fail('backup', `戻す前の状態を記録に残せなかったため、復元は始めていません。いまの作業も記録も変わっていません（${e instanceof HistoryError ? e.message : q ? '保存先の容量が足りません' : classifySaveError(e).detail}）`, q);
      }
      backup = head.points.find((p) => p.id === info.id) ?? null;
      if (hv().projectId === projectId) hv().setHead(head);
    }
    if (!same()) return fail('backup', backup ? `制作物が変わったため、復元を取り消しました。戻す前の状態の記録「${backup.name}」は残っています` : '制作物が変わったため、復元は始めていません');
    // 5. 復元して保存（トランザクション 2）
    onStep('restore');
    // 開くページ：戻した地点の代表ページ（なければ今のページ）。日時と最後に見たページは地点に入れていない
    const lastPage = point.page && built.files[point.page] !== undefined ? point.page : cur.meta.lastPage;
    if (lastPage) built.meta = { ...built.meta, lastPage };
    let res: { head: HistoryHead; project: typeof built };
    try {
      res = await projectSaves.serialize(projectId, () => writeRestore({ projectId, expectRev: head.rev, planId, stamp: projectSaves.context(session)?.stamp, point, project: built, now: Date.now(), keep: bk.need ? undefined : bk.keep }));
    } catch (e) {
      const q = !(e instanceof HistoryError) && classifySaveError(e).kind === 'quota';
      void hv().load(projectId, true);
      const why = e instanceof HistoryError ? (e.why === 'baseChanged' ? `${e.message}。もう一度押すと、確かめ直して、必要なら戻す前の状態を記録に残してから戻します` : e.message) : q ? '保存先の容量が足りません' : classifySaveError(e).detail;
      return fail('restore', `復元を取り消しました。いまの作業は、復元する前のままです。${backup ? `戻す前の状態の記録「${backup.name}」は残っています。` : ''}元に戻すの記録も残っています（${why}）`, q);
    }
    // 6. 確定したあとだけ：前の回を閉じ、新しい回を開き、この案の元に戻すの記録を空にする
    useFlowView.getState().set({ drafts: {}, connecting: null, picker: null, test: null });
    st().restoreWork({ project: res.project, stamp: res.project.meta.updatedAt, planId, epoch: res.head.workEpoch });
    if (hv().projectId === projectId) hv().set({ head: res.head, status: 'ready', looking: null, cmp: null, tray: [] });
    onStep('done');
    const bkp = backup;
    toast.ok(`記録「${point.name}」に戻しました。${bkp ? `戻す前の状態は記録「${bkp.name}」に残しています。` : ''}この案の「元に戻す・やり直す」の記録は空になりました`, bkp ? { label: '戻す前の記録を見る', run: () => hv().set({ sel: bkp.id, looking: null, cmp: null }), alive: () => hv().head?.points.some((p) => p.id === bkp.id) === true } : undefined);
    return { ok: true, backup };
  } catch (e) {
    const c = classifySaveError(e);
    return fail('restore', `${backup ? `復元を取り消しました。いまの作業は、復元する前のままです。戻す前の状態の記録「${backup.name}」は残っています。` : '復元は始めていません。いまの作業はそのままです。'}（${c.detail}）`, c.kind === 'quota');
  } finally {
    if (st().saveSession === session && st().hold) st().set({ hold: null });
  }
}
