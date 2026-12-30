// Page Flow の操作：リンクの接続・変更・解除（HTML の href だけを書き換える）、構想への仮接続（Map の中だけ）、href の下書き。
// どの操作も 1 回の「元に戻す」で戻る。書き換える前に、選んだリンクが今の HTML でも同じ要素かを確かめる
import { STATUS_LABEL, locate, nextHref, targetOf, writeHref, type LinkItem } from '../../../doc/links';
import type { MapTentative } from '../../../doc/map';
import { useFlowView, type FlowMode } from '../../../store/flowView';
import { blockedBy, docOf, useStudio } from '../../../store/studio';
import { choiceDialog, confirmDialog } from '../../Dialog/confirm';
import { toast } from '../../common/Toast';
import { undoAction } from '../undoToast';
import { commitMap } from './model';
import type { FlowModel } from './flowModel';

const st = () => useStudio.getState();
const fv = () => useFlowView.getState();

export type Dest = { kind: 'page'; file: string; hash?: string } | { kind: 'concept'; key: string };

const short = (t: string) => (t.length > 18 ? `${t.slice(0, 17)}…` : t);
// 仮接続のリンク元が同じか（ページ・文字・何番目か）。リンク元を 1 つに決められた仮接続（model.tentOf）にだけ使う
const sameSrc = (a: MapTentative, t: MapTentative) => t.from === a.from && !!t.src && !!a.src && t.src.text === a.src.text && t.src.nth === a.src.nth;
// このリンクのページに、同じ文字のリンクが複数あるか（あると、あとで取り違えるおそれがある）
const ambiguous = (model: FlowModel, item: LinkItem) => (model.byFile.get(item.file) ?? []).filter((l) => l.text === item.text).length > 1;

// 今の制作物の、このリンクの下書き（ほかの制作物・開き直す前の下書きは使わない）
export function draftOf(linkId: string | null) {
  if (!linkId) return null;
  const d = fv().drafts[linkId];
  return d && d.session === st().saveSession ? d : null;
}
// 下書きが今の href と違う（未確定の変更がある）
export function dirtyDraft(model: FlowModel, linkId: string | null) {
  const d = draftOf(linkId);
  if (!d) return null;
  const l = model.byId.get(d.linkId);
  return d.value !== (l?.href ?? '') ? d : null;
}
// 下書きのあとでページの HTML が変わった（古い下書き。適用すると新しいコードを上書きしてしまうので、適用できない）
// どこが変わったかは見分けず、同じページの HTML が少しでも変われば古いとみなす（簡易な対策）
export function staleDraft(model: FlowModel, linkId: string) {
  const d = draftOf(linkId);
  if (!d) return false;
  const l = model.byId.get(linkId);
  return !l || l.file !== d.base.file || l.openTag !== d.base.openTag || st().project?.files[d.base.file] !== d.page;
}

// 未確定の下書きがあるリンクから離れる前に聞く。続けてよければ true
async function leaveDraft(model: FlowModel, linkId: string | null, what: string): Promise<boolean> {
  const d = dirtyDraft(model, linkId);
  if (!d) return true;
  const l = model.byId.get(d.linkId);
  const stale = staleDraft(model, d.linkId);
  const c = await choiceDialog({
    title: '未確定の href の変更があります',
    message: `「${l?.text ?? d.base.text}」（${d.base.file}）\n変更前：${l?.href ?? '（href なし）'}\n変更後：${d.value}\n\n${stale ? 'この下書きは古くなっています（あとでこのページの HTML が変わりました）。適用はできません。' : `${what}前に、この変更をどうしますか。`}`,
    ...(stale ? { ok: '破棄して続ける' } : { ok: '適用して続ける', alt: '破棄して続ける' }),
    cancel: '編集に戻る',
  });
  if (c === 'ok' && !stale) return applyDraft(model, d.linkId);
  if (c === 'alt' || (c === 'ok' && stale)) {
    fv().setDraft(null, d.linkId);
    return true;
  }
  fv().patch({ code: true });
  return false;
}

