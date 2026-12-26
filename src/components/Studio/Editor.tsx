// 編集画面（UI デザイン 02〜06）。上部：制作物・保存・書き出し・ワークスペースの切り替え（IA-03）
// 左：アイコンの列とパネル／中央：キャンバスとコード／右：Style Trace・属性／下：ステータスバー
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { lineOf } from '../../doc/css';
import { nodeName } from '../../doc/html';
import { pageLabel, pageList } from '../../doc/types';
import { codeLayoutOf, takeOpenNotice, DEVICE_LABEL, DEVICE_WIDTH, deviceOf, pageDoc, useStudio, type Device } from '../../store/studio';
import { APP_ICON, ICONS } from '../Shell/icons';
import { Icon } from '../common/Fields';
import { promptDialog } from '../Dialog/confirm';
import { toast } from '../common/Toast';
import { copySelected, deleteSelected, duplicateSelected, exportZip, pasteElement, selectParent } from './actions';
import { traceOf, useFrame } from './bridge';
import { cursorLabel } from './cursorLabel';
import { LeftPanelView, RAIL } from './LeftPanels';
import { AssetTray } from './AssetTray';
import { useHistoryTip } from './undoToast';
import { AttrPanel } from './AttrPanel';
import { Preview } from './Preview';
import { brokenAssets } from '../../doc/assetCheck';
import { backupWithNotice, leaveEditor, reopenLatest, saveNow, useUnsavedGuard } from './saveUi';
import { pasteImages, StudioCanvas } from './StudioCanvas';
import { StyleTrace } from './StyleTrace';
import { HistoryTopItems } from './History/TopItems';
import { openHistory } from './History/ops';
import s from './Studio.module.css';

// コードエディタ（Monaco）は大きいので、コードを開いたときに読み込む
const CodePanel = lazy(() => import('./CodePanel').then((m) => ({ default: m.CodePanel })));

