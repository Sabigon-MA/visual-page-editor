// Map（構造の把握）。上部は Editor と共通。2 段目のタブで Pages・Components・Files・Page Flow を切り替える。
// 正本は HTML・CSS・JS。Map の配置・グループ・親子・メモ・構想は DocMeta.map に残し、書き出しには入れない
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { emptyMap } from '../../../doc/map';
import { useMapView, type MapTab } from '../../../store/mapView';
import { useStudio } from '../../../store/studio';
import { ICONS } from '../../Shell/icons';
import { Icon } from '../../common/Fields';
import { confirmDialog } from '../../Dialog/confirm';
import { toast } from '../../common/Toast';
import { TopBar } from '../Editor';
import { saveNow } from '../saveUi';
import { DetailPanel, PageListPanel } from './MapPanels';
import { isMemoKey, useMapModel, type MapModel } from './model';
import { addConcept, addMemo, addRealPage, autoArrange, deleteSelection, groupSelection, matches, openInEditor, select } from './ops';
import { PagesCanvas } from './PagesCanvas';
import { useFlowView, type FlowMode } from '../../../store/flowView';
import { useFlowModel, type FlowModel } from './flowModel';
import { FlowCanvas } from './FlowCanvas';
import { FlowList, matchesLink } from './FlowList';
import { FlowPage } from './FlowPage';
import { FlowCode, FlowDetail, FlowPageList } from './FlowPanels';
import { DestPicker } from './DestPicker';
import { FlowTest, endTest, resumeTest, startTest } from './FlowTest';
import { disconnect, openLinkInEditor, revealPage, selectLink, selectPage } from './flowOps';
import { useCompView, type CompMode } from '../../../store/compView';
import { backToList, currentUse, openUseInEditor, selectComp, showUse, stepUse, useCompModel, visibleComps, type CompModel } from './compModel';
import { CompGrid, CompList, CompPage } from './CompViews';
import { CompCode, CompDetail, CompFilters, CompStatus } from './CompPanels';
import { useFileView } from '../../../store/fileView';
import { findRef, goBack, openInEditor as openFileInEditor, openInTray, refFile, selectFile, useFilesModel, visibleFiles, type FilesModel } from './filesModel';
import { FileTree, FilesCenter } from './FilesViews';
import { FileDetail, FilesCode, FilesStatus } from './FilesPanels';
import { StatusRight } from './StatusRight';
import { useHistoryTip } from '../undoToast';
import { CompSummary, FilesSummary, FlowSummary, PagesSummary } from './SelSummary';
import s from '../Studio.module.css';
import m from './Map.module.css';
import fl from './Flow.module.css';

const TABS: { id: MapTab; label: string; icon: string; tip: string; ready: boolean }[] = [
  { id: 'pages', label: 'ページ構成', icon: ICONS.pages, tip: 'ページ構成（Pages）：ページの配置と親子', ready: true },
  { id: 'components', label: '共通パーツ', icon: ICONS.selectAll, tip: '共通パーツ（Components）：部品と共通スタイル、その使用箇所（見るだけ。変更は「ページを作る」で）', ready: true },
  { id: 'files', label: 'ファイル', icon: ICONS.open, tip: 'ファイル（Files）：ファイルと参照関係（どのファイルがどこで使われているか。見るだけ。変更は「ページを作る」で）', ready: true },
  { id: 'flow', label: 'ページのつながり', icon: ICONS.link, tip: 'ページのつながり（Page Flow）：ページ間のリンク（ボタンやリンクの行き先をつなぐ・点検する）', ready: true },
];

const mv = () => useMapView.getState();
const cv = () => useCompView.getState();
const fv = () => useFlowView.getState();
const filev = () => useFileView.getState();
const st = () => useStudio.getState();

