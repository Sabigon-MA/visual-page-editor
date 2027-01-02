// 右のパネルの、マークダウンで書く欄（UX-06）。書くそばから、ページの見た目が変わる
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useStudio } from '../../../store/studio';
import { dropFresh, useFree } from '../Free/freeOps';
import { openMd, readMd, setWriteMode, useWrite, writeMd, mdBlocked, type WriteMode } from './mdWrite';
import { finishTextEdit, startTextEditAt } from '../StudioCanvas';
import { Seg } from './controls';
import c from './Change.module.css';

const TOOLS: { name: string; tip: string; line?: string; wrap?: [string, string, string] }[] = [
  { name: '見出し', tip: '行の先頭に「## 」を付けます', line: '## ' },
  { name: '太字', tip: '「**」ではさみます', wrap: ['**', '**', '太字'] },
  { name: '・一覧', tip: '行の先頭に「- 」を付けます', line: '- ' },
  { name: '1. 番号', tip: '行の先頭に「1. 」を付けます', line: '1. ' },
  { name: 'リンク', tip: '[文字](アドレス) と書きます', wrap: ['[', '](https://)', 'リンクの文字'] },
  { name: '引用', tip: '行の先頭に「> 」を付けます', line: '> ' },
];
const SIGNS: [string, string][] = [
  ['# 文字', 'いちばん大きい見出し'], ['## 文字', '見出し'], ['### 文字', '小見出し'], ['**文字**', '太字'], ['*文字*', '斜体'], ['~~文字~~', '取り消し線'],
  ['- 文字', '箇条書き'], ['1. 文字', '番号付きの一覧'], ['> 文字', '引用'], ['---', '区切り線'], ['[文字](アドレス)', 'リンク'], ['1行あける', '段落を分ける'],
];

// 書き方の切り替え
export function WriteSwitch({ path }: { path: string }) {
  const open = useWrite((w) => w.path === path);
  const mode = useWrite((w) => w.mode);
  const editing = useStudio((s) => !!s.editingText);
  const why = mdBlocked(path);
  const pick = (v: string) => {
    if (v === 'md' && why) return;
    setWriteMode(v as WriteMode);
    if (v === 'md' && !open) {
      // 置いたばかりの文字は、空のまま確定すると消えるので、消さずに引き継ぐ
      const fresh = editing && useFree.getState().fresh === path;
      if (fresh) useFree.getState().set({ fresh: null });
      if (editing) finishTextEdit();
      if (fresh) useFree.getState().set({ fresh: path });
      openMd(path);
    } else if (v === 'plain' && open) {
      useWrite.setState({ path: null });
      requestAnimationFrame(() => startTextEditAt(path));
    }
  };
  return (
    <div className={c.writeRow}>
      <span>書き方</span>
      <Seg
        label="書き方"
        value={open ? 'md' : editing || why ? 'plain' : mode}
        options={[
          { v: 'plain', label: 'ふつう', tip: 'ふつう：ページの上で、文字を直接入力します' },
          { v: 'md', label: 'マークダウン', tip: why ? `マークダウンは使えません：${why}` : 'マークダウン：# や - などの記号を使って、見出し・箇条書き・太字をまとめて書きます' },
        ]}
        onPick={pick}
      />
      {why && <small className={c.hintSmall}>マークダウンは使えません：{why}</small>}
    </div>
  );
}