// 上部（Editor と Map で共通）
export function TopBar() {
  const project = useStudio((st) => st.project)!;
  const saveState = useStudio((st) => st.saveState);
  const saveError = useStudio((st) => st.saveError);
  const saveRetrying = useStudio((st) => st.saveRetrying);
  const assets = useStudio((st) => st.project!.assets);
  const bad = Object.keys(brokenAssets(assets));
  const workspace = useStudio((st) => st.workspace);
  const [menu, setMenu] = useState(false);
  const st = useStudio.getState;
  const rename = async () => {
    setMenu(false);
    const name = await promptDialog({ title: '制作物の名前', input: { label: '名前', value: project.name } });
    if (name) st().setProjectName(name);
  };
  return (
    <header className={s.top}>
      <button type="button" className={s.logo} onClick={() => void leaveEditor()} title="ホームへ">
        <img src={APP_ICON} alt="" />
        PageEdit
      </button>
      <div style={{ position: 'relative', minWidth: 0 }}>
        <button type="button" className={s.projectName} onClick={() => setMenu(!menu)} aria-expanded={menu} title={project.name}>
          <span className={s.projectText}>{project.name}</span> <Icon path={ICONS.chevron} size={12} />
        </button>
        {menu && (
          <div className={s.menu} onMouseLeave={() => setMenu(false)}>
            <button type="button" onClick={() => void leaveEditor()}>
              ホームへ戻る
            </button>
            <button type="button" onClick={rename}>
              名前を変える
            </button>
            <button type="button" onClick={() => { setMenu(false); void exportZip(); }} title="公開用：HTML・CSS・JS と、使っている画像を zip にします">
              書き出し（サイト一式 zip）
            </button>
            <button type="button" onClick={() => { setMenu(false); void backupWithNotice('backup'); }} title="あとで続きを編集するための zip。ホームの「バックアップから開く」で読み込めます">
              編集用バックアップ（ZIP）…
            </button>
          </div>
        )}
      </div>
      <nav className={s.workspaces} aria-label="ワークスペース">
        <button type="button" aria-pressed={workspace === 'editor'} onClick={() => st().setWorkspace('editor')} title="デザイン編集（Editor）：ページの見た目と内容を編集する">
          デザイン編集
        </button>
        <button type="button" aria-pressed={workspace === 'map'} onClick={() => st().setWorkspace('map')} title="サイト構成（Map）：ページの配置と親子・リンク・共通パーツ・ファイルを見渡す">
          サイト構成
        </button>
        <button type="button" aria-pressed={workspace === 'history'} onClick={openHistory} title="デザイン案・履歴（History）：保存地点を残す・別案と比べる・前の状態に戻す">
          デザイン案・履歴
        </button>
      </nav>
      <span className={s.saveState} data-state={saveState} title={saveError ? `${saveError.message}\n（${saveError.detail}）` : undefined} role="status">
        {saveState === 'saved' ? '自動保存済み' : saveState === 'pending' ? '未保存の変更あり' : saveState === 'saving' ? '保存中…' : (
          // 失敗のときは 2 行で出す（狭い画面でも、何が起きたかと次にすることが省略されずに読める）
          <>
            <b>{saveError?.kind === 'quota' ? '⚠ 容量不足で保存できません' : saveError?.kind === 'conflict' ? '⚠ 保存を止めています' : '⚠ 保存できませんでした'}</b>
            <small>{saveError?.kind === 'quota' ? '素材を減らすか、控えを書き出す' : saveError?.kind === 'conflict' ? 'ほかの画面で保存されたため' : saveRetrying ? '自動で再試行します' : '再試行するか、控えを書き出す'}</small>
          </>
        )}
      </span>
      {bad.length > 0 && (
        <button
          type="button"
          className={s.brokenAssets}
          onClick={() => {
            st().setLayout({ trayOpen: true });
            st().set({ trayAsset: bad[0] });
          }}
          title="データが壊れている素材があります。保存はしていますが、書き出すとこれらの画像は入りません。素材トレイで直せます"
        >
          ⚠ 壊れた素材 {bad.length} 件
        </button>
      )}
      <HistoryTopItems />
      {saveState === 'error' && (
        <>
          {saveError?.kind === 'conflict' ? (
            // ほかの画面で保存・削除されたとき、再試行しても同じ理由で止まるので、最新を開き直す方法を出す
            <button type="button" className={s.btn} onClick={() => void reopenLatest()} title="ほかの画面で保存された最新の内容を開き直す（この画面の保存していない変更は、確かめてから捨てる）">
              最新を開き直す…
            </button>
          ) : (
            <button type="button" className={s.btn} onClick={() => void saveNow()} title="もう一度保存する">
              再試行
            </button>
          )}
          <button type="button" className={s.btn} onClick={() => void backupWithNotice()} title="今の編集内容を zip で書き出して、手元に残す">
            控えを書き出す
          </button>
        </>
      )}
      <button type="button" className={s.btn} onClick={() => void saveNow()} title="保存（Ctrl + S）">
        保存
      </button>
      <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => void exportZip()} title="公開用に、HTML・CSS・画像を zip で書き出します（続きを編集するための zip は、制作物の名前のメニューの「編集用バックアップ」）">
        書き出し
      </button>
    </header>
  );
}