function MapToolBar({ model, flow, comp, files }: { model: MapModel; flow: FlowModel; comp: CompModel; files: FilesModel }) {
  const tab = useMapView((x) => x.tab);
  const cmode = useCompView((x) => x.mode);
  const ccode = useCompView((x) => x.code);
  const fcode = useFileView((x) => x.code);
  const csel = useCompView((x) => x.sel);
  const mode = useFlowView((x) => x.mode);
  const code = useFlowView((x) => x.code);
  const testing = useFlowView((x) => !!x.test && !x.test.paused); // 一時停止中（リンクを直している間）は切り替えられる
  const left = useMapView((x) => x.left);
  const right = useMapView((x) => x.right);
  const q = useMapView((x) => x.q);
  const past = useStudio((x) => x.past.length);
  const future = useStudio((x) => x.future.length);
  const [menu, setMenu] = useState(false);
  const undoTip = useHistoryTip('undo');
  const redoTip = useHistoryTip('redo');
  const cards = useMapView((x) => x.sel.filter((k) => model.byKey.has(k)).length);
  const closeMenu = (f: () => unknown) => () => {
    setMenu(false);
    void f();
  };
  return (
    <div className={m.tools}>
      <button type="button" className={s.iconBtn} aria-pressed={left} onClick={() => mv().patch({ left: !left })} title="ページ一覧（左のパネル）を開く・閉じる（[）" aria-label="ページ一覧を開く・閉じる">
        <Icon path={ICONS.layers} size={16} />
      </button>
      <div className={m.tabs} role="tablist" aria-label="「サイト全体」の画面">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className={m.tab} aria-pressed={tab === t.id} aria-selected={tab === t.id} disabled={!t.ready} title={t.tip} onClick={() => mv().patch({ tab: t.id })}>
            <Icon path={t.icon} size={14} />
            {t.label}
            {!t.ready && <small style={{ fontSize: 10, color: 'var(--s-text3)' }}>開発中</small>}
          </button>
        ))}
      </div>
      <span className={m.vsep} />
      <button type="button" className={s.iconBtn} onClick={() => st().undo()} disabled={!past} title={undoTip} aria-label="元に戻す">
        <Icon path={ICONS.undo} />
      </button>
      <button type="button" className={s.iconBtn} onClick={() => st().redo()} disabled={!future} title={redoTip} aria-label="やり直す">
        <Icon path={ICONS.redo} />
      </button>
      <span className={m.vsep} />
      {tab === 'files' ? (
        <button type="button" className={s.btn} aria-pressed={fcode} onClick={() => filev().patch({ code: !fcode })} title="下のコード欄（このファイル・使用箇所の行）を開く・閉じる（C）">
          <Icon path={ICONS.code} size={14} /> コード
        </button>
      ) : tab === 'components' ? (
        <>
          <div className={m.seg} role="group" aria-label="共通パーツの見方">
            {COMP_MODES.map(([k, t, key]) => (
              <button
                key={k}
                type="button"
                aria-pressed={cmode === k}
                disabled={k === 'page' && !csel}
                onClick={() => {
                  if (k !== 'page') return cv().patch({ mode: k });
                  const it = csel ? comp.data.byKey.get(csel) : null;
                  const u = currentUse(it ?? null, cv().use);
                  if (it && u) showUse(it, u);
                }}
                title={`${t}（${key}）${k === 'page' ? '：選んだ部品の使用箇所をページの上で確かめる' : ''}`}
              >
                {t}
              </button>
            ))}
          </div>
          <button type="button" className={s.btn} aria-pressed={ccode} onClick={() => cv().patch({ code: !ccode })} title="下のコード欄（使用箇所の HTML・関連する CSS）を開く・閉じる（C）">
            <Icon path={ICONS.code} size={14} /> コード
          </button>
        </>
      ) : tab === 'flow' ? (
        <>
          <div className={m.seg} role="group" aria-label="ページのつながりの見方">
            {FLOW_MODES.map(([k, t, key]) => (
              <button key={k} type="button" aria-pressed={mode === k} disabled={testing} onClick={() => fv().patch({ mode: k })} title={testing ? '遷移テスト中は切り替えられません（テストを終えると使えます）' : `${t}（${key}）`}>
                {t}
              </button>
            ))}
          </div>
          <button type="button" className={s.btn} aria-pressed={code} onClick={() => fv().patch({ code: !code })} title="下のコード欄（選んだリンクの HTML と href）を開く・閉じる（C）">
            <Icon path={ICONS.code} size={14} /> コード
          </button>
          <button type="button" className={`${s.btn} ${s.primary}`} onClick={() => startTest(flow)} disabled={testing} title={testing ? '遷移テスト中です' : '訪問者としてリンクを押して移動してみる（T）。編集の履歴には入りません'}>
            遷移テスト
          </button>
        </>
      ) : (
        <>
      <div className={m.menuWrap}>
        <button type="button" className={s.btn} onClick={() => setMenu(!menu)} aria-expanded={menu} disabled={model.readOnly} title="ページ・構想ページ・メモ・グループを追加">
          <Icon path={ICONS.plus} size={14} /> 追加 <Icon path={ICONS.chevron} size={11} />
        </button>
        {menu && (
          <div className={m.menu} onMouseLeave={() => setMenu(false)}>
            <button type="button" onClick={closeMenu(() => addRealPage(model))}>
              新しいページ<small>HTML のファイルを作ります（「ページを作る」の「ページを追加」と同じ）</small>
            </button>
            <button type="button" onClick={closeMenu(() => addConcept(model))}>
              構想ページ<small>これから作るページの案。HTML は作りません</small>
            </button>
            <button type="button" onClick={closeMenu(() => addMemo(model))}>
              メモ<small>「サイト全体」の中だけの書き込み</small>
            </button>
            <button type="button" onClick={closeMenu(() => groupSelection(model))} disabled={!cards}>
              選んだカードでグループを作る<small>{cards ? `${cards} 枚をまとめます` : 'カードを選ぶと使えます（Shift + クリックで複数）'}</small>
            </button>
          </div>
        )}
      </div>
      <button type="button" className={s.btn} onClick={() => autoArrange(model)} disabled={model.readOnly} title="カードを並べ直します（グループごと・トップページからのリンクの深さ順）。元に戻せます">
        <Icon path={ICONS.flow} size={14} /> 自動整列
      </button>
        </>
      )}
      <span className={m.grow} />
      <label className={m.search}>
        <Icon path={ICONS.search} size={14} />
        <input
          id="map-search"
          value={q}
          placeholder={tab === 'files' ? 'ファイル名・パスで探す（/）' : tab === 'components' ? '部品名・クラス名で探す（/）' : tab === 'flow' ? 'ページ・リンクの文字・href で探す（/）' : 'ページ名・ファイル名で探す（/）'}
          aria-label={tab === 'files' ? 'ファイルを探す' : tab === 'components' ? '部品を探す' : tab === 'flow' ? 'ページ・リンクを探す' : 'ページを探す'}
          onChange={(e) => mv().patch({ q: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              mv().patch({ q: '' });
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Enter') {
              if (tab === 'files') {
                const hit = visibleFiles(files, filev(), q)[0];
                if (hit) selectFile(hit.path);
                return;
              }
              if (tab === 'components') {
                const hit = visibleComps(comp, cv(), q)[0];
                if (hit) selectComp(hit.key);
                return;
              }
              if (tab === 'flow') {
                const hit = flow.items.find((l) => matchesLink(l, q, flow));
                if (hit) void selectLink(flow, hit.id, { reveal: true });
                return;
              }
              const hit = model.nodes.find((n) => matches(model, n.key, q));
              if (hit) select(hit.key);
            }
          }}
        />
        {q && (
          <button type="button" className={m.clear} onClick={() => mv().patch({ q: '' })} title="検索をやめる" aria-label="検索をやめる">
            ×
          </button>
        )}
      </label>
      <button type="button" className={s.iconBtn} onClick={() => (tab === 'files' ? showFilesHelp() : tab === 'components' ? showCompHelp() : tab === 'flow' ? showFlowHelp() : showHelp())} title="「サイト全体」の操作（?）" aria-label="「サイト全体」の操作">
        ?
      </button>
      <button type="button" className={s.btn} aria-pressed={right} onClick={() => mv().patch({ right: !right })} title="詳細（右のパネル）を開く・閉じる（]）">
        詳細
      </button>
    </div>
  );
}