export function MdCard({ path }: { path: string }) {
  const [text, setText] = useState(() => readMd(path));
  const [dirty, setDirty] = useState(0);
  const ref = useRef<HTMLTextAreaElement>(null);
  const key = useRef(`md:${path}:${Date.now()}`);
  const now = useRef({ text, dirty: false, composing: false });
  const place = useRef((({ page: p, project }) => `${project?.id}\n${p}`)(useStudio.getState()));
  const mine = useRef<string | null>(null); // 最後に自分が書いたページの HTML
  const page = useStudio((s) => s.project?.files[s.page]);

  const put = (select: boolean) => {
    if (!now.current.dirty) return;
    now.current.dirty = false;
    const s0 = useStudio.getState();
    if (`${s0.project?.id}\n${s0.page}` !== place.current) return; // ほかのページに移ったあとは書かない
    writeMd(path, now.current.text, key.current, select);
    const s = useStudio.getState();
    mine.current = s.project?.files[s.page] ?? null;
  };
  const putRef = useRef(put);
  putRef.current = put;
  const change = (t: string) => {
    now.current.text = t;
    now.current.dirty = true;
    setText(t);
    setDirty((n) => n + 1);
  };

  // 入力が少し止まったら、ページに入れる（日本語の変換中は待つ）
  useEffect(() => {
    if (!dirty) return;
    const t = window.setTimeout(() => !now.current.composing && putRef.current(true), 250);
    return () => window.clearTimeout(t);
  }, [dirty]);
  // 「元に戻す」などで、外からページが変わったら、欄も合わせる
  useEffect(() => {
    if (now.current.dirty || mine.current === null || page === mine.current) return;
    mine.current = page ?? null;
    const t = readMd(path);
    now.current.text = t;
    key.current = `md:${path}:${Date.now()}`;
    setText(t);
  }, [page, path]);
  useEffect(() => {
    const s = useStudio.getState();
    mine.current = s.project?.files[s.page] ?? null;
    const a = ref.current!;
    a.focus({ preventScroll: true });
    a.setSelectionRange(a.value.length, a.value.length);
    return () => putRef.current(false); // 書きかけのまま閉じるときは、ページに入れてから
  }, []);
  // 欄の高さを、書いた量に合わせる
  useLayoutEffect(() => {
    const a = ref.current!;
    a.style.height = 'auto';
    a.style.height = `${Math.max(190, Math.min(window.innerHeight * 0.5, a.scrollHeight + 4))}px`;
  }, [text]);

  const finish = () => {
    putRef.current(true);
    useWrite.setState({ path: null });
    dropFresh(path); // 何も書かなかった、置いたばかりの文字は残さない
  };

  const edit = (from: number, to: number, put2: string, a: number, b = a) => {
    const el = ref.current!;
    el.focus();
    el.setSelectionRange(from, to);
    // 欄の「元に戻す」（Ctrl + Z）で戻せるよう、入力として入れる。使えないブラウザーでは、文字を直接入れ替える
    if (!(put2 ? document.execCommand('insertText', false, put2) : document.execCommand('delete'))) change(el.value.slice(0, from) + put2 + el.value.slice(to));
    requestAnimationFrame(() => el.setSelectionRange(a, b));
  };
  const tool = (t: (typeof TOOLS)[number]) => {
    const el = ref.current!;
    const { selectionStart: a, selectionEnd: b, value } = el;
    if (t.wrap) {
      const [l, r, hint] = t.wrap;
      const word = value.slice(a, b) || hint;
      // リンクは、次に書くアドレスの所を選ぶ
      const at = t.name === 'リンク' ? [a + l.length + word.length + 2, a + l.length + word.length + 2 + 8] : [a + l.length, a + l.length + word.length];
      return edit(a, b, l + word + r, at[0], at[1]);
    }
    const ls = value.lastIndexOf('\n', a - 1) + 1;
    const end = value.indexOf('\n', b);
    const to = end < 0 ? value.length : end;
    const out = value.slice(ls, to).split('\n').map((l, i) => (t.name === '1. 番号' ? `${i + 1}. ` : t.line) + l.replace(/^(#{1,6}|[-*+]|\d+[.)]|>)[ \u3000]+/, '')).join('\n');
    edit(ls, to, out, ls + out.length);
  };
  const keys = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      e.stopPropagation();
      return finish();
    }
    if (e.key !== 'Enter' || e.shiftKey || e.altKey) return;
    // 箇条書きの続き：次の行にも記号を付ける。空の項目で押したら、一覧を終える
    const { selectionStart: a, selectionEnd: b, value } = e.currentTarget;
    const ls = value.lastIndexOf('\n', a - 1) + 1;
    const m = /^(\s*)([-*+]|\d+[.)]|>)([ \u3000]+)(.*)$/.exec(value.slice(ls, a));
    if (!m || a !== b) return;
    e.preventDefault();
    if (!m[4].trim()) return edit(ls, a, '', ls);
    const mark = /\d/.test(m[2]) ? `${parseInt(m[2], 10) + 1}${m[2].slice(-1)}` : m[2];
    const add = `\n${m[1]}${mark}${m[3]}`;
    edit(a, a, add, a + add.length);
  };

  return (
    <div className={c.md}>
      <div className={c.mdTools} role="group" aria-label="記号を入れる">
        {TOOLS.map((t) => (
          <button key={t.name} type="button" title={`${t.name}：${t.tip}`} onMouseDown={(e) => e.preventDefault()} onClick={() => tool(t)}>
            {t.name}
          </button>
        ))}
      </div>
      <textarea
        ref={ref}
        className={c.mdText}
        value={text}
        aria-label="マークダウンの文章"
        placeholder={'## 見出し\n\nここに文章を書きます。**太字**も使えます。\n\n- 箇条書き\n- 箇条書き'}
        spellCheck={false}
        onChange={(e) => change(e.target.value)}
        onKeyDown={keys}
        onCompositionStart={() => (now.current.composing = true)}
        onCompositionEnd={() => {
          now.current.composing = false;
          setDirty((n) => n + 1);
        }}
      />
      {!text.trim() && !useFree.getState().fresh && <small className={c.hintSmall}>空のままでは決まりません。消すときは、下の「削除」を押してください。</small>}
      <button type="button" className={c.primary} onClick={finish} title="書き換えを終える：書いた文章を決めます（Esc）">
        書き換えを終える
      </button>
      <details className={c.mdHelp}>
        <summary>記号の一覧</summary>
        <dl>
          {SIGNS.map(([a, b]) => (
            <div key={a}>
              <dt>{a}</dt>
              <dd>{b}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

// ほかのものを選んだら、書くのを終える（書きかけは、ページに入れてから）
export function useMdClose(path: string) {
  const open = useWrite((w) => w.path);
  useEffect(() => {
    if (!open || open === path) return;
    useWrite.setState({ path: null });
    dropFresh(open);
  }, [open, path]);
}
