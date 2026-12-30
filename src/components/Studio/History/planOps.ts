// History の制作案の操作（段階 6-5：別案を作る・切り替える・しまう・名前とメモ・書き出す案の中身）。
// 切り替えの手順：下書きの確認 → hold（編集を止める）→ 最新まで自動保存 → 準備（トランザクションの外）→
// 保存の順番待ちの中で projects・histories・works・blobs を 1 つのトランザクションで確かめてから書く → 成功したときだけ画面を入れ替える。
// 途中で失敗したら何も変わらず、今の案のまま編集を続けられる
import { scanRefs, type RefScan } from '../../../doc/assetRefs';
import type { DocProject } from '../../../doc/types';
import { hashAvailable } from '../../../history/hash';
import { newPlanId, quickPlanName } from '../../../history/head';
import type { WorkBody } from '../../../history/types';
import { checkWork, HistoryError, loadBlobs, loadHead, loadHeadAndWork, loadPointBody, loadWork, writeBranch, writePlanArchived, writePlanText, writeQuickFork, writeSwitch } from '../../../history/historyDB';
import { prepareSnapshot, viewProject } from '../../../history/snapshot';
import type { AssetHash, HistoryHead, PointState } from '../../../history/types';
import { pendingDrafts, useFlowView } from '../../../store/flowView';
import { classifySaveError } from '../../../store/saveQueue';
import { projectSaves, stashedUndo, useStudio } from '../../../store/studio';
import { useHistoryView, WORK } from '../../../store/historyView';
import { STALE_MESSAGE, tabPlanOf } from '../../../store/tabPlan';
import { confirmDialog } from '../../Dialog/confirm';
import { toast, useToast } from '../../common/Toast';

const st = () => useStudio.getState();
const hv = () => useHistoryView.getState();

const QUOTA = '保存先（このブラウザ）の容量が足りないため、何も変えていません。いまの案のまま編集を続けられます。使っていない制作物や大きな画像を削除してから、もう一度お試しください';

// 編集中ではない案の「いまの作業」を選んだときの選択の値
export const planWork = (planId: string) => `work:${planId}`;
export const planOfSel = (sel: string): string | null => (sel.startsWith('work:') ? sel.slice(5) : null);

let switching = false;
export const isSwitching = () => switching;

// hash から素材の名前を引いて、画面に出す一覧にする
function assetNames(assets: Record<string, AssetHash>, hashes: AssetHash[], max = 3): string {
  const set = new Set(hashes);
  const names = Object.entries(assets).filter(([, h]) => set.has(h)).map(([n]) => n);
  return names.slice(0, max).join('、') + (names.length > max ? ` ほか ${names.length - max} 件` : '');
}

// 切り替えられない理由（切り替えられるなら null）
export function switchBlocked(planId: string): string | null {
  const s = st();
  const h = hv();
  if (!s.project) return '制作物が開かれていません';
  if (switching || s.hold) return '案を切り替えています。終わるまでお待ちください';
  if (!hashAvailable()) return 'このブラウザー（または開き方）では、制作案を使えません。https で開くか、デスクトップ版を使ってください';
  if (h.status !== 'ready' || !h.head) return h.reason || '履歴を読み込み中です';
  if (h.saving) return '状態を記録しています。終わるまでお待ちください';
  if (h.stale) return STALE_MESSAGE;
  const plan = h.head.plans.find((p) => p.id === planId);
  if (!plan) return 'この制作案が見つかりません';
  if (plan.id === h.head.editingPlanId) return 'いま編集している案です'; // 画面の head の編集中の案は、このタブの案（seenHead）
  if (plan.archived) return 'しまってある案です。先に「再表示」してください';
  if (s.saveState === 'error') return `自動保存に失敗しているため、案を切り替えられません。いまの案のまま編集を続けられます。${s.saveError?.message ?? ''}`;
  return null;
}