// 4 画面で同じ意味のキー（説明の終わりに出す）
const COMMON_KEYS = '\n\n【4 画面で共通のキー】\n・/：探す　[ ]：左右のパネル　?：この説明　Esc：選択をやめる（一つ前の表示に戻る）\n・↑↓：順に選ぶ　E：「ページを作る」で開く　Ctrl + Z／Ctrl + Y：元に戻す／やり直す（「ページを作る」と共通）　Ctrl + S：保存\n・画面ごとのキー：C コード欄（ページのつながり・共通パーツ・ファイル）　G／L／P 見方の切り替え（ページのつながり・共通パーツ）　F 全体を表示（ページ構成・ページのつながり）';

const FLOW_MODES: [FlowMode, string, string][] = [
  ['graph', '全体図', 'G'],
  ['list', 'リンク一覧', 'L'],
  ['page', 'ページ詳細', 'P'],
];

const COMP_MODES: [CompMode, string, string][] = [
  ['grid', 'グリッド', 'G'],
  ['list', 'リスト', 'L'],
  ['page', 'ページで見る', 'P'],
];

function showFilesHelp() {
  void confirmDialog({
    title: '「サイト全体」（ファイル）の操作',
    message:
      '「ファイル」は見るための画面です。選ぶ・たどる・コードを見るだけでは、HTML・CSS・JS・画像は何も変わりません。直すときは「ページを作る」・画像置き場で行います。\n\n' +
      '・使用中：ほかのファイルから確かに読まれている（トップページは常に使用中）\n・未使用：どこからも読まれていない（自動では消しません）\n・参照切れ：読んでいるのにファイルが見つからない\n・参照不明：JavaScript などから読まれるかもしれず確かめられない（未使用とは分けています）\n\n' +
      '・クリック：選ぶ　カードを押す：そのファイルを中心にする（参照をたどる）　Backspace：前のファイルに戻る\n・行の札（33 行）：その行をコード欄に示す　← →：前・次の使用箇所（左の一覧のフォルダの行では、← たたむ・→ ひらく）\n' +
      '・Esc：使用箇所の選択をやめる／全体に戻る　↑↓：ファイルを順に選ぶ\n・E：「ページを作る」で開く　T：画像置き場で見る（画像）　C：コード欄　/：探す　[ ]：左右のパネル' + COMMON_KEYS,
    ok: '閉じる',
    cancel: '閉じる',
  });
}

