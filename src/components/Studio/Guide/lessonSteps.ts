// チュートリアル（UX-05）：見ているだけではなく、実際に操作して 1 ページを仕上げる。できたら、自動で次へ進む
import { create } from 'zustand';
import { LAYOUT_FILE } from '../../../doc/freeGrid';
import { parseHtml, type HNode } from '../../../doc/html';
import { innerText } from '../../../doc/links';
import { pressOf } from '../../../doc/press';
import type { DocProject } from '../../../doc/types';
import { lessonProject } from '../../../doc/templates';
import { logActivity, putProject } from '../../../store/docStorage';
import { useStudio } from '../../../store/studio';
import { toast } from '../../common/Toast';

// 今の画面のようす（手順ができたかを決める材料。画面に触らずに決められるようにして、テストできるようにする）
export interface Look {
  project: DocProject;
  page: string;
  busy: boolean; // 文字を書き換えている途中
  preview: boolean;
}
interface Base extends Look {
  tried: boolean; // この手順の中で、「動きを試す」を開いた
}
const links = (p: DocProject, page: string): { doc: ReturnType<typeof parseHtml>; a: HNode[] } => {
  const doc = parseHtml(p.files[page] ?? '');
  return { doc, a: doc.all.filter((n) => n.tag === 'a') };
};
const title = (p: DocProject, page: string) => {
  const src = p.files[page] ?? '';
  const h = parseHtml(src).all.find((n) => n.tag === 'h1');
  return h ? innerText(src, h).trim() : '';
};
const styles = (p: DocProject) => Object.entries(p.files).filter(([f]) => f.endsWith('.css') && f !== LAYOUT_FILE).map(([, s]) => s).join('\n');

export type StepId = 'word' | 'move' | 'look' | 'button' | 'press' | 'try';
export interface Step {
  id: StepId;
  title: string;
  how: string[]; // すること（順番に）
  done(now: Look, base: Base): boolean;
}
export const STEPS: Step[] = [
  { id: 'word', title: '見出しを、お店の名前に変える', how: ['「お店の名前」をダブルクリック', '好きな名前を入れて Enter'], done: (n, b) => !n.busy && title(n.project, n.page) !== title(b.project, b.page) && !!title(n.project, n.page) },
  { id: 'move', title: '見出しを動かす', how: ['見出しを押したまま、好きな場所へ引っぱって離す', '点線や色の線は、ほかのものとそろう目印です'], done: (n, b) => !n.busy && n.project.files[LAYOUT_FILE] !== b.project.files[LAYOUT_FILE] },
  { id: 'look', title: '見た目を選ぶ', how: ['見出しをクリックして選ぶ', '右の「見た目を選ぶ」から、好きな見本を押す'], done: (n, b) => !n.busy && styles(n.project) !== styles(b.project) },
  { id: 'button', title: 'ボタンを足す', how: ['左の「ボタン」を押す', 'ページの空いている所をクリック', '「お問い合わせ」と入れて Enter'], done: (n, b) => !n.busy && links(n.project, n.page).a.length > links(b.project, b.page).a.length },
  { id: 'press', title: '押したらどうなるかを決める', how: ['右の「ページを開く」を押す', '名前に「お問い合わせ」と入れて「作ってつなぐ」'], done: (n) => { const { doc, a } = links(n.project, n.page); return a.some((x) => pressOf(x, n.project, n.page, doc).kind !== 'none'); } },
  { id: 'try', title: '押して試す', how: ['上の「動きを試す」を押す', '自分で置いたボタンを押してみる', '見終わったら、右上の「編集に戻る」'], done: (n, b) => b.tried && !n.preview },
];

interface LessonState {
  projectId: string | null;
  step: number; // STEPS.length：全部できた
  base: Base | null;
}
export const useLesson = create<LessonState>()(() => ({ projectId: null, step: 0, base: null }));

const KEY = 'pageedit-welcome';
export const seenWelcome = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return true; // 覚えておけないときは、毎回出さない
  }
};
export const rememberWelcome = (how: 'start' | 'skip' | 'done') => {
  try {
    localStorage.setItem(KEY, how);
  } catch {
    /* 覚えられなくても、使うことはできる */
  }
};

export function lookNow(): Look | null {
  const s = useStudio.getState();
  return s.project ? { project: s.project, page: s.page, busy: !!s.editingText, preview: s.preview } : null;
}
const baseNow = (): Base | null => {
  const n = lookNow();
  return n && { ...n, tried: n.preview };
};

// はじめから受ける。練習用のページを新しく作るので、ほかの制作物には触らない
export async function startLesson(): Promise<string | null> {
  const p = lessonProject();
  await putProject(p);
  logActivity({ kind: 'create', projectId: p.id, name: p.name, detail: 'チュートリアル' });
  rememberWelcome('start');
  const s = useStudio.getState();
  s.openProject(p);
  s.setLayout({ leftPanel: 'add', rightOpen: true, codeOpen: false });
  useLesson.setState({ projectId: p.id, step: 0, base: baseNow() });
  return p.id;
}
export function endLesson(say = true) {
  if (!useLesson.getState().projectId) return;
  useLesson.setState({ projectId: null, step: 0, base: null });
  if (say) toast.ok('チュートリアルを終わりました。「？ 使い方」から、いつでももう一度受けられます');
}
export function goStep(step: number) {
  useLesson.setState({ step, base: baseNow() });
  if (step >= STEPS.length) rememberWelcome('done');
}
// とばす：ボタンを置いていないときは、ボタンを使う手順もとばす
export function skipStep() {
  const { step } = useLesson.getState();
  goStep(STEPS[step]?.id === 'button' ? step + 2 : step + 1);
}
// 画面が変わるたびに呼ぶ
export function checkLesson() {
  const l = useLesson.getState();
  const now = lookNow();
  const step = STEPS[l.step];
  if (!l.projectId || !now || now.project.id !== l.projectId || !l.base || !step) return;
  if (now.preview && !l.base.tried) return useLesson.setState({ base: { ...l.base, tried: true } });
  if (step.done(now, l.base)) goStep(l.step + 1);
}