// リンクを選ぶ（別のリンクに移るときは、下書きがあれば先に聞く）。
// 選択を外すだけ（linkId が null）なら聞かない。下書きはリンクごとに残り、一覧・カードの印からまた開ける
export async function selectLink(model: FlowModel, linkId: string | null, opts: { mode?: FlowMode; reveal?: boolean } = {}): Promise<boolean> {
  const cur = fv().sel;
  if (cur !== linkId && linkId !== null && !(await leaveDraft(model, cur, '別のリンクに移る'))) return false;
  if (cur && linkId === null && dirtyDraft(model, cur)) toast.info('href の下書きは残しています（まだ HTML には書いていません）。「● 未確定」の印のリンクを選ぶと続けられます');
  const l = linkId ? model.byId.get(linkId) : null;
  fv().patch({ sel: linkId, page: l ? l.file : fv().page, ...(opts.mode ? { mode: opts.mode } : {}) });
  if (l && opts.reveal) revealPage(l.file);
  return true;
}

export function selectPage(key: string | null, reveal = false) {
  fv().patch({ page: key, sel: null });
  if (key && reveal) revealPage(key);
}

export function revealPage(key: string) {
  fv().set({ reveal: { key, seq: (fv().reveal?.seq ?? 0) + 1 } });
}

// href を書き換える（null なら href 属性だけを外す）。Map の仮接続も同じ 1 回の変更で直す
function writeLink(model: FlowModel, item: LinkItem, href: string | null, label: string, tent?: (t: MapTentative[]) => MapTentative[]): boolean {
  const s = st();
  if (!s.project) return false;
  if (!item.editable) {
    toast.warn('このリンクは JavaScript などで動くため、ページのつながりでは書き換えません。「ページを作る」のコードで直してください');
    return false;
  }
  const err = blockedBy(s, item.file);
  if (err) {
    toast.warn(`${item.file} のコードにエラーがあるため、書き換えません（${err.message}）。コードを直すと続けられます`);
    return false;
  }
  const src = s.project.files[item.file];
  const node = src === undefined ? null : locate(src, targetOf(item), docOf);
  if (!node) {
    toast.warn('このリンクは HTML が変わったため、確かに同じものか分かりません。書き換えずにおきました。もう一度選んでください');
    return false;
  }
  const out = writeHref(src, node, href);
  if (out === src && !tent) return true;
  // 外すのは、このリンクだと確かに決められた仮接続だけ（決められないものは要確認に残す）
  const mine = model.tentOf.get(item.id);
  const needMap = !!tent || !!mine;
  if (needMap && model.base.readOnly && tent) {
    toast.warn('「サイト全体」の情報が読めないため、仮接続は変えられません');
    return false;
  }
  // href を付けたら、そのリンクの仮接続は外す（実際の行き先が決まったため）
  const fixTent = (list: MapTentative[]) => (tent ? tent(list) : href !== null && mine ? list.filter((t) => !sameSrc(mine, t)) : list);
  s.applyFiles({ [item.file]: out }, { origin: 'map', label, ...(needMap && !model.base.readOnly ? { map: (m) => ({ ...m, tentative: fixTent(m.tentative) }), mapBase: model.base.map } : {}) });
  fv().setDraft(null, item.id);
  toast.ok(`${label}`, undoAction());
  return true;
}

