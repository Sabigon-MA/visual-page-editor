// Map の操作（ツールバー・一覧・詳細・キーボードから共通に使う）。
// 構想ページ・メモ・グループ・親子は Map の中だけの情報で、HTML は変えない。
// 実際のページの追加・複製・削除・改名は、Editor と同じ処理（actions.ts）を使う
import { CARD_H, CARD_W, CONCEPT_H, MEMO_H, MEMO_W, arrange, cardH, conceptKey, freeSpot, isConceptKey, mapId, overlapsOthers, packGroup, removeKeys, setGroup, type MapData } from '../../../doc/map';
import { useMapView } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { promptDialog } from '../../Dialog/confirm';
import { toast } from '../../common/Toast';
import { addPage, deletePage, duplicatePage, renamePage } from '../actions';
import { undoAction } from '../undoToast';
import { commitMap, groupKey, isGroupKey, isMemoKey, mapModelOf, memoKey, type MapModel } from './model';

const st = () => useStudio.getState();
const mv = () => useMapView.getState();

// Editor でページを開く（Map の選択・表示位置はそのまま覚えておく）
export function openInEditor(file: string) {
  if (st().project?.files[file] === undefined) return;
  st().setPage(file);
  st().setWorkspace('editor');
}

export function matches(model: MapModel, key: string, q: string): boolean {
  const t = q.trim().toLowerCase();
  if (!t) return true;
  if (isMemoKey(key)) return (model.map.memos.find((x) => memoKey(x.id) === key)?.text ?? '').toLowerCase().includes(t);
  const n = model.byKey.get(key);
  return !!n && (n.name.toLowerCase().includes(t) || (n.file ?? '').toLowerCase().includes(t));
}

// 新しく置く場所：選んでいるカードの右下。なければ今見ている範囲の左上の近く。
// ほかのカード・メモと重ならない場所にずらす
function spot(model: MapModel, w: number, h: number): { x: number; y: number } {
  const k = mv().sel.find((x) => model.map.pos[x]);
  const v = mv().view ?? { x: 0, y: 0, z: 1 };
  const at = k ? { x: model.map.pos[k].x + 40, y: model.map.pos[k].y + 60 } : { x: Math.round((80 - v.x) / v.z), y: Math.round((80 - v.y) / v.z) };
  return freeSpot(model.map, at, w, h);
}

// カードをほかのカードに重ねて置いたら、重ならない場所を提案する（押したときだけ動かす。1 回の元に戻すで戻る）
export function suggestFreeSpot(key: string) {
  const s = useStudio.getState();
  if (!s.project) return;
  const model = mapModelOf(s.project);
  const p = model.map.pos[key];
  if (!p || model.readOnly || !overlapsOthers(model.map, key)) return;
  const spot = freeSpot(model.map, p, CARD_W, cardH(key), new Set([key]));
  const { editRev, saveSession } = s;
  const alive = () => {
    const t = useStudio.getState();
    return t.editRev === editRev && t.saveSession === saveSession;
  };
  toast.warn('ほかのカードと重なっています', {
    label: '重ならない場所へずらす',
    alive,
    run: () => {
      if (!alive()) return;
      if (commitMap(mapModelOf(useStudio.getState().project!), (m) => ({ ...m, pos: { ...m.pos, [key]: spot } }), 'カードを重ならない場所へずらす')) toast.ok('重ならない場所へずらしました', undoAction());
    },
  });
}

export function select(key: string) {
  mv().select([key]);
  useMapView.setState({ reveal: { key, seq: (mv().reveal?.seq ?? 0) + 1 } });
}

// 新しいページは、選んでいるカードの近く（選んでいなければ見ている所）の空いた場所に置く
export async function addRealPage(model: MapModel) {
  const at = model.readOnly ? null : spot(model, CARD_W, CARD_H);
  const file = await addPage(at ? { at: (f) => (m) => ({ ...m, pos: { ...m.pos, [f]: at } }), mapBase: model.map } : undefined);
  if (file) select(file);
}