function showCompHelp() {
  void confirmDialog({
    title: '「サイト全体」（共通パーツ）の操作',
    message:
      '「共通パーツ」は見るための画面です。選ぶ・探す・ページで見るだけでは、HTML・CSS は何も変わりません。変更は「ページを作る」・Style Trace で行います。\n\n' +
      '・部品候補：同じタグとクラスの組み合わせが 2 か所以上ある要素（同じ部品とは限りません）\n・共通スタイル：CSS で定義しているクラス\n・参照不明：JavaScript から使われるかもしれず確かめられないもの（未使用とは分けています）\n\n' +
      '・クリック：選ぶ　ダブルクリック／P：使用箇所をページの上で見る\n・← →：前・次の使用箇所（ほかのページへも移ります）　Esc：一覧に戻る／選択をやめる\n' +
      '・G／L：グリッド・リスト　C：コード欄　E：「ページを作る」で開く　S：Style Trace\n・↑↓：部品を順に選ぶ　/：探す　[ ]：左右のパネル' + COMMON_KEYS,
    ok: '閉じる',
    cancel: '閉じる',
  });
}

function showFlowHelp() {
  void confirmDialog({
    title: '「サイト全体」（ページのつながり）の操作',
    message:
      'リンクの行き先は HTML の href が正本です。つなぐ・外すと、その <a> の href だけを書き換えます（class・画像・ほかの属性・コメントはそのまま）。どの操作も 1 回の「元に戻す」で戻ります。\n\n' +
      '・行の丸を行き先のカードへドラッグ：つなぐ（丸をクリックしてからカードを押しても同じ）\n・Enter：行き先を選ぶ（探す・# の場所・変更前後）\n・Delete：つなぎ先を外す（href 属性だけを外す）\n・Esc：つなぐのをやめる／選択をやめる\n' +
      '・G／L／P：全体図・リンク一覧・ページ詳細　C：コード欄　E：「ページを作る」で開く　T：遷移テスト\n・↑↓：リンクを順に選ぶ　/：探す　[ ]：左右のパネル　F：全体を表示\n' +
      '・構想ページへの仮接続は「サイト全体」の中だけ。HTML・書き出しには入りません' + COMMON_KEYS,
    ok: '閉じる',
    cancel: '閉じる',
  });
}

function showHelp() {
  void confirmDialog({
    title: '「サイト全体」（ページ構成）の操作',
    message:
      'カードを動かしても、ファイル・リンク・親子・グループは変わりません（配置だけ）。親子とグループは「サイト全体」の中だけの整理で、実際のリンクは HTML から読み取っています。\n\n' +
      '・空白をドラッグ／ホイール：画面を動かす\n・Ctrl + ホイール、＋／−：拡大・縮小　F：全体を表示\n・クリック：選ぶ　Shift + クリック：選び足す\n・カードをドラッグ：動かす（グループは見出しをドラッグ）\n' +
      '・ダブルクリック／Enter／E：「ページを作る」で開く　↑↓：ページを順に選ぶ\n・Delete：選んだものを削除（ページは確認が出ます）\n・/：探す　[ ]：左右のパネル　Esc：選択をやめる\n・Ctrl + Z／Ctrl + Y：元に戻す／やり直す（「ページを作る」と共通の履歴）' + COMMON_KEYS,
    ok: '閉じる',
    cancel: '閉じる',
  });
}

function FlowStatus({ flow }: { flow: FlowModel }) {
  const sel = useFlowView((x) => x.sel);
  const page = useFlowView((x) => x.page);
  const l = sel ? flow.byId.get(sel) : null;
  return (
    <footer className={s.status}>
      <span className={m.viewName} title="今の画面">
        <b>ページのつながり</b>ページ間のリンク
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
        <span className={s.dot} />
        {l ? (
          <>
            <b style={{ color: 'var(--s-text)' }}>「{l.text}」</b>
            <span className={s.mono}>
              {l.file}:{l.line}
            </span>
            <span>→ {l.href === null ? '（行き先なし）' : l.href || '""'}</span>
          </>
        ) : page ? (
          <b style={{ color: 'var(--s-text)' }}>{flow.base.byKey.get(page)?.name ?? page}</b>
        ) : (
          <span>
            リンク {flow.counts.all}（未接続 {flow.counts.none}・リンク切れ {flow.counts.broken}・要確認 {flow.counts.check}）
          </span>
        )}
      </span>
      <StatusRight>
        {flow.errorFiles.size > 0 && <span className={s.warnText}>⚠ コードにエラーのあるページは書き換えません</span>}
      </StatusRight>
    </footer>
  );
}

