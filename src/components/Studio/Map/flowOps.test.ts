// @vitest-environment jsdom
// Page Flow の操作：href だけを書き換える・同じ名前のリンクを別々に扱う・1 回の元に戻す・構想への仮接続・古い下書き・エラー中は書かない
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocProject } from '../../../doc/types';

vi.mock('../../../store/docStorage', async (orig) => ({
  ...(await orig<typeof import('../../../store/docStorage')>()),
  putProject: vi.fn(async () => {}),
  logActivity: vi.fn(),
}));
const toasts: string[] = [];
vi.mock('../../common/Toast', () => ({ toast: Object.assign((m: string) => void toasts.push(m), { ok: (m: string) => void toasts.push(m), warn: (m: string) => void toasts.push(m), info: (m: string) => void toasts.push(m) }), useToast: { getState: () => ({ hide: vi.fn(), checkAction: vi.fn() }) } }));
const answers: { confirm: boolean[]; choice: string[] } = { confirm: [], choice: [] };
vi.mock('../../Dialog/confirm', () => ({
  promptDialog: vi.fn(async () => null),
  choiceDialog: vi.fn(async () => answers.choice.shift() ?? 'cancel'),
  confirmDialog: vi.fn(async () => answers.confirm.shift() ?? false),
}));

const { useStudio } = await import('../../../store/studio');
const { useFlowView } = await import('../../../store/flowView');
const { readMap, emptyMap } = await import('../../../doc/map');
const { targetOf } = await import('../../../doc/links');
const { mapModelOf } = await import('./model');
const { flowModelOf } = await import('./flowModel');
const { connect, disconnect, applyDraft, removeTent, dirtyDraft, staleDraft, selectLink } = await import('./flowOps');

const st = () => useStudio.getState();
const html = (title: string, body = '') => `<!DOCTYPE html>\n<html><head><title>${title}</title></head><body>\n${body}\n</body></html>`;
const INDEX = html(
  'トップ',
  [
    '<!-- 入口 -->',
    '<a class="btn" id="go" data-x="1" style="color:red">客室を見る</a>',
    "<a href='rooms/sea.html?plan=summer#price'><img src=\"a.png\" alt=\"海\"></a>",
    '<a href="booking.html">予約</a> <a href="booking.html">予約</a>',
    '<a href="">今のページ</a>',
    '<button onclick="location.href=\'faq.html\'">地図</button>',
  ].join('\n'),
);
function project(): DocProject {
  return {
    version: 2,
    id: `t-${Math.random()}`,
    name: 'テスト',
    files: {
      'index.html': INDEX,
      'booking.html': html('予約', '<div id="dates"></div>'),
      'faq.html': html('質問'),
      'rooms/sea.html': html('海側', '<a href="../booking.html">予約</a>'),
      'rooms/garden.html': html('庭側'),
    },
    assets: {},
    meta: { createdAt: 1, updatedAt: 1 },
  };
}
const model = () => flowModelOf(mapModelOf(st().project!));
const link = (file: string, text: string, nth = 0) => model().items.find((l) => l.file === file && l.text === text && l.nth === nth)!;
const files = () => st().project!.files;
const mapOf = () => readMap(st().project!.meta.map).data;
const draft = (id: string, value: string) => {
  const l = model().byId.get(id)!;
  useFlowView.getState().setDraft({ linkId: id, base: targetOf(l), page: files()[l.file], value, session: st().saveSession }, id);
};

beforeEach(() => {
  toasts.length = 0;
  answers.confirm = [];
  answers.choice = [];
  localStorage.clear();
  st().openProject(project());
  useFlowView.getState().load(st().project!.id);
});

describe('接続：href だけを書き換える', () => {
  it('href のない a に行き先を足す。class・id・data-*・style・コメントはそのまま', async () => {
    expect(await connect(model(), link('index.html', '客室を見る'), { kind: 'page', file: 'rooms/sea.html' })).toBe(true);
    expect(files()['index.html']).toBe(INDEX.replace('<a class="btn"', '<a href="rooms/sea.html" class="btn"'));
  });
  it('画像リンク：中の img と alt を残し、引用符の形も変えない', async () => {
    await connect(model(), link('index.html', '画像：海'), { kind: 'page', file: 'booking.html', hash: 'dates' });
    expect(files()['index.html']).toContain("<a href='booking.html#dates'><img src=\"a.png\" alt=\"海\"></a>");
  });
  it('同じ文字・同じ行き先のリンクでも、選んだ 1 つだけが変わる', async () => {
    await connect(model(), link('index.html', '予約', 1), { kind: 'page', file: 'faq.html' });
    expect(files()['index.html']).toContain('<a href="booking.html">予約</a> <a href="faq.html">予約</a>');
  });
  it('リンク元のフォルダから見た相対パスにする', async () => {
    await connect(model(), link('rooms/sea.html', '予約'), { kind: 'page', file: 'rooms/garden.html' });
    expect(files()['rooms/sea.html']).toContain('<a href="garden.html">予約</a>');
    await connect(model(), link('rooms/sea.html', '予約'), { kind: 'page', file: 'faq.html' });
    expect(files()['rooms/sea.html']).toContain('<a href="../faq.html">予約</a>');
  });
  it('同じページを選び直しても ? と # は残る（すでにこの行き先、で何もしない）', async () => {
    expect(await connect(model(), link('index.html', '画像：海'), { kind: 'page', file: 'rooms/sea.html' })).toBe(false);
    expect(files()['index.html']).toBe(INDEX);
  });
  it('JavaScript で動く要素は書き換えない', async () => {
    const js = model().items.find((l) => !l.editable)!;
    expect(js).toBeTruthy();
    expect(await connect(model(), js, { kind: 'page', file: 'faq.html' })).toBe(false);
    expect(files()['index.html']).toBe(INDEX);
  });
});

