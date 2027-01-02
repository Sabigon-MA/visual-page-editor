// 編集画面（UX-03 B案：左で足す → まん中で選ぶ → 右で変える）
// 上：制作物・元に戻す・作業の切り替え・保存の状態・記録・書き出し／左：アイコンの列とパネル（足す）
// 中央：キャンバスとコード（選ぶ）／右：選んだものを変える（畳める）／下：いまの場所（外側のものも選べる）
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { lineOf } from '../../doc/css';
import { nodeName } from '../../doc/html';
import { codeLayoutOf, takeOpenNotice, pageDoc, useStudio } from '../../store/studio';
import { APP_ICON, ICONS } from '../Shell/icons';
import { Icon } from '../common/Fields';
import { promptDialog } from '../Dialog/confirm';
import { toast } from '../common/Toast';
import { copySelected, deleteSelected, duplicateSelected, exportZip, pasteElement, selectParent } from './actions';
import { traceOf, useFrame } from './bridge';
import { cursorLabel } from './cursorLabel';
import { LeftPanelView, RAIL } from './LeftPanels';
import { AssetTray } from './AssetTray';
import { Preview } from './Preview';
import { brokenAssets } from '../../doc/assetCheck';
import { backupWithNotice, leaveEditor, reopenLatest, saveNow, useUnsavedGuard } from './saveUi';
import { pasteImages, StudioCanvas } from './StudioCanvas';
import { HistoryTopItems } from './History/TopItems';
import { openHistory } from './History/ops';
import { clearFreeClip, copyFree, duplicateFree, freeSelection, hasFreeClip, nudge, pasteFree, useFree } from './Free/freeOps';
import { toggleCode } from './editOps';
import { ChangePanel, Crumbs } from './Change/ChangePanel';
import { TbBtn } from './Toolbar/parts';
import { useHistoryTip } from './undoToast';
import { PROJECT_MENU, RAIL_WORD, SAVE_WORD, TERM, TOP } from './words';
import { useHelp } from './Guide/Help';
import s from './Studio.module.css';
import { ThemeSwitch } from './ThemeSwitch';

// コードエディタ（Monaco）は大きいので、コードを開いたときに読み込む
const CodePanel = lazy(() => import('./CodePanel').then((m) => ({ default: m.CodePanel })));