function MapStatus({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const one = sel.length === 1 ? sel[0] : null;
  const n = one ? model.byKey.get(one) : null;
  const label = sel.length > 1 ? `${sel.length} 件を選択中` : n ? n.name : one && isMemoKey(one) ? 'メモ' : one ? 'グループ' : '選択なし';
  return (
    <footer className={s.status}>
      <span className={m.viewName} title="今の画面">
        <b>ページ構成</b>ページの構成（配置と親子）
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className={s.dot} />
        <b style={{ color: 'var(--s-text)' }}>{label}</b>
        {n?.file && <span className={s.mono}>{n.file}</span>}
        {n?.kind === 'concept' && <span>構想（HTML はまだありません）</span>}
        {!one && !sel.length && <span>{model.nodes.filter((x) => x.kind === 'page').length} ページ</span>}
      </span>
      <StatusRight>
        {model.readOnly && <span className={s.warnText}>⚠ 「サイト全体」の情報は表示だけ（変更できません）</span>}
        {model.read.kind === 'none' && (
          <span title="「サイト全体」を開いただけでは保存しません。今の並びは自動で決めているため、「ページを作る」やコードでページを足すと並び直ることがあります。カードを 1 枚動かす・グループを作るなど、「サイト全体」を一度変えると、今の並びで保存されます">
            配置は自動（カードを動かすと固定）
          </span>
        )}
      </StatusRight>
    </footer>
  );
}

// 読めない Map 情報の案内（新しい版・壊れている）。勝手に上書きせず、作り直すときははっきり確かめる
function ReadOnlyNotice({ model }: { model: MapModel }) {
  if (!model.readOnly) return null;
  const rebuild = async () => {
    const ok = await confirmDialog({ title: '「サイト全体」の情報を初期状態から作り直しますか', message: '保存してある「サイト全体」の情報（配置・グループ・メモなど）を、新しい初期状態に置き換えます。HTML・CSS は変わりません。元に戻す（Ctrl + Z）で今の情報に戻せます。', ok: '作り直す', danger: true });
    if (ok) st().applyMap(emptyMap(), { label: '「サイト全体」の情報の作り直し', force: true });
  };
  return (
    <div className={m.notice} role="status">
      {model.read.kind === 'future' ? (
        <span>この「サイト全体」の情報は新しい版の PageEdit で作られました。消してしまわないよう、表示だけにしています（配置は仮に並べています）。</span>
      ) : (
        <>
          <span>保存してある「サイト全体」の情報が読めません。勝手に上書きしないよう、表示だけにしています（配置は仮に並べています）。</span>
          <button type="button" className={s.btn} onClick={() => void rebuild()}>
            初期状態から作り直す…
          </button>
        </>
      )}
    </div>
  );
}

function useMapShortcuts(model: MapModel, flow: FlowModel, comp: CompModel, files: FilesModel) {
  const ref = useRef(model);
  ref.current = model;
  const compRef = useRef(comp);
  compRef.current = comp;
  const flowRef = useRef(flow);
  flowRef.current = flow;
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const s = st();
      if (s.screen !== 'editor' || s.workspace !== 'map') return;
      const t = e.target as HTMLElement | null;
      const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable || !!t.closest?.('.monaco-editor'));
      const mod = e.ctrlKey || e.metaKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        void saveNow();
        return;
      }
      // 遷移テスト中の Esc は、テストの画面の外にフォーカスがあってもテストを終える（テストの画面も role="dialog"）
      if (e.key === 'Escape' && !typing && mv().tab === 'flow' && fv().test && !fv().test!.paused && !document.querySelector('[role="dialog"]:not(.editor-widget):not([aria-label="遷移テスト"])')) {
        endTest();
        return;
      }
      // 確認の画面が出ているあいだは受けない（Monaco の検索の小窓も role="dialog" で、使ったあと隠れたまま残るので数えない）
      if (typing || document.querySelector('[role="dialog"]:not(.editor-widget)')) return;
      const model = ref.current;
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        s.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        s.redo();
      } else if (mod) return;
      else if (mv().tab === 'flow') flowKey(e, flowRef.current);
      else if (mv().tab === 'components') compKey(e, compRef.current);
      else if (mv().tab === 'files') filesKey(e, filesRef.current);
      else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        void deleteSelection(model);
      } else if (e.key === 'Escape') mv().select([]);
      else if (e.key === '/') {
        e.preventDefault();
        document.getElementById('map-search')?.focus();
      } else if (e.key === '[') mv().patch({ left: !mv().left });
      else if (e.key === ']') mv().patch({ right: !mv().right });
      else if (k === 'f') mv().fit();
      else if (e.key === 'Enter' || k === 'e') {
        const one = mv().sel.length === 1 ? model.byKey.get(mv().sel[0]) : null;
        if (one?.file) openInEditor(one.file);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        // ページ・構想ページを順に選ぶ（左の一覧の並び）
        const list = model.nodes.map((n) => n.key);
        if (!list.length) return;
        e.preventDefault();
        const i = mv().sel.length === 1 ? list.indexOf(mv().sel[0]) : -1;
        select(list[Math.min(list.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))]);
      } else if (e.key === '?') showHelp();
      else if (e.key === '+' || e.key === '=' || e.key === '-') {
        const v = mv().view;
        if (!v) return;
        const z = Math.min(2, Math.max(0.15, v.z * (e.key === '-' ? 1 / 1.2 : 1.2)));
        mv().patch({ view: { ...v, z } });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

// Page Flow のキー（文字の入力中・確認の画面が出ているときは呼ばれない）
function flowKey(e: KeyboardEvent, flow: FlowModel) {
  const v = fv();
  const l = v.sel ? flow.byId.get(v.sel) ?? null : null;
  const k = e.key.toLowerCase();
  if (v.test && !v.test.paused) {
    if (e.key === 'Escape') endTest();
    return;
  }
  if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    if (l) void disconnect(flow, l);
  } else if (e.key === 'Enter') {
    if (l?.editable) {
      e.preventDefault();
      fv().set({ picker: l.id });
    }
  } else if (e.key === 'Escape') {
    if (v.connecting) fv().set({ connecting: null });
    else void selectLink(flow, null).then((ok) => ok && selectPage(null));
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    // 同じページの中で次・前のリンク（リンクを選んでいなければ、選んだページの最初のリンク）
    const list = l ? flow.byFile.get(l.file) ?? [] : v.page ? flow.byFile.get(v.page) ?? [] : flow.items;
    if (!list.length) return;
    e.preventDefault();
    const i = l ? list.indexOf(l) : -1;
    const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    void selectLink(flow, next.id).then((ok) => ok && revealPage(next.file));
  } else if (e.key === '/') {
    e.preventDefault();
    document.getElementById('map-search')?.focus();
  } else if (e.key === '[') mv().patch({ left: !mv().left });
  else if (e.key === ']') mv().patch({ right: !mv().right });
  else if (k === 'g') fv().patch({ mode: 'graph' });
  else if (k === 'l') fv().patch({ mode: 'list' });
  else if (k === 'p') fv().patch({ mode: 'page', ...(l ? { detail: l.file } : v.page && flow.base.project.files[v.page] !== undefined ? { detail: v.page } : {}) });
  else if (k === 'c') fv().patch({ code: !v.code });
  else if (k === 'e') {
    if (l) openLinkInEditor(l);
  } else if (k === 't') startTest(flow);
  else if (k === 'f') fv().set({ fitSeq: v.fitSeq + 1 });
  else if (e.key === '?') showFlowHelp();
  else if (e.key === '+' || e.key === '=' || e.key === '-') {
    const vw = v.view;
    if (!vw) return;
    const z = Math.min(2, Math.max(0.15, vw.z * (e.key === '-' ? 1 / 1.2 : 1.2)));
    fv().patch({ view: { ...vw, z } });
  }
}

