// 「使い方」（UX-05）：ホームのメニューと、編集画面の右上の両方から開く
import { useEffect, useState } from 'react';
import { create } from 'zustand';
import { useStudio } from '../../../store/studio';
import { toast } from '../../common/Toast';
import { findHowTo } from './howto';
import { rememberWelcome, startLesson } from './lessonSteps';
import { leaveEditor } from '../saveUi';
import c from './Help.module.css';
import l from './Lesson.module.css';

export const useHelp = create<{ open: boolean }>()(() => ({ open: false }));

const begin = async () => {
  useHelp.setState({ open: false });
  try {
    // 編集中の制作物があるときは、保存してから離れる
    if (useStudio.getState().screen === 'editor' && !(await leaveEditor())) return;
    await startLesson();
  } catch {
    toast.warn('チュートリアルを始められませんでした。もう一度お試しください');
  }
};

export function HelpBody({ editor }: { editor?: boolean }) {
  const [word, setWord] = useState('');
  const list = findHowTo(word);
  return (
    <div className={c.body}>
      <div className={c.start}>
        <div>
          <b>はじめての方へ</b>
          <span>お店のページを1枚作りながら、使い方を覚えます。3分ほどで終わります。</span>
        </div>
        <button type="button" onClick={() => void begin()}>
          チュートリアルを受ける
        </button>
        {editor && (
          <button type="button" data-sub onClick={() => { useHelp.setState({ open: false }); useStudio.getState().set({ guideOpen: true }); }}>
            画面の見方を見る
          </button>
        )}
      </div>
      <input className={c.find} type="search" value={word} onChange={(e) => setWord(e.target.value)} placeholder="やりたいことを入れる（例：写真）" aria-label="使い方を探す" />
      {!list.length && <p className={c.none}>「{word}」に合う説明はありません。短い言葉で探してみてください（例：色、保存、ページ）。</p>}
      {list.map((g) => (
        <section key={g.cat} className={c.group}>
          <h3>{g.cat}</h3>
          {g.items.map((x) => (
            <details key={x.q} open={!!word.trim() && list.reduce((n, y) => n + y.items.length, 0) <= 3}>
              <summary>{x.q}</summary>
              {x.steps.length > 1 ? (
                <ol>
                  {x.steps.map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                </ol>
              ) : (
                <p>{x.steps[0]}</p>
              )}
              {x.note && <small>{x.note}</small>}
            </details>
          ))}
        </section>
      ))}
    </div>
  );
}

// 編集画面：ページを見ながら読めるように、右側に出す
export function HelpPanel() {
  const open = useHelp((s) => s.open);
  useEffect(() => {
    if (!open) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopImmediatePropagation();
      useHelp.setState({ open: false });
    };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [open]);
  useEffect(() => () => useHelp.setState({ open: false }), []);
  if (!open) return null;
  return (
    <aside className={c.panel} role="dialog" aria-label="使い方">
      <header>
        <b>使い方</b>
        <button type="button" onClick={() => useHelp.setState({ open: false })} autoFocus>
          閉じる
        </button>
      </header>
      <HelpBody editor />
    </aside>
  );
}

// 初めて来た人に、1 回だけ出す
export function Welcome({ close }: { close(): void }) {
  const skip = () => {
    rememberWelcome('skip');
    close();
  };
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && skip();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, []);
  return (
    <div className={l.back}>
      <section className={l.done} role="dialog" aria-modal="true" aria-label="PageEditへようこそ">
        <h2>PageEditへようこそ</h2>
        <p>文字・画像・ボタンを好きな場所に置いて、Webページを作れます。コードは書かなくて大丈夫です。</p>
        <ul>
          <li>
            <b>保存は自動です</b>
            作ったものは、このブラウザの中に残ります。ほかのパソコンや、ほかのブラウザには出ません。
          </li>
        </ul>
        <button type="button" className={l.main} onClick={() => { close(); void begin(); }} autoFocus>
          作りながら覚える（3分）
        </button>
        <button type="button" onClick={skip}>
          スキップして、すぐに使う
        </button>
      </section>
    </div>
  );
}