// 切り替えのトランザクションで止まったときの文（地点の保存と共通の文を、切り替え用に言い換える）
function switchMessage(e: HistoryError): string {
  if (e.why === 'changed') return 'ほかのタブ（または画面）でこの制作物が保存されたため、案を切り替えていません（古い状態で上書きしないため）。今の編集内容はこの画面に残っています。バックアップを保存してから、制作物を開き直してください';
  if (e.why === 'deleted') return 'この制作物は、ほかのタブ（または画面）で削除されています。案は切り替えていません';
  if (e.why === 'damagedBlob') return `以前の記録に入っている画像のデータが壊れているため、案を切り替えていません。今の編集内容と、ほかの記録はそのままです。${e.message.split('そのままです。')[1] ?? ''}`;
  if (e.why === 'missingBlob') return e.message;
  return `${e.message} いまの案のまま編集を続けられます`;
}

// 編集中の案を切り替える。切り替えたら true
export async function switchToPlan(planId: string): Promise<boolean> {
  const why = switchBlocked(planId);
  if (why) {
    toast.warn(why);
    return false;
  }
  const s0 = st();
  const projectId = s0.project!.id;
  const session = s0.saveSession;
  const fromId = tabPlanOf(hv().head!).planId;
  const name0 = hv().head!.plans.find((p) => p.id === planId)!.name;
  const same = () => st().saveSession === session && st().project?.id === projectId;
  switching = true;
  try {
    // Page Flow の下書きは、回が変わると使えなくなるので先に聞く（ここでは消さない。切り替えられたときだけ捨てる）
    const drafts = pendingDrafts();
    if (drafts.length) {
      const ok = await confirmDialog({
        title: '未確定の href の変更があります',
        message: `ページのつながりのコード欄に、まだ HTML に書き込んでいない変更が ${drafts.length} 件あります（${drafts.map((d) => `「${d.base.text}」→ ${d.value}`).slice(0, 3).join('、')}）。\n案を切り替えると、この下書きは消えます。残すときは「編集に戻る」を押し、「サイト全体」の「ページのつながり」で「適用」してください。`,
        ok: '下書きを捨てて切り替える',
        cancel: '編集に戻る',
        danger: true,
      });
      if (!ok || !same()) return false;
    }
    // ここから終わるまで、ファイル・Map・素材を変える操作は何もしない（画像の読み込みの結果も入れない）
    st().set({ hold: `「${name0}」に切り替えています…` });
    if (!(await projectSaves.flush(session))) {
      toast.warn(`自動保存に失敗しているため、案を切り替えていません。いまの案のまま編集を続けられます。${st().saveError?.message ?? ''}`);
      return false;
    }
    if (!same()) return false;
    // 最新の履歴で確かめる（ほかのタブが切り替えていないか）
    const r = await loadHead(projectId);
    if (!same()) return false;
    if (r.kind !== 'ok') {
      void hv().load(projectId, true);
      toast.warn('履歴を読めないため、案を切り替えていません。いまの案のまま編集を続けられます');
      return false;
    }
    const head = r.head;
    // ほかのタブが切り替えていたら、このタブの中身は古い。画面の案はこのタブの中身のまま（seenHead）にして、保存を止める
    const tp = tabPlanOf(head);
    if (!tp.fresh || tp.planId !== fromId) {
      hv().setHead(head);
      toast.warn(STALE_MESSAGE);
      return false;
    }
    const to = head.plans.find((p) => p.id === planId);
    if (!to || to.archived) {
      hv().setHead(head);
      toast.warn(to ? new HistoryError('archived').message : new HistoryError('noPlan').message);
      return false;
    }
    // 準備：今の案のいまの作業（保存済みの中身）と、切り替え先の作業・素材（中身まで確かめる）
    const current = await prepareSnapshot(st().project!);
    const work = await loadWork(projectId, planId);
    if (!work.ok) {
      toast.warn(`「${to.name}」の作業を読めないため、切り替えていません（${work.reason}）。いまの案のまま編集を続けられます`);
      return false;
    }
    const blobs = await loadBlobs(projectId, Object.values(work.state.assets));
    if (blobs.missing.length || blobs.damaged.length) {
      const bad = [...blobs.missing, ...blobs.damaged];
      toast.warn(`「${to.name}」で使う画像のデータが${blobs.missing.length ? '見つからない' : '壊れている'}ため、切り替えていません（${assetNames(work.state.assets, bad)}）。いまの案と「${to.name}」はどちらもそのままです`);
      return false;
    }
    if (!same()) return false;
    const built = viewProject({ id: projectId, name: st().project!.name }, work.state, blobs.data).project;
    if (work.body.lastPage) built.meta = { ...built.meta, lastPage: work.body.lastPage };
    const res = await projectSaves.serialize(projectId, () =>
      writeSwitch({ projectId, stamp: projectSaves.context(session)?.stamp, expectRev: head.rev, expectEpoch: head.workEpoch, fromPlanId: fromId, current, target: { planId, fp: work.body.fp, project: built }, now: Date.now() }),
    );
    // 成功：ここで初めて画面を入れ替える
    useFlowView.getState().set({ drafts: {}, connecting: null, picker: null, test: null });
    // 切り替えの途中で読み込みが終わり、追加しなかった画像のお知らせは、消さずに切り替えのお知らせに続けて出す
    const prev = useToast.getState().toast?.message ?? '';
    const dropped = prev.includes('読み込み中だった画像') ? `。${prev}` : '';
    useToast.getState().hide();
    const { trimmed } = st().switchPlan({ project: res.project, stamp: res.project.meta.updatedAt, from: fromId, to: planId, epoch: res.head.workEpoch });
    if (hv().projectId === projectId) {
      hv().fold(planId, false); // 編集する案は、履歴マップで見失わないように開く
      hv().set({ head: res.head, status: 'ready', sel: WORK, looking: null, cmp: null, tray: [] });
    }
    // 読み込み中だった画像を追加しなかったお知らせが続くときは、注意の印にする
    toast[dropped ? 'warn' : 'ok']((trimmed ? `「${to.name}」に切り替えました。この案の元に戻すの記録は、一部だけ残っています` : `「${to.name}」に切り替えました。元に戻すの記録は案ごとに残ります`) + dropped);
    return true;
  } catch (e) {
    if (e instanceof HistoryError) {
      if (e.why === 'planChanged' || e.why === 'headChanged' || e.why === 'noPlan' || e.why === 'archived') void hv().load(projectId, true);
      toast.warn(switchMessage(e));
      return false;
    }
    const c = classifySaveError(e);
    toast.warn(c.kind === 'quota' ? QUOTA : `案を切り替えられませんでした。何も変わっていません。いまの案のまま編集を続けられます（${c.detail}）`);
    return false;
  } finally {
    switching = false;
    if (st().saveSession === session && st().hold) st().set({ hold: null });
  }
}