// Components のキー（文字の入力中・確認の画面が出ているときは呼ばれない）。どれも見るだけで、制作物は変えない
function compKey(e: KeyboardEvent, comp: CompModel) {
  const v = cv();
  const item = v.sel ? comp.data.byKey.get(v.sel) ?? null : null;
  const u = currentUse(item, v.use);
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') {
    if (v.mode === 'page') backToList();
    else selectComp(null);
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleComps(comp, v, mv().q);
    if (!list.length) return;
    e.preventDefault();
    const i = item ? list.indexOf(item) : -1;
    const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    if (v.mode === 'page' && next.uses[0]) showUse(next, next.uses[0]);
    else selectComp(next.key);
  } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && item) {
    e.preventDefault();
    stepUse(item, e.key === 'ArrowRight' ? 1 : -1);
  } else if (e.key === 'Enter' || k === 'p') {
    if (item && u) showUse(item, u);
  } else if (k === 'g') cv().patch({ mode: 'grid' });
  else if (k === 'l') cv().patch({ mode: 'list' });
  else if (k === 'c') cv().patch({ code: !v.code });
  else if (k === 'e') {
    if (u) openUseInEditor(u);
  } else if (k === 's') {
    if (u) openUseInEditor(u, true);
  } else if (e.key === '/') {
    e.preventDefault();
    document.getElementById('map-search')?.focus();
  } else if (e.key === '[') mv().patch({ left: !mv().left });
  else if (e.key === ']') mv().patch({ right: !mv().right });
  else if (e.key === '?') showCompHelp();
}