// 行き先を決める（ページ・ページの中の場所・構想）
export async function connect(model: FlowModel, item: LinkItem, dest: Dest): Promise<boolean> {
  fv().set({ connecting: null });
  if (!(await leaveDraft(model, item.id, 'つなぐ'))) return false;
  if (dest.kind === 'page') {
    const href = nextHref(item, dest.file, dest.hash);
    if (href === item.href) {
      toast.info('すでにこの行き先です');
      return false;
    }
    return writeLink(model, item, href, `リンクの接続：「${short(item.text)}」→ ${dest.file}${dest.hash ? `#${dest.hash}` : ''}`);
  }
  // 構想への仮接続（HTML には書かない）
  if (model.base.readOnly) {
    toast.warn('「サイト全体」の情報が読めないため、仮接続は作れません');
    return false;
  }
  const name = model.base.byKey.get(dest.key)?.name ?? '構想';
  const next: MapTentative = { from: item.file, to: dest.key, src: { text: item.text, nth: 0 } };
  const add = (list: MapTentative[]) => [...list.filter((t) => !sameSrc(next, t)), next];
  if (!item.editable) {
    toast.warn('このリンクは JavaScript などで動くため、ページのつながりでは書き換えません。「ページを作る」のコードで直してください');
    return false;
  }
  if (ambiguous(model, item)) {
    toast.warn(`このページには「${short(item.text)}」という文字のリンクが複数あり、仮接続のリンク元を見分けられません。文字を変えるか、実際のページにつないでください`);
    return false;
  }
  if (item.href !== null) {
    const ok = await confirmDialog({
      title: '今の行き先を外して、構想へ仮接続しますか',
      message: `「${item.text}」の今の行き先（href="${item.href}"）を HTML から外し、構想ページ「${name}」へ仮につなぎます。\n仮接続は「サイト全体」の中だけの情報で、書き出したサイトでは行き先のないリンクになります。元に戻すで戻せます。`,
      ok: '外して仮接続する',
    });
    if (!ok) return false;
    return writeLink(model, item, null, `構想への仮接続：「${short(item.text)}」→ ${name}`, add);
  }
  const label = `構想への仮接続：「${short(item.text)}」→ ${name}`;
  if (commitMap(model.base, (m) => ({ ...m, tentative: add(m.tentative) }), label)) toast.ok(`${label}（HTML は変わっていません）`, undoAction());
  return true;
}

// つなぎ先を外す：href 属性だけを外す。仮接続なら仮接続だけを外す（HTML は変えない）
export async function disconnect(model: FlowModel, item: LinkItem): Promise<boolean> {
  if (!(await leaveDraft(model, item.id, '外す'))) return false;
  const tent = model.tentOf.get(item.id);
  if (item.href === null) {
    if (!tent) {
      toast.info('このリンクには、まだ行き先がありません');
      return false;
    }
    return removeTent(model, tent);
  }
  return writeLink(model, item, null, `リンクの解除：「${short(item.text)}」（href を外しました）`);
}

export function removeTent(model: FlowModel, t: MapTentative): boolean {
  const label = '構想への仮接続を外す';
  if (commitMap(model.base, (m) => ({ ...m, tentative: m.tentative.filter((x) => x !== t && !(x.from === t.from && x.to === t.to && x.src?.text === t.src?.text && x.src?.nth === t.src?.nth)) }), label)) {
    toast.ok(`${label}（HTML は変わっていません）`, undoAction());
    return true;
  }
  return false;
}

// 下書きを HTML に書き込む
export function applyDraft(model: FlowModel, linkId: string): boolean {
  const d = draftOf(linkId);
  const item = model.byId.get(linkId);
  if (!d || !item) return false;
  if (staleDraft(model, linkId)) {
    toast.warn('この下書きは古くなっています（あとでこのページの HTML が変わりました）。新しいコードを上書きしないよう、適用しません');
    return false;
  }
  const v = d.value.trim();
  if (!v) {
    toast.info('href が空です。行き先を外すときは「つなぎ先を外す」を使います');
    return false;
  }
  if (v === item.href) {
    fv().setDraft(null, linkId);
    return true;
  }
  return writeLink(model, item, v, `href の変更：「${short(item.text)}」→ ${v}`);
}

// Editor で、このリンクの要素とコードの位置を開く
export function openLinkInEditor(item: LinkItem) {
  const s = st();
  if (!s.project || s.project.files[item.file] === undefined) return;
  s.setPage(item.file);
  st().select([item.path]);
  st().openCode(item.file);
  st().revealAt(item.file, item.start);
  st().setWorkspace('editor');
}

export const statusText = (l: LinkItem) => STATUS_LABEL[l.status];