// 上部（Editor・Map・History で共通）
export function TopBar() {
  const project = useStudio((st) => st.project)!;
  const saveState = useStudio((st) => st.saveState);
  const saveError = useStudio((st) => st.saveError);
  const saveRetrying = useStudio((st) => st.saveRetrying);
  const assets = useStudio((st) => st.project!.assets);
  const bad = Object.keys(brokenAssets(assets));
  const workspace = useStudio((st) => st.workspace);
  const helpOpen = useHelp((x) => x.open);
  const [menu, setMenu] = useState(false);
  const st = useStudio.getState;
  const rename = async () => {
    setMenu(false);
    const name = await promptDialog({ title: '制作物の名前', input: { label: '名前', value: project.name } });
    if (name) st().setProjectName(name);
  };
  const save = saveState === 'error' ? null : SAVE_WORD[saveState];
  return (
    <header className={s.top} data-tips data-zone={workspace === 'editor' ? 'top' : undefined}>
      <button type="button" className={s.logo} onClick={() => void leaveEditor()} title={TOP.home.tip}>
        <img src={APP_ICON} alt="" />
        <span className={s.logoText}>PageEdit</span>
      </button>
      <div className={s.projectBox}>
        <button type="button" className={s.projectName} onClick={() => setMenu(!menu)} aria-expanded={menu} title={`制作物の名前：${project.name}。押すと、名前を変える・ZIP の保存などのメニューを開きます`}>
          <span className={s.projectText}>{project.name}</span> <Icon path={ICONS.chevron} size={12} />
        </button>
        {menu && (
          <div className={s.menu} onMouseLeave={() => setMenu(false)}>
            <button type="button" onClick={() => void leaveEditor()}>
              {PROJECT_MENU.home}
            </button>
            <button type="button" onClick={rename}>
              {PROJECT_MENU.rename}
            </button>
            <button type="button" onClick={() => { setMenu(false); void exportZip(); }} title={PROJECT_MENU.siteZip.tip}>
              {PROJECT_MENU.siteZip.label}
            </button>
            <button type="button" onClick={() => { setMenu(false); void backupWithNotice('backup'); }} title={PROJECT_MENU.backupZip.tip}>
              {PROJECT_MENU.backupZip.label}
            </button>
            <div className={s.menuTheme}>
              <small>画面の明るさ</small>
              <ThemeSwitch />
            </div>
          </div>
        )}
      </div>
      {workspace === 'editor' && <UndoRedo />}
      <nav className={s.workspaces} aria-label="作業の切り替え">
        <button type="button" aria-pressed={workspace === 'editor'} onClick={() => st().setWorkspace('editor')} title={TOP.editor.tip}>
          {TOP.editor.label}
        </button>
        <button type="button" aria-pressed={workspace === 'map'} onClick={() => st().setWorkspace('map')} title={TOP.map.tip}>
          {TOP.map.label}
        </button>
        <button type="button" aria-pressed={workspace === 'history'} onClick={openHistory} title={TOP.history.tip}>
          {TOP.history.label}
        </button>
      </nav>
      {save ? (
        // 自動で保存している。押すと、すぐに保存する（Ctrl + S と同じ）
        <button type="button" className={s.saveState} data-state={saveState} title={save.tip} onClick={() => void saveNow()} role="status">
          {save.label}
        </button>
      ) : (
        <span className={s.saveState} data-state={saveState} title={saveError ? `${saveError.message}\n（${saveError.detail}）` : undefined} role="status">
          {/* 失敗のときは 2 行で出す（狭い画面でも、何が起きたかと次にすることが省略されずに読める） */}
          <b>{saveError?.kind === 'quota' ? '⚠ 容量不足で保存できません' : saveError?.kind === 'conflict' ? '⚠ 保存を止めています' : '⚠ 保存できませんでした'}</b>
          <small>{saveError?.kind === 'quota' ? `画像を減らすか、${TERM.backup}を保存` : saveError?.kind === 'conflict' ? 'ほかの画面で保存されたため' : saveRetrying ? '自動でもう一度試します' : `もう一度試すか、${TERM.backup}を保存`}</small>
        </span>
      )}
      {bad.length > 0 && (
        <button
          type="button"
          className={s.brokenAssets}
          onClick={() => {
            st().setLayout({ trayOpen: true });
            st().set({ trayAsset: bad[0] });
          }}
          title={`壊れた画像：データが壊れている画像があります。保存はしていますが、書き出すとこれらの画像は入りません。${TERM.tray}で直せます`}
        >
          ⚠ 壊れた画像 {bad.length} 件
        </button>
      )}
      <HistoryTopItems />
      {saveState === 'error' && (
        <>
          {saveError?.kind === 'conflict' ? (
            // ほかの画面で保存・削除されたとき、もう一度試しても同じ理由で止まるので、最新を開き直す方法を出す
            <button type="button" className={s.btn} onClick={() => void reopenLatest()} title="最新を開き直す：ほかの画面で保存された最新の内容を開き直します（この画面の保存していない変更は、確かめてから捨てます）">
              最新を開き直す…
            </button>
          ) : (
            <button type="button" className={s.btn} onClick={() => void saveNow()} title="もう一度試す：もう一度保存します（Ctrl + S）">
              もう一度試す
            </button>
          )}
          <button type="button" className={s.btn} onClick={() => void backupWithNotice()} title={`${TERM.backup}を保存：今の編集内容を、${TERM.backupZip}としてパソコンに保存します`}>
            {TERM.backup}を保存
          </button>
        </>
      )}
      {workspace === 'editor' && (
        <>
          <button type="button" className={s.btn} aria-pressed={helpOpen} onClick={() => useHelp.setState({ open: !helpOpen })} title={TOP.guide.tip}>
            {TOP.guide.label}
          </button>
          <button type="button" className={s.btn} onClick={() => st().set({ preview: true })} title={TOP.test.tip}>
            <Icon path={ICONS.play} size={12} /> {TOP.test.label}
          </button>
        </>
      )}
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void exportZip()} title={TOP.export.tip}>
        {TOP.export.label}
      </button>
    </header>
  );
}