// Files のキー（文字の入力中・確認の画面が出ているときは呼ばれない）。どれも見るだけで、制作物は変えない
function filesKey(e: KeyboardEvent, files: FilesModel) {
  const v = filev();
  const node = v.sel ? files.data.byPath.get(v.sel) ?? null : null;
  const r = findRef(files, v.ref);
  const k = e.key.toLowerCase();
  if (e.key === 'Escape') {
    if (v.ref) filev().patch({ ref: null });
    else selectFile(null);
  } else if (e.key === 'Backspace') {
    e.preventDefault();
    goBack();
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const list = visibleFiles(files, v, mv().q);
    if (!list.length) return;
    e.preventDefault();
    const i = node ? list.indexOf(node) : -1;
    const next = list[Math.min(list.length - 1, Math.max(0, i + (e.key === 'ArrowDown' ? 1 : -1)))];
    selectFile(next.path);
    document.querySelector(`[data-file="${CSS.escape(next.path)}"]`)?.scrollIntoView({ block: 'nearest' });
  } else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && node) {
    // 前・次の使用箇所（確かな参照・参照不明の順）
    const ids = [...node.refsIn.filter((x) => files.files[x.from] !== undefined).map((x) => x.id), ...node.mentions.map((x) => x.id)];
    if (!ids.length) return;
    e.preventDefault();
    const i = v.ref ? ids.indexOf(v.ref) : -1;
    const next = ids[(i + (e.key === 'ArrowRight' ? 1 : -1) + ids.length) % ids.length] ?? ids[0];
    filev().patch({ ref: next, code: true, codeTab: 'ref' });
  } else if (e.key === 'Enter' || k === 'e') {
    if (r) openFileInEditor(refFile(r), r.ref.start);
    else if (node?.exists && !node.asset) openFileInEditor(node.path);
  } else if (k === 't') {
    if (node?.type === 'image') openInTray(node.path);
  } else if (k === 'c') filev().patch({ code: !v.code });
  else if (e.key === '/') {
    e.preventDefault();
    document.getElementById('map-search')?.focus();
  } else if (e.key === '[') mv().patch({ left: !mv().left });
  else if (e.key === ']') mv().patch({ right: !mv().right });
  else if (e.key === '?') showFilesHelp();
}

// 遷移テストを「このリンクを直す」で止めているあいだの帯
function PausedTest() {
  const test = useFlowView((x) => x.test);
  if (!test?.paused) return null;
  return (
    <div className={fl.paused} role="status">
      遷移テストを一時停止中（直したら、同じ場所から続けられます）
      <button type="button" onClick={resumeTest}>
        テストに戻る
      </button>
      <button type="button" onClick={endTest}>
        テストを終える
      </button>
    </div>
  );
}

// Map を離れたときの Editor のページと選択（制作物ごと。覚えるのは画面を開いているあいだだけ）
const editorSeen = new Map<string, { page: string; sel: string }>();