function ToolBar() {
  const project = useStudio((st) => st.project)!;
  const page = useStudio((st) => st.page);
  const past = useStudio((st) => st.past.length);
  const future = useStudio((st) => st.future.length);
  const viewWidth = useStudio((st) => st.viewWidth);
  const codeOpen = useStudio((st) => st.codeOpen);
  const trayOpen = useStudio((st) => st.trayOpen);
  const st = useStudio.getState;
  const device = deviceOf(viewWidth);
  const undoTip = useHistoryTip('undo');
  const redoTip = useHistoryTip('redo');
  const setW = (w: number) => st().setLayout({ viewWidth: Math.min(1920, Math.max(320, Math.round(w) || 320)) });
  return (
    <div className={s.tools}>
      <select className={s.pageSelect} value={page} onChange={(e) => st().setPage(e.target.value)} aria-label="編集するページ">
        {pageList(project).map((p) => (
          <option key={p} value={p}>
            {pageLabel(project, p)}（{p}）
          </option>
        ))}
      </select>
      <button type="button" className={s.iconBtn} onClick={() => st().undo()} disabled={!past} title={undoTip} aria-label="元に戻す">
        <Icon path={ICONS.undo} />
      </button>
      <button type="button" className={s.iconBtn} onClick={() => st().redo()} disabled={!future} title={redoTip} aria-label="やり直す">
        <Icon path={ICONS.redo} />
      </button>
      <div className={s.devices}>
        {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
          <button key={d} type="button" className={s.chip} aria-pressed={device === d} onClick={() => setW(DEVICE_WIDTH[d])} title={`${DEVICE_LABEL[d]}の幅で表示・編集する`}>
            <Icon path={d === 'pc' ? ICONS.desktop : d === 'tablet' ? ICONS.tablet : ICONS.mobile} size={14} />
            {DEVICE_LABEL[d]}
          </button>
        ))}
        <span className={s.unit} style={{ marginLeft: 8 }}>
          表示幅
        </span>
        <input type="range" className={s.range} min={320} max={1920} value={viewWidth} onChange={(e) => setW(Number(e.target.value))} aria-label="表示の幅" />
        <input type="number" className={s.num} min={320} max={1920} value={viewWidth} onChange={(e) => setW(Number(e.target.value))} aria-label="表示の幅（px）" />
        <span className={s.unit}>px</span>
      </div>
      <button type="button" className={s.btn} aria-pressed={trayOpen} onClick={() => st().setLayout({ trayOpen: !trayOpen })} title="素材トレイを開く・閉じる（画像の再利用・使っている場所の確認）">
        <Icon path={ICONS.image} size={14} /> 素材
      </button>
      <button type="button" className={s.btn} aria-pressed={codeOpen} onClick={toggleCode} title="コードを開く・閉じる（Ctrl + E）">
        <Icon path={ICONS.code} size={14} /> コード
      </button>
      <button type="button" className={s.btn} onClick={() => st().set({ preview: true })} title="編集の枠なしで、リンクや動きを確かめる（F5）">
        <Icon path={ICONS.play} size={12} /> Webテスト
      </button>
    </div>
  );
}

// コードを開く・閉じる。「タブ」で隠れているときは、閉じずにコードのタブを見せる
function toggleCode() {
  const st = useStudio.getState();
  const hidden = codeLayoutOf(st).mode === 'tab' && (st.rightTab !== 'code' || !st.rightOpen);
  if (st.codeOpen && !hidden) st.closeCode();
  else st.openCode();
}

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
  const rule = node ? traceOf(node.path, st().styleState)?.trace.rules.find((r) => r.active) : null;
  const errFiles = Object.keys(errors);
  const errCount = errFiles.reduce((a, f) => a + errors[f].length, 0);
  const firstErr = errFiles[0];
  return (
    <footer className={s.status}>
      {node && (
        <>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <span className={s.dot} style={focus?.elements.length ? { background: 'var(--s-focus)' } : undefined} />
            <span className={s.mono}>{nodeName(node)}</span>
          </span>
          <span className={s.mono}>
            <button type="button" className={s.statusLink} onClick={() => { st().openCode(); st().openFile(st().page, node.start); }}>
              {st().page}:{lineOf(project.files[st().page], node.start)}
            </button>
            {rule && (
              <>
                {' ⇄ '}
                <button type="button" className={s.statusLink} onClick={() => { st().openCode(); st().openFile(rule.file, rule.rule.selStart); }}>
                  {rule.file.split('/').pop()}:{lineOf(project.files[rule.file] ?? '', rule.rule.selStart)}
                </button>
              </>
            )}
          </span>
        </>
      )}
      {codeOpen && cursor && project.files[cursor.file] !== undefined && <span className={s.mono}>{cursorLabel(cursor)}</span>}
      {lastChange && (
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
          <button type="button" className={`${s.statusLink} ${s.warnText}`} onClick={() => { st().openCode(); st().openFile(firstErr, errors[firstErr][0].offset); }} title="コードの誤りを直すと、画面に反映します">
            ⚠ 未反映：{firstErr} {lineOf(project.files[firstErr], errors[firstErr][0].offset)}行 {errors[firstErr][0].message}
          </button>
        ) : (
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span className={s.dot} style={{ background: 'var(--s-ok)' }} />
            同期済み
          </span>
        )}
        <span>エラー {errCount}</span>
        <button type="button" className={s.statusLink} aria-pressed={codeFocus} onClick={() => st().setLayout({ codeFocus: !codeFocus })} title="Code Focus：選択部分のコードを強調（コードのカーソル位置に対応する要素を、画面で琥珀色に示します）" aria-label={`Code Focus（選択部分のコードを強調）${codeFocus ? 'オン' : 'オフ'}`}>
          Code Focus {codeFocus ? 'オン' : 'オフ'}
        </button>
      </span>
    </footer>
  );
}