// 元に戻す・やり直す（上の帯。文字の書き換え中・切り抜き中は、それぞれの操作で戻す）
function UndoRedo() {
  const past = useStudio((x) => x.past.length);
  const future = useStudio((x) => x.future.length);
  const editing = useStudio((x) => !!x.editingText);
  const cropping = useStudio((x) => !!x.cropping);
  const undoTip = useHistoryTip('undo');
  const redoTip = useHistoryTip('redo');
  const st = useStudio.getState;
  const busy = editing ? '文字の書き換え中は、Ctrl + Z で文字を戻せます。書き換えを終えると使えます' : cropping ? '切り抜きを終えると使えます' : null;
  return (
    <span className={s.undo} role="group" aria-label="元に戻す・やり直す">
      <TbBtn icon={ICONS.undo} label={TOP.undo.label} iconOnly id="tb-undo" title={undoTip} off={busy ?? (past ? null : '戻す操作がまだありません。何かを変えると使えます')} onClick={() => st().undo()} />
      <TbBtn icon={ICONS.redo} label={TOP.redo.label} iconOnly id="tb-redo" title={redoTip} off={busy ?? (future ? null : 'やり直す操作がありません。「元に戻す」を押すと使えます')} onClick={() => st().redo()} />
    </span>
  );
}