// --- UX-04「＋ 別案を試す」 ---

export const QUICK_FORK_TIP = 'いまの作業をそのまま写した別案を作り、すぐその案で編集を始めます（名前は自動。記録がなくても使えます。元の案はそのまま残ります）';

// 別案を試せない理由（試せるなら null）。保存地点がなくても使える
export function quickForkBlocked(): string | null {
  const s = st();
  const h = hv();
  if (!s.project) return '制作物が開かれていません';
  if (switching || s.hold) return '案を切り替えています。終わるまでお待ちください';
  if (!hashAvailable()) return 'このブラウザー（または開き方）では、制作案を使えません。https で開くか、デスクトップ版を使ってください';
  if (h.projectId !== s.project.id || h.status !== 'ready') return h.reason || '履歴を読み込み中です';
  if (h.saving) return '状態を記録しています。終わるまでお待ちください';
  if (h.stale) return STALE_MESSAGE;
  if (s.saveState === 'error') return `自動保存に失敗しているため、別案を作れません。いまの案のまま編集を続けられます。${s.saveError?.message ?? ''}`;
  return null;
}

// いまの作業をそのまま写した別案を作り、すぐその案に切り替える（名前は自動。確認は、Page Flow の下書きがあるときだけ）。
// 画面（編集中のページ・ワークスペース）はそのまま。新しい案の「元に戻す」は空から始まり、元の案の記録は元の案に残る。
// 途中で失敗したら何も変わらず、元の案のまま編集を続けられる。作った案の ID を返す（作らなかったら null）
export async function quickFork(): Promise<string | null> {
  const why = quickForkBlocked();
  if (why) {
    toast.warn(why);
    return null;
  }
  const s0 = st();
  const projectId = s0.project!.id;
  const session = s0.saveSession;
  const page0 = s0.page;
  const same = () => st().saveSession === session && st().project?.id === projectId;
  switching = true; // 2 回押しても 1 つしか作らない（終わるまで、切り替え・別案はどれも受け付けない）
  try {
    const drafts = pendingDrafts();
    if (drafts.length) {
      const ok = await confirmDialog({
        title: '未確定の href の変更があります',
        message: `ページのつながりのコード欄に、まだ HTML に書き込んでいない変更が ${drafts.length} 件あります（${drafts.map((d) => `「${d.base.text}」→ ${d.value}`).slice(0, 3).join('、')}）。\n別案に切り替えると、この下書きは消えます。残すときは「編集に戻る」を押し、「サイト全体」の「ページのつながり」で「適用」してください。`,
        ok: '下書きを捨てて別案を作る',
        cancel: '編集に戻る',
        danger: true,
      });
      if (!ok || !same()) return null;
    }
    st().set({ hold: '別案を作っています…' });
    if (!(await projectSaves.flush(session))) {
      toast.warn(`自動保存に失敗しているため、別案を作っていません。いまの案のまま編集を続けられます。${st().saveError?.message ?? ''}`);
      return null;
    }
    if (!same()) return null;
    // 最新の履歴で確かめる（ほかのタブが切り替え・作成していないか）
    const r = await loadHead(projectId);
    if (!same()) return null;
    if (r.kind === 'future' || r.kind === 'broken') {
      void hv().load(projectId, true);
      toast.warn('履歴を読めないため、別案を作っていません。いまの案のまま編集を続けられます');
      return null;
    }
    const head = r.kind === 'ok' ? r.head : null;
    let fromId: string | null = null;
    if (head) {
      const tp = tabPlanOf(head);
      if (!tp.fresh) {
        hv().setHead(head);
        toast.warn(STALE_MESSAGE);
        return null;
      }
      fromId = tp.planId;
    } else if (st().planBind.planId !== null) {
      // 開いたときにあった履歴がなくなっている（ほかの画面で消えた）。どの案の中身か分からないので作らない
      void hv().load(projectId, true);
      toast.warn('開いたときにあった履歴が見つからないため、別案を作っていません。いまの案のまま編集を続けられます');
      return null;
    }
    const current = await prepareSnapshot(st().project!);
    if (!same()) return null;
    const planId = newPlanId();
    const name = quickPlanName(head);
    const res = await projectSaves.serialize(projectId, () =>
      writeQuickFork({ projectId, stamp: projectSaves.context(session)?.stamp, expectRev: head?.rev ?? null, expectEpoch: head?.workEpoch ?? null, fromPlanId: fromId, current, plan: { id: planId, name }, firstPlanId: newPlanId(), now: Date.now() }),
    );
    // 成功：ここで初めて画面を入れ替える（中身は同じ。編集中のページはそのまま）
    useFlowView.getState().set({ drafts: {}, connecting: null, picker: null, test: null });
    useToast.getState().hide();
    const project = { ...res.project, meta: { ...res.project.meta, lastPage: page0 } };
    st().switchPlan({ project, stamp: res.project.meta.updatedAt, from: res.fromPlanId, to: planId, epoch: res.head.workEpoch, keepView: true });
    if (hv().projectId === projectId) {
      hv().fold(planId, false);
      hv().set({ head: res.head, status: 'ready', sel: WORK, looking: null, cmp: null, tray: [] });
    }
    const fromName = res.head.plans.find((p) => p.id === res.fromPlanId)?.name ?? '';
    toast.ok(`「${name}」を作って切り替えました。「${fromName}」はそのまま残っています（上の案の切り替えから戻れます）`, { label: `「${fromName}」に戻る`, run: () => void switchToPlan(res.fromPlanId), alive: () => st().project?.id === projectId && hv().head?.editingPlanId === planId && hv().head?.plans.some((p) => p.id === res.fromPlanId) === true });
    return planId;
  } catch (e) {
    if (e instanceof HistoryError) {
      if (e.why === 'planChanged' || e.why === 'headChanged' || e.why === 'initialized') void hv().load(projectId, true);
      toast.warn(e.why === 'initialized' || e.why === 'planChanged' || e.why === 'headChanged' ? 'ほかのタブ（または画面）で履歴が変わったため、別案を作っていません。最新の履歴を読み直したので、もう一度お試しください。いまの案のまま編集を続けられます' : e.why === 'changed' ? 'ほかのタブ（または画面）でこの制作物が保存されたため、別案を作っていません（古い状態で上書きしないため）。今の編集内容はこの画面に残っています。バックアップを保存してから、制作物を開き直してください' : switchMessage(e).replace('案を切り替えていません', '別案を作っていません'));
      return null;
    }
    const c = classifySaveError(e);
    toast.warn(c.kind === 'quota' ? '保存先（このブラウザ）の容量が足りないため、別案を作っていません。何も変わっていません。いまの案のまま編集を続けられます' : `別案を作れませんでした。何も変わっていません。いまの案のまま編集を続けられます（${c.detail}）`);
    return null;
  } finally {
    switching = false;
    if (st().saveSession === session && st().hold) st().set({ hold: null });
  }
}

