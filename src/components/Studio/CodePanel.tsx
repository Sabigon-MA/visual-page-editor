// コード（UI デザイン 03〜06）。開いているファイルはタブ、そのほかは「ファイル／レイヤー」から名前で探す（ED-02・ED-03）。
// レイヤー・ファイルの一覧は、コードの下か横にピン留めできる（ED-04）。右に固定・浮かせる（フロート）を切り替えられる（ED-05）。
// 入力が止まったら（短い間をおいて）ファイルに書き、キャンバスへ反映する。エラーの間はキャンバスは最後に正しかった表示のまま（UF-17）。
import Editor, { type OnMount } from '@monaco-editor/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { nodeAt, nodeName } from '../../doc/html';
import { fileList, isCss, isHtml, isJs } from '../../doc/types';
import { useShallow } from 'zustand/react/shallow';
import { codeLayout, codeLayoutOf, docOf, MIN_CANVAS, pageDoc, sheetOf, useStudio } from '../../store/studio';
import { monaco } from '../CodeEditor/monacoSetup';
import { Icon } from '../common/Fields';
import { ICONS } from '../Shell/icons';
import { traceOf, useFrame } from './bridge';
import { LayerTree } from './LayerTree';
import { useTheme } from '../../store/theme';
import { QuickOpen } from './QuickOpen';
import c from './Code.module.css';
import s from './Studio.module.css';

const WRITE_DELAY = 200;
const langOf = (f: string) => (isHtml(f) ? 'html' : isCss(f) ? 'css' : isJs(f) ? 'javascript' : f.endsWith('.json') ? 'json' : 'plaintext');
// 暗い画面のコード：vs-dark のままだと HTML の記号（< > =）が #808080 で、後ろの色との差が 4.5:1 に届かないので、そこだけ明るくする
monaco.editor.defineTheme('pageedit-dark', { base: 'vs-dark', inherit: true, rules: [{ token: 'delimiter.html', foreground: 'a0a0a0' }, { token: 'delimiter.xml', foreground: 'a0a0a0' }], colors: {} });
const uriOf = (f: string) => monaco.Uri.parse(`file:///pe/${f}`);

// ファイルごとのモデル（タブを切り替えても、入力の途中・取り消しの記録・カーソル位置が残る）
const models = new Map<string, monaco.editor.ITextModel>();
const viewStates = new Map<string, monaco.editor.ICodeEditorViewState | null>();
function modelFor(file: string, text: string): monaco.editor.ITextModel {
  let m = models.get(file);
  if (!m || m.isDisposed()) {
    m = monaco.editor.getModel(uriOf(file)) ?? monaco.editor.createModel(text, langOf(file), uriOf(file));
    models.set(file, m);
  }
  return m;
}

// 違うところだけを置き換える（カーソル位置がずれにくい）
function patchModel(m: monaco.editor.ITextModel, text: string) {
  const cur = m.getValue();
  if (cur === text) return;
  let a = 0;
  while (a < cur.length && a < text.length && cur[a] === text[a]) a++;
  let b = 0;
  while (b < cur.length - a && b < text.length - a && cur[cur.length - 1 - b] === text[text.length - 1 - b]) b++;
  const start = m.getPositionAt(a);
  const end = m.getPositionAt(cur.length - b);
  m.pushEditOperations([], [{ range: new monaco.Range(start.lineNumber, start.column, end.lineNumber, end.column), text: text.slice(a, text.length - b) }], () => null);
}

const fileIcon = (f: string) => (isHtml(f) ? ICONS.html : isCss(f) ? ICONS.brush : ICONS.code);