// 右のパネル：Style Trace・属性（コードを「タブ」に置いたときはコードも）。畳むと細い帯になり、キャンバスが広くなる
function RightPanel() {
  const tab = useStudio((st) => st.rightTab);
  const selected = useStudio((st) => st.selected.length);
  const open = useStudio((st) => st.rightOpen);
  const codeOpen = useStudio((st) => st.codeOpen);
  const lay = useStudio(useShallow(codeLayoutOf));
  const st = useStudio.getState;
  const codeTab = codeOpen && lay.mode === 'tab';
  const current = tab === 'code' && !codeTab ? 'style' : tab;
  const tabs: { id: 'style' | 'attrs' | 'code'; label: string; sub?: string; tip?: string }[] = [
    { id: 'style', label: 'Style Trace', sub: 'スタイルの設定元', tip: 'Style Trace：スタイルの設定元（選んだ要素の見た目を、どの CSS が決めているか）' },
    { id: 'attrs', label: selected ? '属性' : 'ページ設定' },
    ...(codeTab ? [{ id: 'code' as const, label: 'コード' }] : []),
  ];
  if (!open) {
    return (
      <aside className={s.rightFolded} aria-label="スタイルと属性（畳んでいます）">
        <button type="button" className={s.foldBtn} onClick={() => st().setLayout({ rightOpen: true })} title="右のパネルを開く" aria-label="右のパネルを開く">
          «
        </button>
        {tabs.map((t) => (
          <button key={t.id} type="button" className={s.foldTab} onClick={() => st().showRight(t.id)} title={`${t.sub ? `${t.label}（${t.sub}）` : t.label}を開く`}>
            {t.label}
          </button>
        ))}
      </aside>
    );
  }
  return (
    <aside className={s.right} style={current === 'code' ? { width: lay.width } : undefined} aria-label="スタイルと属性">
      <div className={s.tabs} role="tablist">
        {tabs.map((t) => (
          <button key={t.id} type="button" role="tab" className={s.tab} aria-selected={current === t.id} onClick={() => st().showRight(t.id)} title={t.tip} aria-label={t.sub ? `${t.label}（${t.sub}）` : undefined}>
            {t.label}
            {t.sub && <small className={s.tabSub}>{t.sub}</small>}
          </button>
        ))}
        <button type="button" className={`${s.iconBtn} ${s.foldInline}`} onClick={() => st().setLayout({ rightOpen: false })} title="右のパネルを畳んで、キャンバスを広くする" aria-label="右のパネルを畳む">
          »
        </button>
      </div>
      {current !== 'code' && <div className={s.rightBody}>{current === 'style' && selected ? <StyleTrace /> : <AttrPanel />}</div>}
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
        duplicateSelected();
      } else if (mod && k === 'c') copySelected();
      else if (e.key === 'Escape') {
        if (st.quickOpen) st.set({ quickOpen: false });
        else st.select([]);
      } else if (e.altKey && e.key === 'ArrowUp') {
        e.preventDefault();
        selectParent();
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
    if (n) toast(n, { label: '素材トレイで見る', run: () => useStudio.getState().setLayout({ trayOpen: true }) });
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
    <div className={s.studio}>
      <TopBar />
      <ToolBar />
      <div className={s.body}>
        <nav className={s.rail} aria-label="パネル">
          {RAIL.map((r) => (
            <button key={r.id} type="button" className={s.railBtn} aria-pressed={leftPanel === r.id} onClick={() => st().setLayout({ leftPanel: leftPanel === r.id ? null : r.id })} title={r.label}>
              <Icon path={r.icon} size={18} />
              {r.label}
            </button>
          ))}
          <div className={s.railSpacer} />
          <button type="button" className={s.railBtn} onClick={() => void leaveEditor()} title="ホームへ（設定もホームにあります）">
            <Icon path={ICONS.home} size={18} />
            ホーム
          </button>
        </nav>
        {leftPanel && <LeftPanelView panel={leftPanel} />}
        <main className={s.center}>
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