// 地点から別案を作る（編集中の案・メイン・projects は変えない）。成功したら null、失敗したら画面に出す理由
// main：新しい案をメインにもする（6-6。編集中の案は変えない。採用するのは、確かめた地点と同じ指紋の中身）
export async function createBranch(pointId: string, text: { name: string; memo: string }, main = false): Promise<string | null> {
  const projectId = st().project?.id;
  const head = hv().head;
  if (!projectId || !head) return '制作物が開かれていません';
  if (!hashAvailable()) return 'このブラウザー（または開き方）では、制作案を使えません';
  if (!text.name.trim()) return '案の名前を入れてください';
  const point = head.points.find((p) => p.id === pointId);
  if (!point) return new HistoryError('noPoint').message;
  try {
    // 地点の中身と素材を、トランザクションの外で先に確かめる（壊れた地点から案を作らない）
    const body = await loadPointBody(projectId, point);
    if (!body.ok) return `この記録の中身を読めないため、別案を作っていません（${body.reason}）`;
    const b = await loadBlobs(projectId, Object.values(body.state.assets));
    if (b.missing.length || b.damaged.length) return `この記録の画像のデータが${b.missing.length ? '見つからない' : '壊れている'}ため、別案を作っていません（${assetNames(body.state.assets, [...b.missing, ...b.damaged])}）。今の案と記録はそのままです`;
    const planId = newPlanId();
    let expectRev = head.rev;
    if (main) {
      // メインを変えるので、このタブの中身と案を確かめる（6-5.1）
      const g = await checkTab();
      if (!g.ok) return g.reason;
      if (g.head) expectRev = g.head.rev;
    }
    const next = await projectSaves.serialize(projectId, () => writeBranch({ projectId, expectRev, point, plan: { id: planId, name: text.name.trim(), memo: text.memo }, now: Date.now(), main }));
    if (hv().projectId === projectId) hv().set({ head: next, status: 'ready', sel: planWork(planId) });
    toast.ok(main ? `新しい案「${text.name.trim()}」を作り、メインの案にしました。編集中の案は変わっていません` : `別案「${text.name.trim()}」を作りました。編集中の案は変わっていません`, { label: 'この案を編集する', run: () => void switchToPlan(planId), alive: () => st().project?.id === projectId && hv().head?.editingPlanId !== planId && hv().head?.plans.some((p) => p.id === planId) === true });
    return null;
  } catch (e) {
    if (e instanceof HistoryError) {
      if (e.why === 'headChanged' || e.why === 'noPoint') void hv().load(projectId, true);
      return e.message;
    }
    const c = classifySaveError(e);
    return c.kind === 'quota' ? '保存先（このブラウザ）の容量が足りないため、別案を作っていません。何も変わっていません' : `別案を作れませんでした。何も変わっていません（${c.detail}）`;
  }
}