export function CodePanel() {
  const project = useStudio((st) => st.project);
  const activeFile = useStudio((st) => st.activeFile);
  const openFiles = useStudio((st) => st.openFiles);
  const errors = useStudio((st) => st.errors);
  const reveal = useStudio((st) => st.reveal);
  const selected = useStudio((st) => st.selected);
  const pin = useStudio((st) => st.pin);
  const dark = useTheme((t) => t.dark);
  const setting = useStudio((st) => st.codeMode);
  const lay = useStudio(useShallow(codeLayoutOf));
  const codeMode = lay.mode; // 画面が狭いときは、設定と違う置き方になる
  const codeWidth = lay.width;
  const floatRect = useStudio((st) => st.floatRect);
  const quickOpen = useStudio((st) => st.quickOpen);
  const cursor = useStudio((st) => st.cursor);
  const frameTick = useFrame((f) => f.tick);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const deco = useRef<monaco.editor.IEditorDecorationsCollection | null>(null);
  const pending = useRef<{ file: string; timer: number } | null>(null);
  const applying = useRef(false);
  const fromCode = useRef(false);
  const [ready, setReady] = useState(false);
  const [overlap, setOverlap] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const editorBoxRef = useRef<HTMLDivElement>(null);
  const st = useStudio.getState;

  // 書きかけをすぐファイルに書く（ほかの操作の前に）
  const flush = useCallback(() => {
    const p = pending.current;
    if (!p) return;
    window.clearTimeout(p.timer);
    pending.current = null;
    const m = models.get(p.file);
    if (m && st().project?.files[p.file] !== undefined) {
      fromCode.current = true;
      st().applyFiles({ [p.file]: m.getValue() }, { origin: 'code', key: `code:${p.file}` });
      fromCode.current = false;
    }
  }, [st]);

  // ファイルの中身が画面などで変わったら、コードに反映する
  useEffect(() => {
    if (!project || fromCode.current) return;
    applying.current = true;
    for (const [f, text] of Object.entries(project.files)) {
      const m = models.get(f);
      if (m && !m.isDisposed() && !(pending.current?.file === f)) patchModel(m, text);
    }
    for (const [f, m] of models) {
      if (project.files[f] === undefined) {
        m.dispose();
        models.delete(f);
      }
    }
    applying.current = false;
  }, [project]);

  // タブを切り替える
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !project || project.files[activeFile] === undefined) return;
    const cur = ed.getModel();
    const next = modelFor(activeFile, project.files[activeFile]);
    if (cur === next) return;
    flush();
    if (cur) viewStates.set([...models].find(([, m]) => m === cur)?.[0] ?? '', ed.saveViewState());
    ed.setModel(next);
    const vs = viewStates.get(activeFile);
    if (vs) ed.restoreViewState(vs);
    ed.focus();
  }, [activeFile, ready]);

  // 指定した位置を見せる（Style Trace の「コードへ」・レイヤーなどから）。
  // 見せ終えた指示は覚えておき、あとでほかのファイルのタブに切り替えたときに、古い指示で前のファイルへ引き戻さない
  const shown = useRef(0);
  useEffect(() => {
    const ed = editorRef.current;
    if (!ed || !reveal || !ready || reveal.seq === shown.current) return;
    if (reveal.file !== st().activeFile) {
      st().openFile(reveal.file);
      return; // タブが切り替わってから、もう一度ここに来る
    }
    const m = ed.getModel();
    if (!m) return;
    shown.current = reveal.seq;
    const pos = m.getPositionAt(reveal.offset);
    ed.setPosition(pos);
    ed.revealLineInCenterIfOutsideViewport(pos.lineNumber);
  }, [reveal, activeFile, ready]);

  // エラーの波線
  useEffect(() => {
    if (!project) return;
    for (const [f, m] of models) {
      if (m.isDisposed()) continue;
      const errs = errors[f] ?? [];
      monaco.editor.setModelMarkers(m, 'pe', errs.map((e) => {
        const p = m.getPositionAt(Math.min(e.offset, m.getValueLength()));
        return { severity: monaco.MarkerSeverity.Error, message: e.message, startLineNumber: p.lineNumber, startColumn: p.column, endLineNumber: p.lineNumber, endColumn: p.column + 1 };
      }));
    }
  }, [errors, project, activeFile]);

  // 選んでいる要素のコード上の場所を琥珀色の帯で示す（CF-04：キャンバス → コード）
  useEffect(() => {
    const ed = editorRef.current;
    const m = ed?.getModel();
    if (!ed || !m || !project) return;
    const ranges: monaco.IRange[] = [];
    const path = selected[0];
    if (path) {
      if (activeFile === st().page) {
        const n = pageDoc(st())?.byPath.get(path);
        if (n && !n.implied) {
          const a = m.getPositionAt(n.start);
          const b = m.getPositionAt(n.end);
          ranges.push(new monaco.Range(a.lineNumber, 1, b.lineNumber, 1));
        }
      } else if (isCss(activeFile)) {
        const t = traceOf(path, st().styleState);
        for (const r of t?.trace.rules ?? []) {
          if (r.file !== activeFile) continue;
          const a = m.getPositionAt(r.rule.selStart);
          const b = m.getPositionAt(r.rule.close);
          ranges.push(new monaco.Range(a.lineNumber, 1, b.lineNumber, 1));
        }
      }
    }
    deco.current?.clear();
    deco.current = ed.createDecorationsCollection(ranges.map((range) => ({ range, options: { isWholeLine: true, linesDecorationsClassName: c.focusGutter, className: c.focusLine } })));
  }, [selected, activeFile, project, frameTick, ready, st]);

  // 選んだ要素が変わったら、その場所までスクロールする（画面での選択のときだけ。カーソルを動かした結果の選択では動かさない）
  const lastSel = useRef<string | undefined>(undefined);
  useEffect(() => {
    const ed = editorRef.current;
    const path = selected[0];
    if (!ed || !path || path === lastSel.current || !project) return;
    lastSel.current = path;
    if (ed.hasTextFocus()) return;
    const s2 = st();
    if (activeFile === s2.page) {
      const n = pageDoc(s2)?.byPath.get(path);
      if (n && !n.implied) ed.revealLineInCenterIfOutsideViewport(ed.getModel()!.getPositionAt(n.start).lineNumber);
    } else if (isCss(activeFile)) {
      const r = traceOf(path, s2.styleState)?.trace.rules.find((x) => x.file === activeFile);
      if (r) ed.revealLineInCenterIfOutsideViewport(ed.getModel()!.getPositionAt(r.rule.selStart).lineNumber);
    }
  }, [selected, activeFile, project, st]);

  // 浮かせたパネルが、選んでいる要素に重なっていないか（ED-05）
  useEffect(() => {
    if (codeMode !== 'float' || !panelRef.current || !selected[0]) {
      setOverlap(false);
      return;
    }
    const d = useFrame.getState().doc;
    const el = d?.querySelector(`[data-pe="${selected[0]}"]`);
    const frame = d?.defaultView?.frameElement as HTMLElement | null;
    if (!el || !frame) return setOverlap(false);
    const fr = frame.getBoundingClientRect();
    const z = fr.width / frame.offsetWidth || 1;
    const r = el.getBoundingClientRect();
    const a = { l: fr.left + r.left * z, t: fr.top + r.top * z, r: fr.left + r.right * z, b: fr.top + r.bottom * z };
    const p = panelRef.current.getBoundingClientRect();
    setOverlap(a.l < p.right && a.r > p.left && a.t < p.bottom && a.b > p.top);
  }, [codeMode, selected, floatRect, frameTick]);

  const onMount: OnMount = (ed) => {
    editorRef.current = ed;
    const p = st().project!;
    const file = p.files[st().activeFile] !== undefined ? st().activeFile : st().page;
    ed.setModel(modelFor(file, p.files[file]));
    const cur = st().cursor;
    if (cur && cur.file === file) {
      const pos = ed.getModel()!.getPositionAt(cur.offset);
      ed.setPosition(pos);
      ed.revealLineInCenter(pos.lineNumber);
    }
    ed.onDidChangeModelContent(() => {
      if (applying.current) return;
      const m = ed.getModel();
      const f = [...models].find(([, x]) => x === m)?.[0];
      if (!f) return;
      if (pending.current && pending.current.file !== f) flush();
      if (pending.current) window.clearTimeout(pending.current.timer);
      pending.current = { file: f, timer: window.setTimeout(flush, WRITE_DELAY) };
    });
    // カーソル・選択範囲が動いたら Code Focus を動かす（CF-01：マウスを乗せただけでは動かさない）
    ed.onDidChangeCursorSelection((e) => {
      const m = ed.getModel();
      const f = [...models].find(([, x]) => x === m)?.[0];
      if (!m || !f) return;
      const pos = e.selection.getPosition();
      const offset = m.getOffsetAt(pos);
      st().setCursor({ file: f, offset, line: pos.lineNumber, column: pos.column });
      // HTML の要素の中にカーソルがあれば、その要素を選ぶ（Style Trace も追う。ST-01）
      if (f === st().page && ed.hasTextFocus() && !st().errors[f]) {
        const n = nodeAt(docOf(m.getValue()), offset);
        if (n && n.tag !== 'html' && n.tag !== 'head' && !n.implied && docOf(m.getValue()) === pageDoc(st())) {
          lastSel.current = n.path;
          st().select([n.path]);
        }
      }
    });
    // 元に戻す・やり直すは、画面の操作と同じ履歴を使う（UF-16）
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyZ, () => {
      flush();
      st().undo();
    });
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyY, () => st().redo());
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyMod.Shift | monaco.KeyCode.KeyZ, () => st().redo());
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyP, () => st().set({ quickOpen: true }));
    ed.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      flush();
      window.dispatchEvent(new CustomEvent('pe-save'));
    });
    setReady(true);
  };

  useEffect(() => () => flush(), [flush]);

  // 大きさが変わったら配置し直す。Monaco の automaticLayout は変化を受けたその場で配置し直すため、
  // ブラウザが「ResizeObserver loop …」の警告を出すことがある。次の描画のときに 1 回だけ配置する
  useEffect(() => {
    const box = editorBoxRef.current;
    if (!box || !ready) return;
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const w = box.clientWidth;
        const h = box.clientHeight;
        if (w > 0 && h > 0) editorRef.current?.layout({ width: w, height: h }); // 隠れているとき（タブの裏）は配置しない
      });
    });
    ro.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [ready]);

  if (!project) return null;

  // パンくず（css › style.css › .title）
  const crumb = (() => {
    const parts = activeFile.split('/');
    let last = '';
    if (cursor && cursor.file === activeFile) {
      const src = project.files[activeFile] ?? '';
      if (isCss(activeFile)) last = sheetOf(src).rules.find((r) => r.selStart <= cursor.offset && cursor.offset <= r.close)?.selector ?? '';
      else if (isHtml(activeFile)) {
        const n = nodeAt(docOf(src), cursor.offset);
        last = n ? nodeName(n) : '';
      }
    }
    return [...parts, last].filter(Boolean);
  })();

  const startResize = (e: React.PointerEvent) => {
    const x0 = e.clientX;
    const w0 = codeWidth;
    // キャンバスの最小の幅は残す（それより広くはできない）
    const max = Math.max(300, codeLayout({ ...st(), codeWidth: 1200 }, st().bodyWidth).width);
    const move = (ev: PointerEvent) => st().setLayout({ codeWidth: Math.min(1200, max, Math.max(300, w0 - (ev.clientX - x0))) });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const startMove = (e: React.PointerEvent) => {
    if (codeMode !== 'float' || (e.target as Element).closest('button, input')) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    const r0 = floatRect;
    const move = (ev: PointerEvent) => st().setLayout({ floatRect: { ...r0, x: r0.x + ev.clientX - x0, y: Math.max(0, r0.y + ev.clientY - y0) } });
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const style: React.CSSProperties = codeMode === 'float'
    ? { position: 'absolute', right: 16 - floatRect.x, top: 16 + floatRect.y, width: floatRect.w, height: floatRect.h, zIndex: 5 }
    : codeMode === 'tab'
      ? { flex: 1, minWidth: 0, borderRadius: 0 }
      : { width: codeWidth };

  return (
    <div ref={panelRef} className={c.panel} data-mode={codeMode} style={style} aria-label="コード">
      {codeMode !== 'float' && <div className={c.resizer} onPointerDown={startResize} title="ドラッグで幅を変える" />}
      <div className={c.tabs} onPointerDown={startMove}>
        {openFiles.map((f) => (
          <div key={f} className={c.tab} aria-selected={f === activeFile}>
            <button type="button" className={c.tabName} onClick={() => st().openFile(f)} title={f}>
              {f.split('/').pop()}
              {errors[f] && <span className={c.errDot} title="エラーがあります" />}
            </button>
            {openFiles.length > 1 && (
              <button type="button" className={c.tabClose} onClick={() => st().closeFile(f)} aria-label={`${f} を閉じる`}>
                ×
              </button>
            )}
          </div>
        ))}
        <button type="button" className={s.iconBtn} style={{ marginLeft: 'auto' }} onClick={() => st().closeCode()} title="コードを閉じる" aria-label="コードを閉じる">
          ×
        </button>
      </div>
      <div className={c.bar}>
        <span className={c.crumb} title={crumb.join(' › ')}>
          {crumb.join(' › ')}
        </span>
        <button type="button" className={s.btn} aria-pressed={quickOpen} onClick={() => st().set({ quickOpen: !quickOpen })} title="ファイルと中身の一覧を名前で探す（Ctrl + P）">
          ファイル／中身の一覧
        </button>
        <button type="button" className={s.iconBtn} aria-pressed={pin === 'bottom'} onClick={() => st().setLayout({ pin: pin === 'bottom' ? 'none' : 'bottom' })} title="中身の一覧をコードの下にピン留め" aria-label="中身の一覧を下にピン留め">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M2 9.5h12" /></svg>
        </button>
        <button type="button" className={s.iconBtn} aria-pressed={pin === 'side'} onClick={() => st().setLayout({ pin: pin === 'side' ? 'none' : 'side' })} title="ファイルと中身の一覧をコードの横にピン留め（広い画面向け）" aria-label="一覧を横にピン留め">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5"><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M10 2.5v11" /></svg>
        </button>
        {lay.auto && (
          <span className={c.autoNote} title={`キャンバスが ${MIN_CANVAS}px より狭くならないよう、${lay.mode === 'tab' && setting !== 'tab' ? '右のパネルのタブに入れて' : '幅を縮めて'}表示しています。画面を広げる・左のパネルを閉じると、元の置き方に戻ります`}>
            {lay.mode === 'tab' && setting !== 'tab' ? '狭いためタブで表示' : '狭いため幅を調整'}
          </span>
        )}
        <div className={c.modes}>
          <button type="button" aria-pressed={setting === 'right'} onClick={() => st().setCodeMode('right')} title="キャンバスの右に固定（幅を変えられます）">
            右固定
          </button>
          <button type="button" aria-pressed={setting === 'tab'} onClick={() => st().setCodeMode('tab')} title="右のパネルで Style Trace と切り替えて表示（キャンバスを広く使えます）">
            タブ
          </button>
          <button type="button" aria-pressed={setting === 'float'} onClick={() => st().setCodeMode('float')} title="浮かせて好きな位置に動かす">
            フロート
          </button>
        </div>
      </div>
      {overlap && (
        <div className={c.notice} role="status">
          選んでいる要素にコードが重なっています
          <button type="button" onClick={() => st().setCodeMode('right')}>
            固定に戻す
          </button>
        </div>
      )}
      <div className={c.main}>
        <div className={c.editorCol}>
          <div className={c.editor} ref={editorBoxRef}>
            <Editor
              theme={dark ? 'pageedit-dark' : 'vs'}
              onMount={onMount}
              loading={<div className={s.loading}>コードエディタを読み込み中…</div>}
              options={{ minimap: { enabled: false }, fontSize: 13, lineHeight: 21, tabSize: 2, scrollBeyondLastLine: false, wordWrap: 'on', automaticLayout: false, renderLineHighlight: 'all', fixedOverflowWidgets: true }}
            />
            {quickOpen && <QuickOpen onClose={() => { st().set({ quickOpen: false }); editorRef.current?.focus(); }} />}
          </div>
          {pin === 'bottom' && (
            <div className={c.pinBottom}>
              <div className={c.pinHead}>
                <b>中身の一覧</b> <span className={c.muted}>下にピン留め中</span>
                <button type="button" className={c.link} onClick={() => st().setLayout({ pin: 'none' })}>
                  ピン留めを外す
                </button>
              </div>
              <div className={c.pinBody}>
                <LayerTree />
              </div>
            </div>
          )}
        </div>
        {pin === 'side' && (
          <div className={c.pinSide}>
            <div className={c.pinHead}>
              <b>ファイル</b>
              <button type="button" className={c.link} onClick={() => st().setLayout({ pin: 'none' })}>
                外す
              </button>
            </div>
            <div className={c.sideFiles}>
              {fileList(project).map((f) => (
                <button key={f} type="button" className={s.listItem} aria-selected={f === activeFile} onClick={() => st().openFile(f)} style={{ paddingLeft: 8 + (f.split('/').length - 1) * 12 }}>
                  <Icon path={fileIcon(f)} size={13} />
                  <span className={s.mono}>{f.split('/').pop()}</span>
                </button>
              ))}
            </div>
            <div className={c.pinHead}>
              <b>中身の一覧</b>
            </div>
            <div className={c.pinBody}>
              <LayerTree />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