// 下の帯：いまの場所（外側のものも押して選べる）。コードを開いているときは、コードの行・Code Focus なども出す
function StatusBar() {
  const selected = useStudio((st) => st.selected);
  const cursor = useStudio((st) => st.cursor);
  const errors = useStudio((st) => st.errors);
  const codeFocus = useStudio((st) => st.codeFocus);
  const codeOpen = useStudio((st) => st.codeOpen);
  const lastChange = useStudio((st) => st.lastChange);
  const project = useStudio((st) => st.project)!;
  const focus = useFrame((f) => f.focus);
  useFrame((f) => f.tick);
  const st = useStudio.getState;
  const node = selected[0] ? pageDoc(st())?.byPath.get(selected[0]) : null;
  const rule = node && codeOpen ? traceOf(node.path, st().styleState)?.trace.rules.find((r) => r.active) : null;
  const errFiles = Object.keys(errors);
  const errCount = errFiles.reduce((a, f) => a + errors[f].length, 0);
  const firstErr = errFiles[0];
  return (
    <footer className={s.status}>
      {selected.length === 1 ? (
        <span className={s.where}>
          <span>いまの場所</span>
          <Crumbs self />
        </span>
      ) : (
        <span>{selected.length ? `${selected.length}個を選んでいます` : 'クリックで選ぶ・ドラッグで動かす・ダブルクリックで文字を書き換える'}</span>
      )}
      {codeOpen && node && (
        <span className={s.mono}>
          <span className={s.dot} style={focus?.elements.length ? { background: 'var(--s-focus)' } : undefined} /> {nodeName(node)}{' '}
          <button type="button" className={s.statusLink} onClick={() => { st().openCode(); st().openFile(st().page, node.start); }} title="この行をコードで見る">
            {st().page}:{lineOf(project.files[st().page], node.start)}
          </button>
          {rule && (
            <>
              {' ⇄ '}
              <button type="button" className={s.statusLink} onClick={() => { st().openCode(); st().openFile(rule.file, rule.rule.selStart); }} title="見た目を決めている CSS をコードで見る">
                {rule.file.split('/').pop()}:{lineOf(project.files[rule.file] ?? '', rule.rule.selStart)}
              </button>
            </>
          )}
        </span>
      )}
      {codeOpen && cursor && project.files[cursor.file] !== undefined && <span className={s.mono}>{cursorLabel(cursor)}</span>}
      {codeOpen && lastChange && (
        <span className={s.mono}>
          {lastChange.prop} {lastChange.before || '—'} → {lastChange.after}
        </span>
      )}
      {codeOpen && codeFocus && focus && (focus.none || focus.otherPage || focus.note || focus.otherPages.length > 0) && (
        <span>
          {focus.otherPage ? (
            <>
              {focus.otherPage} のコードです{' '}
              <button type="button" className={s.statusLink} onClick={() => st().setPage(focus.otherPage!)}>
                このページを表示
              </button>
            </>
          ) : (
            focus.none ?? focus.note
          )}
          {focus.otherPages.map((o) => (
            <button key={o.page} type="button" className={s.statusLink} onClick={() => st().setPage(o.page)} title="このページへ移動">
              {o.page} に {o.count}件
            </button>
          ))}
        </span>
      )}
      <span className={s.statusRight}>
        {errCount ? (
          <button type="button" className={`${s.statusLink} ${s.warnText}`} onClick={() => { st().openCode(); st().openFile(firstErr, errors[firstErr][0].offset); }} title="コードの誤り：直すと、ページの表示に反映します。押すと、その行を開きます">
            ⚠ コードに直す所があります（{firstErr} {lineOf(project.files[firstErr], errors[firstErr][0].offset)}行 {errors[firstErr][0].message}）
          </button>
        ) : (
          codeOpen && (
            <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
              <span className={s.dot} style={{ background: 'var(--s-ok)' }} />
              コードとページは同じです
            </span>
          )
        )}
        {codeOpen && (
          <button type="button" className={s.statusLink} aria-pressed={codeFocus} onClick={() => st().setLayout({ codeFocus: !codeFocus })} title="Code Focus：選んだもののコードを強調します（コードのカーソル位置に当たるものを、ページの上で琥珀色に示します）" aria-label={`Code Focus（選んだもののコードを強調）${codeFocus ? 'オン' : 'オフ'}`}>
            Code Focus {codeFocus ? 'オン' : 'オフ'}
          </button>
        )}
      </span>
    </footer>
  );
}