describe('元に戻す：1 回の操作 = 1 回', () => {
  it('接続も解除も 1 回で戻り、やり直せる', async () => {
    await connect(model(), link('index.html', '客室を見る'), { kind: 'page', file: 'faq.html' });
    st().undo();
    expect(files()['index.html']).toBe(INDEX);
    st().redo();
    expect(files()['index.html']).toContain('<a href="faq.html" class="btn"');
    await disconnect(model(), link('index.html', '予約', 0));
    expect(files()['index.html']).toContain('<a>予約</a> <a href="booking.html">予約</a>');
    st().undo();
    expect(files()['index.html']).toContain('<a href="booking.html">予約</a> <a href="booking.html">予約</a>');
  });
  it('解除は href 属性だけを外す（href="" とは区別する）', async () => {
    await disconnect(model(), link('index.html', '今のページ'));
    expect(files()['index.html']).toContain('<a>今のページ</a>');
    expect(link('index.html', '今のページ').href).toBeNull();
  });
});

describe('書き換えない場面', () => {
  it('コードにエラーがあるページは書き換えない', async () => {
    useStudio.setState({ errors: { 'index.html': [{ message: '閉じていないタグ', offset: 0 }] } });
    expect(await connect(model(), link('index.html', '客室を見る'), { kind: 'page', file: 'faq.html' })).toBe(false);
    expect(files()['index.html']).toBe(INDEX);
    expect(toasts.at(-1)).toMatch(/エラー/);
  });
  it('選んだあとで HTML が変わり、同じ要素か分からなければ書かない', async () => {
    const m = model();
    const item = link('index.html', '予約', 1);
    // 前に同じ形のリンクを足す：位置も変わり、同じ開始タグと文字のリンクが 3 つになる
    st().applyFiles({ 'index.html': INDEX.replace('<!-- 入口 -->', '<a href="booking.html">予約</a>') }, { origin: 'code' });
    const before = files()['index.html'];
    expect(await connect(m, item, { kind: 'page', file: 'faq.html' })).toBe(false);
    expect(files()['index.html']).toBe(before);
  });
});

describe('href の下書き', () => {
  it('自動では書かず、適用で 1 回の変更になる', () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html#q');
    expect(files()['index.html']).toBe(INDEX);
    expect(dirtyDraft(model(), id)).toBeTruthy();
    expect(applyDraft(model(), id)).toBe(true);
    expect(files()['index.html']).toContain('<a href="faq.html#q">予約</a> <a href="booking.html">予約</a>');
    expect(useFlowView.getState().drafts[id]).toBeUndefined();
  });
  it('下書きのあとでコードが変わったら古い下書きとして、適用しない', () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html');
    st().applyFiles({ 'index.html': INDEX.replace('<a href="booking.html">予約</a> ', '<a href="booking.html" class="new">予約</a> ') }, { origin: 'code' });
    expect(staleDraft(model(), id)).toBe(true);
    expect(applyDraft(model(), id)).toBe(false);
    expect(files()['index.html']).toContain('<a href="booking.html" class="new">予約</a>');
  });
  it('同じページのほかの所が変わっただけでも、古い下書きとして適用しない', async () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html');
    await connect(model(), link('index.html', '客室を見る'), { kind: 'page', file: 'faq.html' });
    const after = files()['index.html'];
    expect(staleDraft(model(), id)).toBe(true);
    expect(applyDraft(model(), id)).toBe(false);
    expect(files()['index.html']).toBe(after);
    // 元に戻すで下書きのときの HTML に戻れば、また適用できる
    st().undo();
    expect(staleDraft(model(), id)).toBe(false);
  });
  it('ほかのページが変わっても、この下書きは古くならない', () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html');
    st().applyFiles({ 'faq.html': html('質問', '<p>追加</p>') }, { origin: 'code' });
    expect(staleDraft(model(), id)).toBe(false);
  });
  it('別の制作物の下書きは使わない', () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html');
    st().openProject(project());
    useFlowView.getState().load(st().project!.id);
    expect(dirtyDraft(model(), id)).toBeNull();
    expect(applyDraft(model(), id)).toBe(false);
    expect(files()['index.html']).toBe(INDEX);
  });
  it('選択を外すだけなら聞かずに下書きを残し、別のリンクへ移るときは聞く', async () => {
    const id = link('index.html', '予約', 0).id;
    useFlowView.getState().patch({ sel: id });
    draft(id, 'faq.html');
    expect(await selectLink(model(), null)).toBe(true);
    expect(useFlowView.getState().sel).toBeNull();
    expect(useFlowView.getState().drafts[id]?.value).toBe('faq.html');
    expect(files()['index.html']).toBe(INDEX);
    useFlowView.getState().patch({ sel: id });
    answers.choice = ['cancel'];
    expect(await selectLink(model(), link('index.html', '客室を見る').id)).toBe(false);
    expect(useFlowView.getState().sel).toBe(id);
  });
  it('別のリンクへつなぐ前に聞き、「編集に戻る」なら何もしない', async () => {
    const id = link('index.html', '予約', 0).id;
    draft(id, 'faq.html');
    answers.choice = ['cancel'];
    expect(await connect(model(), link('index.html', '予約', 0), { kind: 'page', file: 'rooms/garden.html' })).toBe(false);
    expect(files()['index.html']).toBe(INDEX);
    expect(useFlowView.getState().drafts[id]?.value).toBe('faq.html');
  });
});