// 案をしまう・再表示する。成功したら null
export async function setPlanArchived(planId: string, archived: boolean): Promise<string | null> {
  const projectId = st().project?.id;
  if (!projectId) return '制作物が開かれていません';
  try {
    const next = await projectSaves.serialize(projectId, () => writePlanArchived(projectId, planId, archived, Date.now()));
    if (hv().projectId === projectId) {
      const sel = hv().sel;
      hv().set({ head: next, status: 'ready', sel: archived && (sel === planWork(planId) || next.points.some((p) => p.id === sel && p.planId === planId)) ? WORK : sel });
    }
    const name = next.plans.find((p) => p.id === planId)?.name ?? '';
    toast.ok(archived ? `「${name}」をしまいました。記録は消えていません（左の「しまってある案」から再表示できます）` : `「${name}」を再表示しました`);
    return null;
  } catch (e) {
    void hv().load(projectId, true);
    if (e instanceof HistoryError) return e.message;
    return e instanceof Error && !(e instanceof DOMException) ? e.message : `変えられませんでした（${classifySaveError(e).detail}）`;
  }
}

// 案の名前とメモを変える。before：編集を始めたときの値。ほかのタブが先に変えていたら、上書きせずに最新を返す
export async function savePlanText(planId: string, text: { name: string; memo: string }, before: { name: string; memo: string }): Promise<{ error: string; latest?: { name: string; memo: string } } | null> {
  const projectId = st().project?.id;
  if (!projectId) return { error: '制作物が開かれていません' };
  if (!text.name.trim()) return { error: '案の名前を入れてください' };
  try {
    const next = await projectSaves.serialize(projectId, () => writePlanText(projectId, planId, text, before));
    if (hv().projectId === projectId) hv().setHead(next);
    return null;
  } catch (e) {
    if (e instanceof HistoryError) {
      void hv().load(projectId, true);
      return { error: e.message, latest: e.latest };
    }
    return { error: `名前とメモを変えられませんでした（${classifySaveError(e).message}）` };
  }
}