// 右のパネル「変える」。畳むと細い帯になり、キャンバスが広くなる。
// 画面が狭くてコードが右のパネルに入るときは、上の切り替えで「変える」と「コード」を行き来する
function RightPanel() {
  const tab = useStudio((st) => st.rightTab);
  const open = useStudio((st) => st.rightOpen);
  const codeOpen = useStudio((st) => st.codeOpen);
  const lay = useStudio(useShallow(codeLayoutOf));
  const st = useStudio.getState;
  const codeTab = codeOpen && lay.mode === 'tab';
  const current = tab === 'code' && codeTab ? 'code' : 'change';
  if (!open) {
    return (
      <aside className={s.rightFolded} aria-label="変える（畳んでいます）" data-zone="right">
        <button type="button" className={s.unfold} onClick={() => st().setLayout({ rightOpen: true })} title="右のパネルを開く：選んだものを変えるパネルを、もう一度出します">
          <span aria-hidden>«</span>
          <b>変える</b>
        </button>
        {codeTab && (
          <button type="button" className={s.unfold} onClick={() => st().showRight('code')} title="コードを開く：右のパネルにコードを出します">
            <Icon path={ICONS.code} size={14} />
            <b>コード</b>
          </button>
        )}
      </aside>
    );
  }
  return (
    <aside className={s.right} style={current === 'code' ? { width: lay.width } : undefined} aria-label="選んだものを変える" data-zone="right">
      <div className={s.rightHead}>
        {codeTab ? (
          <span className={s.rightSwitch} role="tablist" aria-label="右のパネルに出すもの">
            <button type="button" role="tab" aria-selected={current === 'change'} onClick={() => st().showRight('style')} title="変える：選んだものの文字・色・余白などを変えます">
              変える
            </button>
            <button type="button" role="tab" aria-selected={current === 'code'} onClick={() => st().showRight('code')} title="コード：画面が狭いので、コードはここに出しています（Ctrl + E で閉じる）">
              <Icon path={ICONS.code} size={13} /> コード
            </button>
          </span>
        ) : (
          <b className={s.rightTitle}>変える</b>
        )}
        <button type="button" className={s.fold} onClick={() => st().setLayout({ rightOpen: false })} title="右のパネルを畳む：キャンバスを広くします。右の端の「« 変える」で、もう一度開けます">
          畳む »
        </button>
      </div>
      {current === 'change' && (
        <div className={s.rightBody}>
          <ChangePanel />
        </div>
      )}
      {/* コードは隠しても閉じない（入力の途中・カーソル位置を残す） */}
      {codeTab && (
        <div className={s.rightCode} style={current === 'code' ? undefined : { display: 'none' }}>
          <Suspense fallback={<div className={s.loading}>コードエディタを読み込み中…</div>}>
            <CodePanel />
          </Suspense>
        </div>
      )}
    </aside>
  );
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = useStudio.getState();
      if (st.screen !== 'editor' || st.workspace !== 'editor' || st.preview) return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || !!t.closest?.('.monaco-editor'));
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        void saveNow();
        return;
      }
      if (e.key === 'F5') {
        e.preventDefault();
        st.set({ preview: true });
        return;
      }
      if (mod && k === 'e') {
        e.preventDefault();
        toggleCode();
        return;
      }
      if (mod && k === 'p') {
        e.preventDefault();
        st.openCode();
        st.set({ quickOpen: true });
        return;
      }
      if (typing) return;
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        st.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        st.redo();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        deleteSelected();
      } else if (mod && k === 'd') {
        e.preventDefault();
        if (!duplicateFree()) duplicateSelected();
      } else if (mod && k === 'c') {
        if (!copyFree()) {
          clearFreeClip();
          copySelected();
        }
      } else if (e.key === 'Escape') {
        // 置くツール → 選択の順に取り消す（ドラッグ中は、ドラッグの方で取り消す）
        if (st.quickOpen) st.set({ quickOpen: false });
        else if (useFree.getState().tool !== 'select') useFree.getState().set({ tool: 'select' });
        else st.select([]);
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        selectParent();
      } else if (!mod && !e.altKey && e.key.startsWith('Arrow') && !st.editingText && freeSelection()) {
        // 自由配置の要素：矢印で 1px、Shift で 10px 動かす（続けて押すと 1 回の「元に戻す」にまとまる）
        e.preventDefault();
        const n = e.shiftKey ? 10 : 1;
        nudge(e.key === 'ArrowLeft' ? -n : e.key === 'ArrowRight' ? n : 0, e.key === 'ArrowUp' ? -n : e.key === 'ArrowDown' ? n : 0);
      }
    };
    const onSave = () => void saveNow();
    // 貼り付け：画像なら画像を足す（IM-03）。それ以外はコピーした要素。入力欄やコードの中では普通の貼り付け
    const onPaste = (e: ClipboardEvent) => {
      const st = useStudio.getState();
      if (st.screen !== 'editor' || st.workspace !== 'editor' || st.preview) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable || t.closest?.('.monaco-editor'))) return;
      if (pasteImages(e)) return;
      e.preventDefault();
      if (hasFreeClip() && pasteFree()) return;
      pasteElement();
    };
    const onFramePaste = (e: Event) => onPaste((e as CustomEvent<ClipboardEvent>).detail);
    window.addEventListener('keydown', onKey);
    window.addEventListener('pe-save', onSave);
    window.addEventListener('paste', onPaste);
    window.addEventListener('pe-paste', onFramePaste);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pe-save', onSave);
      window.removeEventListener('paste', onPaste);
      window.removeEventListener('pe-paste', onFramePaste);
    };
  }, []);
}