export function MapWorkspace() {
  const project = useStudio((x) => x.project)!;
  const left = useMapView((x) => x.left);
  const right = useMapView((x) => x.right);
  const sel = useMapView((x) => x.sel);
  const tab = useMapView((x) => x.tab);
  const mode = useFlowView((x) => x.mode);
  const model = useMapModel();
  const flow = useFlowModel(model);
  const comp = useCompModel(model);
  const files = useFilesModel(model);
  const cmode = useCompView((x) => x.mode);
  useMapShortcuts(model, flow, comp, files);
  // 制作物を Map で開いた：前回の表示の状態（初めてなら Editor で編集中のページを選んだ状態）。
  // 画面に出す前に読み込む（パネルの開閉とキャンバスの大きさが決まってから、Pages が最初の表示を合わせられるように）
  useLayoutEffect(() => {
    useMapView.getState().load(project.id, st().page);
    useFlowView.getState().load(project.id);
    useCompView.getState().load(project.id);
    useFileView.getState().load(project.id);
  }, [project.id]);
  // Editor から Map に移ったときの選択の引き継ぎ（MC-01）。前に Map を離れたときから Editor の選択・ページが変わったときだけ、
  // それに当たるものを選ぶ。変わっていなければ（タブや画面を行き来しただけなら）各画面の前回の選択のまま。見つからなければ何も選ばない
  useEffect(() => {
    const s0 = st();
    const key = s0.selected.length === 1 ? s0.selected[0] : '';
    const prev = editorSeen.get(project.id);
    const pageMoved = !!prev && prev.page !== s0.page;
    if (key && (!prev || pageMoved || prev.sel !== key)) {
      // Page Flow：選んでいたリンク
      const hit = (flow.byFile.get(s0.page) ?? []).find((l) => l.path === key);
      if (hit && fv().sel !== hit.id) {
        fv().patch({ sel: hit.id, page: hit.file, detail: hit.file });
        revealPage(hit.file);
      }
      // Components：選んでいた要素を使用箇所に持つ部品候補・共通スタイル（今の選択が当てはまれば、そのまま）
      const isUse = (c: CompModel['data']['items'][number]) => c.uses.some((u) => u.file === s0.page && u.path === key);
      const cur = cv().sel ? comp.data.byKey.get(cv().sel!) : null;
      if (!cur || !isUse(cur)) {
        const found = comp.data.items.find((c) => c.kind === 'part' && isUse(c)) ?? comp.data.items.find(isUse);
        if (found) cv().patch({ sel: found.key, use: found.uses.find((u) => u.file === s0.page && u.path === key)!.id, css: 0 });
      }
    }
    // Pages・Files：Editor で別のページに移っていたら、そのページを選ぶ
    if (pageMoved && model.byKey.has(s0.page)) {
      select(s0.page);
      if (files.data.byPath.has(s0.page)) selectFile(s0.page);
    }
    return () => {
      const s1 = st();
      editorSeen.set(project.id, { page: s1.page, sel: s1.selected.length === 1 ? s1.selected[0] : '' });
    };
  }, []);
  // 選んでいたものが消えていたら（削除・改名・元に戻す）、安全な選択に戻す
  useEffect(() => {
    const ok = (k: string) => model.byKey.has(k) || (isMemoKey(k) ? model.map.memos.some((x) => `m:${x.id}` === k) : k.startsWith('g:') && model.map.groups.some((g) => `g:${g.id}` === k));
    const next = sel.filter(ok);
    if (next.length !== sel.length) mv().select(next);
  }, [model, sel]);
  // 読めずに外した項目があれば、一度だけ知らせる（変更するまでは保存し直さない）
  const dropped = model.read.dropped;
  useEffect(() => {
    if (dropped) toast.warn(`読めない「サイト全体」の情報 ${dropped} 件を外して表示しています（「サイト全体」を変更したときに整理して保存します）`);
  }, [project.id, dropped]);
  return (
    <div className={s.studio}>
      <TopBar />
      <MapToolBar model={model} flow={flow} comp={comp} files={files} />
      {tab === 'files' ? (
        <div className={m.body}>
          {left && <FileTree model={files} />}
          <div className={m.canvasCol}>
            {!right && <FilesSummary model={files} />}
            <FilesCenter model={files} />
            <FilesCode model={files} />
          </div>
          {right && <FileDetail model={files} />}
        </div>
      ) : tab === 'components' ? (
        <div className={m.body}>
          {left && <CompFilters model={comp} />}
          <div className={m.canvasCol}>
            {!right && <CompSummary model={comp} />}
            {cmode === 'page' ? <CompPage model={comp} /> : cmode === 'list' ? <CompList model={comp} /> : <CompGrid model={comp} />}
            <CompCode model={comp} />
          </div>
          {right && <CompDetail model={comp} />}
        </div>
      ) : tab === 'flow' ? (
        <div className={m.body} style={{ position: 'relative' }}>
          {left && <FlowPageList model={flow} />}
          <div className={m.canvasCol} style={{ position: 'relative' }}>
            <ReadOnlyNotice model={model} />
            {!right && mode === 'graph' && <FlowSummary model={flow} />}
            {mode === 'list' ? <FlowList model={flow} /> : mode === 'page' ? <FlowPage model={flow} /> : <FlowCanvas model={flow} />}
            <FlowCode model={flow} />
            <PausedTest />
          </div>
          {right && <FlowDetail model={flow} />}
          <FlowTest model={flow} />
        </div>
      ) : (
        <div className={m.body}>
          {left && <PageListPanel model={model} />}
          <div className={m.canvasCol} style={{ position: 'relative' }}>
            <ReadOnlyNotice model={model} />
            {!right && <PagesSummary model={model} />}
            <PagesCanvas model={model} />
          </div>
          {right && <DetailPanel model={model} />}
        </div>
      )}
      {tab === 'files' ? <FilesStatus model={files} /> : tab === 'components' ? <CompStatus model={comp} /> : tab === 'flow' ? <FlowStatus flow={flow} /> : <MapStatus model={model} />}
      {tab === 'flow' && <DestPicker model={flow} />}
    </div>
  );
}