export async function addConcept(model: MapModel) {
  const name = await promptDialog({ title: '構想ページを追加', message: 'これから作るページの案です。HTML のファイルは作りません（「サイト全体」の中だけに残ります）。', input: { label: 'ページの名前', value: '新しいページの案' } });
  if (!name?.trim()) return;
  const id = mapId('c');
  const at = spot(model, CARD_W, CONCEPT_H);
  if (commitMap(model, (m) => ({ ...m, concepts: [...m.concepts, { id, name: name.trim() }], pos: { ...m.pos, [conceptKey(id)]: at } }), `構想ページ「${name.trim()}」の追加`)) select(conceptKey(id));
}

export function addMemo(model: MapModel) {
  const id = mapId('m');
  const at = spot(model, MEMO_W, MEMO_H);
  if (commitMap(model, (m) => ({ ...m, memos: [...m.memos, { id, text: '', x: at.x, y: at.y }] }), 'メモの追加')) {
    select(memoKey(id));
    mv().patch({ right: true, focusSeq: mv().focusSeq + 1 });
  }
}

// 選んだカード（ページ・構想）で新しいグループを作る。
// 離れたカードをまとめて、グループの枠にほかのカードが入って見えるときだけ、メンバーを空いている場所に並べる
export async function groupSelection(model: MapModel) {
  const members = mv().sel.filter((k) => model.byKey.has(k));
  if (!members.length) {
    toast.info('グループにまとめるカードを選んでください（Shift を押しながらクリックで複数選べます）');
    return;
  }
  const name = await promptDialog({ title: 'グループを作る', message: `選んだ ${members.length} 枚のカードを 1 つのグループにまとめます。「サイト全体」の中だけの整理で、ファイルやリンクは変わりません。`, input: { label: 'グループの名前', value: '新しいグループ' } });
  if (!name?.trim()) return;
  const id = mapId('g');
  let moved = false;
  const ok = commitMap(model, (m) => {
    let next: MapData = { ...m, groups: [...m.groups, { id, name: name.trim(), members: [] }] };
    for (const k of members) next = setGroup(next, k, id);
    const packed = packGroup(next, members);
    moved = packed.moved;
    return packed.map;
  }, `グループ「${name.trim()}」の作成`, { view: mv().view ?? undefined });
  if (!ok) return;
  mv().select([groupKey(id)]);
  if (moved) {
    useMapView.setState({ reveal: { key: members[0], seq: (mv().reveal?.seq ?? 0) + 1 } });
    toast.ok('ほかのカードと重ならないよう、グループのカードを空いている場所に並べました', undoAction());
  }
}

// 選んでいるものを消す。構想・メモ・グループ（グループは解除。カードは残る）は Map の中だけ。
// 実際のページは Editor と同じ確認つきの削除（1 ページずつ）
export async function deleteSelection(model: MapModel) {
  const sel = mv().sel;
  const pages = sel.filter((k) => model.byKey.get(k)?.kind === 'page');
  const local = sel.filter((k) => !pages.includes(k));
  if (pages.length > 1) {
    toast.info('ページの削除は 1 ページずつ行います');
    return;
  }
  if (pages.length === 1) {
    await deletePage(pages[0]);
    return;
  }
  if (!local.length) return;
  const concepts = local.filter(isConceptKey);
  const memos = local.filter(isMemoKey);
  const groups = local.filter(isGroupKey);
  const what = [concepts.length && `構想ページ ${concepts.length} 件`, memos.length && `メモ ${memos.length} 件`, groups.length && `グループ ${groups.length} 件の解除`].filter(Boolean).join('・');
  const ok = commitMap(model, (m) => {
    const next = removeKeys(m, concepts);
    return {
      ...next,
      concepts: next.concepts.filter((c) => !concepts.includes(conceptKey(c.id))),
      memos: next.memos.filter((x) => !memos.includes(memoKey(x.id))),
      groups: next.groups.filter((g) => !groups.includes(groupKey(g.id))),
    };
  }, `${what}の削除`);
  if (ok) {
    mv().select([]);
    toast.ok(`${what}を削除しました（HTML は変わっていません）`, undoAction());
  }
}

// 自動整列：全体を並べ直す。元に戻すと、配置と整列の前の表示位置・倍率も戻る
export function autoArrange(model: MapModel) {
  const view = mv().view ?? undefined;
  if (commitMap(model, (m) => arrange(model.nodes, model.links, m), '自動整列', { view })) {
    mv().fit();
    toast.ok('カードを並べ直しました', undoAction());
  }
}

export async function duplicate(file: string) {
  const f = await duplicatePage(file);
  select(f);
}

export { renamePage, deletePage };