// 画面の幅を覚える（コードの置き方を決める）。狭くなってコードが右のパネルのタブに入ったら、コードのタブを見せる
function useBodyWidth() {
  useEffect(() => {
    const measure = () => useStudio.getState().set({ bodyWidth: window.innerWidth });
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const mode = useStudio((st) => codeLayoutOf(st).mode);
  const prev = useRef(mode);
  useEffect(() => {
    if (prev.current === mode) return;
    prev.current = mode;
    const st = useStudio.getState();
    if (!st.codeOpen) return;
    if (mode === 'tab') st.showRight('code');
    else if (st.rightTab === 'code') st.set({ rightTab: 'style' });
  }, [mode]);
}

// 開いたときのお知らせ（見つからない画像など）
function useOpenNotice() {
  useEffect(() => {
    const n = takeOpenNotice();
    if (n) toast.warn(n, { label: `${TERM.tray}で見る`, run: () => useStudio.getState().setLayout({ trayOpen: true }) });
  }, []);
}

export function Editor() {
  const leftPanel = useStudio((st) => st.leftPanel);
  const trayOpen = useStudio((st) => st.trayOpen);
  const codeOpen = useStudio((st) => st.codeOpen);
  const codeMode = useStudio((st) => codeLayoutOf(st).mode);
  const preview = useStudio((st) => st.preview);
  const st = useStudio.getState;
  useShortcuts();
  useBodyWidth();
  useUnsavedGuard();
  useOpenNotice();
  return (
    <div className={s.studio} data-tips>
      <TopBar />
      <div className={s.body}>
        <nav className={s.rail} aria-label="足す・開く" data-zone={leftPanel ? undefined : 'left'}>
          {RAIL.map((r) => (
            <button key={r.id} type="button" className={s.railBtn} aria-pressed={leftPanel === r.id} onClick={() => st().setLayout({ leftPanel: leftPanel === r.id ? null : r.id })} title={RAIL_WORD[r.id].tip}>
              <Icon path={r.icon} size={18} />
              {RAIL_WORD[r.id].label}
            </button>
          ))}
          <hr className={s.railLine} />
          {/* 画像置き場とコードは、左のパネルではなく、キャンバスの下・横に開く（左のパネルの選択と見分けられる印にする） */}
          <button type="button" className={`${s.railBtn} ${s.railOpen}`} aria-pressed={trayOpen} onClick={() => st().setLayout({ trayOpen: !trayOpen })} title={RAIL_WORD.tray.tip}>
            <Icon path={ICONS.image} size={18} />
            {RAIL_WORD.tray.label}
          </button>
          <button type="button" className={`${s.railBtn} ${s.railOpen}`} aria-pressed={codeOpen} onClick={() => toggleCode(true)} title={RAIL_WORD.code.tip}>
            <Icon path={ICONS.code} size={18} />
            {RAIL_WORD.code.label}
          </button>
          <div className={s.railSpacer} />
          <button type="button" className={s.railBtn} onClick={() => void leaveEditor()} title={TOP.home.tip}>
            <Icon path={ICONS.home} size={18} />
            {TOP.home.label}
          </button>
        </nav>
        {leftPanel && <LeftPanelView panel={leftPanel} />}
        <main className={s.center} data-zone="center">
          <div className={s.canvasCol} data-canvas-col>
            <StudioCanvas />
            {trayOpen && <AssetTray />}
          </div>
          {codeOpen && codeMode !== 'tab' && (
            <Suspense fallback={<div className={s.loading} style={codeMode === 'right' ? { width: 400, flex: 'none' } : { display: 'none' }}>コードエディタを読み込み中…</div>}>
              <CodePanel />
            </Suspense>
          )}
        </main>
        <RightPanel />
      </div>
      <StatusBar />
      {preview && <Preview />}
    </div>
  );
}
