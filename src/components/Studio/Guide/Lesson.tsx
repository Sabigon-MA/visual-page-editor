// チュートリアルの案内（UX-05）：今することを 1 つずつ出し、押す場所を枠で示す。操作のじゃまをしない（枠は押せない）
import { useEffect, useRef, useState } from 'react';
import { useStudio } from '../../../store/studio';
import { useToastAbove } from '../Map/toastLift';
import { useFree } from '../Free/freeOps';
import { exportZip } from '../actions';
import { leaveEditor } from '../saveUi';
import { PRESS } from '../words';
import { checkLesson, endLesson, skipStep, STEPS, useLesson, type StepId } from './lessonSteps';
import c from './Lesson.module.css';

interface Box { x: number; y: number; w: number; h: number }
const boxOf = (e: Element | null | undefined): Box | null => {
  const r = e?.getBoundingClientRect();
  return r && r.width && r.height ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
};
// ページ（iframe）の中の要素の、画面での位置。見えている所だけ
function inPage(css: string, last = false): Box | null {
  const f = document.querySelector<HTMLIFrameElement>('iframe[title=キャンバス]');
  const all = f?.contentDocument?.querySelectorAll(css);
  const el = all?.[last ? all.length - 1 : 0];
  if (!f || !el) return null;
  const o = f.getBoundingClientRect();
  const z = o.width / f.offsetWidth || 1;
  const r = el.getBoundingClientRect();
  const view = document.querySelector('[data-zone=center]')?.getBoundingClientRect();
  const b = { x: o.left + r.left * z, y: o.top + r.top * z, w: r.width * z, h: r.height * z };
  return view && (b.y > view.bottom - 20 || b.y + b.h < view.top + 20) ? null : b;
}
const selectedTag = () => {
  const s = useStudio.getState();
  const f = document.querySelector<HTMLIFrameElement>('iframe[title=キャンバス]');
  return s.selected.length === 1 ? (f?.contentDocument?.querySelector(`[data-pe="${s.selected[0]}"]`)?.tagName ?? null) : null;
};
const tile = (name: string) => [...document.querySelectorAll('[data-zone=left] button')].find((b) => b.querySelector('b')?.textContent === name);

function target(id: StepId): Box | null {
  if (useStudio.getState().preview) return null;
  const q = (css: string) => boxOf(document.querySelector(css));
  switch (id) {
    case 'word':
    case 'move':
      return inPage('h1');
    case 'look':
      return (selectedTag() && q('[aria-label="見た目を選ぶ"]')) || inPage('h1');
    case 'button':
      if (useStudio.getState().editingText) return inPage('[data-pe-editing]');
      return useFree.getState().tool !== 'select' ? inPage('.pe-free') : (boxOf(tile('ボタン')) ?? q('nav[aria-label="足す・開く"] button'));
    case 'press':
      return (selectedTag() === 'A' && q(`[aria-label="${PRESS.title}"]`)) || inPage('a', true);
    case 'try':
      return boxOf([...document.querySelectorAll('[data-zone=top] button')].find((b) => b.textContent?.includes('動きを試す')));
  }
}

export function Lesson() {
  const { projectId, step } = useLesson();
  const project = useStudio((s) => s.project?.id ?? null);
  const preview = useStudio((s) => s.preview);
  const on = !!projectId && project === projectId;
  const [box, setBox] = useState<Box | null>(null);
  const [view, setView] = useState<Box | null>(null);
  const now = STEPS[step];
  const card = useRef<HTMLElement>(null);
  useToastAbove(card, [on, step, preview]); // お知らせは、案内の上に出す
  useEffect(() => {
    if (!on) return;
    checkLesson();
    return useStudio.subscribe(checkLesson);
  }, [on]);
  // 示す場所は、パネルの開け閉めやスクロールで動くので、短い間隔で測り直す（変わったときだけ描く）
  useEffect(() => {
    if (!on) return;
    const same = (a: Box | null, b: Box | null) => a === b || (!!a && !!b && Math.abs(a.x - b.x) + Math.abs(a.y - b.y) + Math.abs(a.w - b.w) + Math.abs(a.h - b.h) < 1);
    const read = () => {
      const b = now ? target(now.id) : null;
      setBox((x) => (same(x, b) ? x : b));
      const v = boxOf(document.querySelector('[data-zone=center]'));
      setView((x) => (same(x, v) ? x : v));
    };
    read();
    const t = setInterval(read, 150);
    return () => clearInterval(t);
  }, [on, step]);
  // 別の制作物を開いたら終わる（ホームへ戻って同じページを開き直したときは、続きから）
  useEffect(() => {
    if (projectId && project && project !== projectId) endLesson(false);
  }, [project, projectId]);
  if (!on) return null;
  const place = preview || !view ? undefined : { left: view.x + view.w / 2 };
  if (!now) return <Finished />;
  return (
    <>
      {box && <div className={c.ring} style={{ left: box.x - 5, top: box.y - 5, width: box.w + 10, height: box.h + 10 }} aria-hidden />}
      <section ref={card} className={c.card} style={place} role="region" aria-label="チュートリアル" aria-live="polite">
        <div className={c.head}>
          <span className={c.count}>
            {step + 1} / {STEPS.length}
          </span>
          <b>{now.title}</b>
          <button type="button" className={c.quiet} onClick={() => endLesson()}>
            やめる
          </button>
        </div>
        <ol key={`${now.id}-${preview}`}>
          {(preview && now.id === 'try' ? now.how.slice(1) : now.how).map((t) => (
            <li key={t}>{t}</li>
          ))}
        </ol>
        <div className={c.foot}>
          <span className={c.bar} aria-hidden>
            {STEPS.map((x, i) => (
              <i key={x.id} data-done={i < step || undefined} data-now={i === step || undefined} />
            ))}
          </span>
          <button type="button" className={c.quiet} onClick={skipStep}>
            この手順をとばす
          </button>
        </div>
      </section>
    </>
  );
}

function Finished() {
  return (
    <div className={c.back}>
      <section className={c.done} role="dialog" aria-modal="true" aria-label="チュートリアルが終わりました">
        <h2>お店のページができました</h2>
        <p>文字・位置・見た目・ボタンの動き。ページ作りで使うことは、これでひと通りです。このページは、ホームの「最近の制作物」に残っています。</p>
        <button type="button" className={c.main} onClick={() => endLesson(false)} autoFocus>
          このページの続きを作る
        </button>
        <button type="button" onClick={() => { endLesson(false); void leaveEditor(); }}>
          ほかのテンプレートから作る
        </button>
        <button type="button" onClick={() => { endLesson(false); void exportZip(); }}>
          完成サイトのZIPをダウンロードする
        </button>
      </section>
    </div>
  );
}