// 書き出す案の中身。編集中の案は画面の最新（J-16）。ほかの案は、その案の保存した作業と素材だけ。
// 履歴と作業を 1 つのトランザクションで読み、このタブの中身が最新の履歴と合っているか（tabPlanOf）を確かめる。
// 合っていなければ、どの中身がその案かを正しく決められないので、書き出さない（理由を返す。控えはいつでも書き出せる）
export type PlanProject = { ok: true; head: HistoryHead; editing: boolean; project: DocProject; state: PointState | null; history: RefScan[]; missing: string[] } | { ok: false; reason: string; gate?: boolean };

// 通常の書き出し・比較・採用・復元の前に、このタブの中身と案を確かめる（6-5.1 DH-11）。
// 競合を検出済みの回、削除された制作物、履歴を読めない・壊れている・新しい版、このタブの案と最新の履歴がずれているときは止める。
// head：履歴のない正常な制作物では null（従来どおり使える）。控えはここを通さない（いつでも書き出せる）
export type TabGate = { ok: true; head: HistoryHead | null; exists: true; work: WorkBody | undefined } | { ok: false; reason: string };
export const GATE_CONFLICT = '保存が止まっている（ほかのタブや画面で、この制作物が保存・削除された）ため、この画面の内容が最新か確かめられません。通常の書き出しは止めています。今の編集内容は「バックアップを保存」で残せます。続けるときは、最新を開き直してください';
export async function checkTab(planId?: string): Promise<TabGate> {
  const s = st();
  const p = s.project;
  if (!p) return { ok: false, reason: '制作物が開かれていません' };
  if (hv().projectId === p.id && hv().stale !== null) return { ok: false, reason: STALE_MESSAGE };
  if (s.saveError?.kind === 'conflict') return { ok: false, reason: GATE_CONFLICT };
  let r: Awaited<ReturnType<typeof loadHeadAndWork>>;
  try {
    r = await loadHeadAndWork(p.id, planId);
  } catch (e) {
    return { ok: false, reason: `保存先を読めないため、この画面の内容がどの案のものか確かめられません。通常の書き出しは止めています。今の編集内容は「バックアップを保存」で残せます（${classifySaveError(e).detail}）` };
  }
  if (st().project?.id !== p.id || st().saveSession !== s.saveSession) return { ok: false, reason: '操作のあいだに制作物が切り替わりました。もう一度お試しください' };
  if (!r.exists) return { ok: false, reason: 'この制作物は、ほかのタブ（または画面）で削除されています。通常の書き出しは止めています。今の編集内容は「バックアップを保存」で残せます' };
  if (r.head.kind === 'none') {
    // 履歴のない制作物：開いたときも履歴がなければ正常（従来どおり）。開いたときにあった履歴がなくなったのは異常
    if (st().planBind.planId === null) return { ok: true, head: null, exists: true, work: r.work };
    return { ok: false, reason: '開いたときにあった履歴が見つからないため、この画面の内容がどの案のものか確かめられません。通常の書き出しは止めています。今の編集内容は「バックアップを保存」で残せます' };
  }
  if (r.head.kind !== 'ok') return { ok: false, reason: `履歴を${r.head.kind === 'future' ? '新しい版の PageEdit で作られているため' : '読めないため'}、この画面の内容がどの案のものか確かめられません。通常の書き出しは止めています。今の編集内容は「バックアップを保存」で残せます` };
  const head = r.head.head;
  if (hv().projectId === p.id) hv().setHead(head);
  if (!tabPlanOf(head).fresh) return { ok: false, reason: STALE_MESSAGE };
  return { ok: true, head, exists: true, work: r.work };
}

export async function loadPlanProject(planId: string): Promise<PlanProject> {
  const g = await checkTab(planId);
  if (!g.ok) return { ok: false, reason: g.reason, gate: true };
  if (!g.head) return { ok: false, reason: '履歴がない制作物です' };
  const head = g.head;
  const tp = tabPlanOf(head);
  const r = { work: g.work };
  if (!head.plans.some((x) => x.id === planId)) return { ok: false, reason: 'この制作案が見つかりません（ほかの画面で変わった可能性があります）' };
  const cur = st().project!;
  if (planId === tp.planId) return { ok: true, head, editing: true, project: cur, state: null, history: [], missing: [] };
  const w = await checkWork(r.work);
  if (!w.ok) return { ok: false, reason: w.reason };
  const b = await loadBlobs(head.projectId, Object.values(w.state.assets));
  const { project, missing } = viewProject({ id: cur.id, name: cur.name }, w.state, b.data);
  // その案のしまってある元に戻すの記録（読み込み直したあとは空）
  const u = stashedUndo(planId);
  const keys = Object.keys(project.assets);
  const history = u ? [...u.past, ...u.future].map((x) => scanRefs(x.files, keys)) : [];
  return { ok: true, head, editing: false, project, state: w.state, history, missing };
}