describe('構想への仮接続（Map の中だけ）', () => {
  const withConcept = () => st().applyMap({ ...emptyMap(), concepts: [{ id: 'k1', name: '夏の企画' }] }, { label: '構想' });
  it('href のないリンクから：HTML は変えず、手がかり（文字と何番目か）つきで Map に残す', async () => {
    withConcept();
    expect(await connect(model(), link('index.html', '客室を見る'), { kind: 'concept', key: 'c:k1' })).toBe(true);
    expect(files()['index.html']).toBe(INDEX);
    expect(mapOf().tentative).toEqual([{ from: 'index.html', to: 'c:k1', src: { text: '客室を見る', nth: 0 } }]);
    expect(model().tentOf.get(link('index.html', '客室を見る').id)?.to).toBe('c:k1');
  });
  it('href のあるリンクから：確認のうえ href を外して仮接続する。1 回で戻る', async () => {
    withConcept();
    answers.confirm = [true];
    await connect(model(), link('index.html', '今のページ'), { kind: 'concept', key: 'c:k1' });
    expect(files()['index.html']).toContain('<a>今のページ</a>');
    expect(mapOf().tentative[0]).toMatchObject({ to: 'c:k1', src: { text: '今のページ', nth: 0 } });
    st().undo();
    expect(files()['index.html']).toBe(INDEX);
    expect(mapOf().tentative).toEqual([]);
  });
  it('仮接続を外しても HTML は変わらない。実際の行き先をつなぐと仮接続は外れる', async () => {
    withConcept();
    await connect(model(), link('index.html', '客室を見る'), { kind: 'concept', key: 'c:k1' });
    expect(removeTent(model(), mapOf().tentative[0])).toBe(true);
    expect(files()['index.html']).toBe(INDEX);
    expect(mapOf().tentative).toEqual([]);
    await connect(model(), link('index.html', '客室を見る'), { kind: 'concept', key: 'c:k1' });
    await connect(model(), link('index.html', '客室を見る'), { kind: 'page', file: 'faq.html' });
    expect(mapOf().tentative).toEqual([]);
  });
  it('同じ文字のリンクが複数あるリンクからは、仮接続を作らない', async () => {
    withConcept();
    expect(await connect(model(), link('index.html', '予約', 1), { kind: 'concept', key: 'c:k1' })).toBe(false);
    expect(mapOf().tentative).toEqual([]);
    expect(files()['index.html']).toBe(INDEX);
  });
  it('あとで同じ文字のリンクが増えたら、どれとも決めずに要確認へ。新しいリンクをつないでも仮接続は消えない', async () => {
    withConcept();
    await connect(model(), link('index.html', '客室を見る'), { kind: 'concept', key: 'c:k1' });
    st().applyFiles({ 'index.html': INDEX.replace('<!-- 入口 -->', '<a>客室を見る</a>') }, { origin: 'code' });
    const m = model();
    expect(m.tentOf.size).toBe(0);
    expect(m.lostTents).toHaveLength(1);
    await connect(m, link('index.html', '客室を見る', 0), { kind: 'page', file: 'faq.html' });
    expect(files()['index.html']).toContain('<a href="faq.html">客室を見る</a>');
    expect(mapOf().tentative).toHaveLength(1);
    await disconnect(model(), link('index.html', '客室を見る', 1));
    expect(mapOf().tentative).toHaveLength(1);
  });
  it('リンク元の文字が変わっても仮接続は消さず、見つからないものとして残す', async () => {
    withConcept();
    await connect(model(), link('index.html', '客室を見る'), { kind: 'concept', key: 'c:k1' });
    st().applyFiles({ 'index.html': INDEX.replace('客室を見る', '部屋を見る') }, { origin: 'code' });
    expect(mapOf().tentative).toHaveLength(1);
    expect(model().lostTents).toHaveLength(1);
    expect(model().counts.check).toBeGreaterThan(0);
  });
});
