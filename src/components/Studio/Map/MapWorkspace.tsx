// Map（構造の把握）。上部は Editor と共通。2 段目のタブで Pages・Components・Files・Page Flow を切り替える（段階 5-1 は Pages だけ）。
// 正本は HTML・CSS・JS。Map の配置・グループ・親子・メモ・構想は DocMeta.map に残し、書き出しには入れない
import { useEffect, useRef, useState } from 'react';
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
import s from '../Studio.module.css';
import m from './Map.module.css';

const TABS: { id: MapTab; label: string; icon: string; tip: string; ready: boolean }[] = [
  { id: 'pages', label: 'Pages', icon: ICONS.pages, tip: 'Pages：ページの構成（配置と親子）', ready: true },
  { id: 'components', label: 'Components', icon: ICONS.selectAll, tip: 'Components：部品と使用箇所（開発中。このあとの段階で使えるようになります）', ready: false },
  { id: 'files', label: 'Files', icon: ICONS.open, tip: 'Files：ファイルと参照関係（開発中。このあとの段階で使えるようになります）', ready: false },
  { id: 'flow', label: 'Page Flow', icon: ICONS.link, tip: 'Page Flow：ページ間のリンク（開発中。次の段階で使えるようになります）', ready: false },
];

const mv = () => useMapView.getState();
const st = () => useStudio.getState();

function MapToolBar({ model }: { model: MapModel }) {
  const tab = useMapView((x) => x.tab);
  const left = useMapView((x) => x.left);
  const right = useMapView((x) => x.right);
  const q = useMapView((x) => x.q);
  const past = useStudio((x) => x.past.length);
  const future = useStudio((x) => x.future.length);
  const [menu, setMenu] = useState(false);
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
      <div className={m.tabs} role="tablist" aria-label="Map の画面">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" className={m.tab} aria-pressed={tab === t.id} aria-selected={tab === t.id} disabled={!t.ready} title={t.tip} onClick={() => mv().patch({ tab: t.id })}>
            <Icon path={t.icon} size={14} />
            {t.label}
            {!t.ready && <small style={{ fontSize: 10, color: 'var(--s-text3)' }}>開発中</small>}
          </button>
        ))}
      </div>
      <span className={m.vsep} />
      <button type="button" className={s.iconBtn} onClick={() => st().undo()} disabled={!past} title="元に戻す（Ctrl + Z）。Editor と共通の履歴です" aria-label="元に戻す">
        <Icon path={ICONS.undo} />
      </button>
      <button type="button" className={s.iconBtn} onClick={() => st().redo()} disabled={!future} title="やり直す（Ctrl + Y）" aria-label="やり直す">
        <Icon path={ICONS.redo} />
      </button>
      <span className={m.vsep} />
      <div className={m.menuWrap}>
        <button type="button" className={s.btn} onClick={() => setMenu(!menu)} aria-expanded={menu} disabled={model.readOnly} title="ページ・構想ページ・メモ・グループを追加">
          <Icon path={ICONS.plus} size={14} /> 追加 <Icon path={ICONS.chevron} size={11} />
        </button>
        {menu && (
          <div className={m.menu} onMouseLeave={() => setMenu(false)}>
            <button type="button" onClick={closeMenu(addRealPage)}>
              新しいページ<small>HTML のファイルを作ります（Editor の「ページを追加」と同じ）</small>
            </button>
            <button type="button" onClick={closeMenu(() => addConcept(model))}>
              構想ページ<small>これから作るページの案。HTML は作りません</small>
            </button>
            <button type="button" onClick={closeMenu(() => addMemo(model))}>
              メモ<small>Map の中だけの書き込み</small>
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
      <span className={m.grow} />
      <label className={m.search}>
        <Icon path={ICONS.search} size={14} />
        <input
          id="map-search"
          value={q}
          placeholder="ページ名・ファイル名で探す（/）"
          aria-label="ページを探す"
          onChange={(e) => mv().patch({ q: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              mv().patch({ q: '' });
              (e.target as HTMLInputElement).blur();
            } else if (e.key === 'Enter') {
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
      <button type="button" className={s.iconBtn} onClick={showHelp} title="Map の操作（?）" aria-label="Map の操作">
        ?
      </button>
      <button type="button" className={s.btn} aria-pressed={right} onClick={() => mv().patch({ right: !right })} title="詳細（右のパネル）を開く・閉じる（]）">
        詳細
      </button>
    </div>
  );
}

function showHelp() {
  void confirmDialog({
    title: 'Map（Pages）の操作',
    message:
      'カードを動かしても、ファイル・リンク・親子・グループは変わりません（配置だけ）。親子とグループは Map の中だけの整理で、実際のリンクは HTML から読み取っています。\n\n' +
      '・空白をドラッグ／ホイール：画面を動かす\n・Ctrl + ホイール、＋／−：拡大・縮小　F：全体を表示\n・クリック：選ぶ　Shift + クリック：選び足す\n・カードをドラッグ：動かす（グループは見出しをドラッグ）\n' +
      '・ダブルクリック／Enter：Editor で開く\n・Delete：選んだものを削除（ページは確認が出ます）\n・/：探す　[ ]：左右のパネル　Esc：選択をやめる\n・Ctrl + Z／Ctrl + Y：元に戻す／やり直す（Editor と共通の履歴）',
    ok: '閉じる',
    cancel: '閉じる',
  });
}

function MapStatus({ model }: { model: MapModel }) {
  const sel = useMapView((x) => x.sel);
  const errors = useStudio((x) => x.errors);
  const errCount = Object.values(errors).reduce((a, e) => a + e.length, 0);
  const one = sel.length === 1 ? sel[0] : null;
  const n = one ? model.byKey.get(one) : null;
  const label = sel.length > 1 ? `${sel.length} 件を選択中` : n ? n.name : one && isMemoKey(one) ? 'メモ' : one ? 'グループ' : '選択なし';
  return (
    <footer className={s.status}>
      <span className={m.viewName} title="今の画面">
        <b>Pages</b>ページの構成（配置と親子）
      </span>
      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <span className={s.dot} />
        <b style={{ color: 'var(--s-text)' }}>{label}</b>
        {n?.file && <span className={s.mono}>{n.file}</span>}
        {n?.kind === 'concept' && <span>構想（HTML はまだありません）</span>}
        {!one && !sel.length && <span>{model.nodes.filter((x) => x.kind === 'page').length} ページ</span>}
      </span>
      <span className={s.statusRight}>
        {model.readOnly ? (
          <span className={s.warnText}>⚠ Map 情報は表示だけ（変更できません）</span>
        ) : (
          <span style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            <span className={s.dot} style={{ background: 'var(--s-ok)' }} />
            同期済み
          </span>
        )}
        <span>エラー {errCount}</span>
      </span>
    </footer>
  );
}

// 読めない Map 情報の案内（新しい版・壊れている）。勝手に上書きせず、作り直すときははっきり確かめる
function ReadOnlyNotice({ model }: { model: MapModel }) {
  if (!model.readOnly) return null;
  const rebuild = async () => {
    const ok = await confirmDialog({ title: 'Map 情報を初期状態から作り直しますか', message: '保存してある Map 情報（配置・グループ・メモなど）を、新しい初期状態に置き換えます。HTML・CSS は変わりません。元に戻す（Ctrl + Z）で今の情報に戻せます。', ok: '作り直す', danger: true });
    if (ok) st().applyMap(emptyMap(), { label: 'Map 情報の作り直し', force: true });
  };
  return (
    <div className={m.notice} role="status">
      {model.read.kind === 'future' ? (
        <span>この Map 情報は新しい版の PageEdit で作られました。消してしまわないよう、表示だけにしています（配置は仮に並べています）。</span>
      ) : (
        <>
          <span>保存してある Map 情報が読めません。勝手に上書きしないよう、表示だけにしています（配置は仮に並べています）。</span>
          <button type="button" className={s.btn} onClick={() => void rebuild()}>
            初期状態から作り直す…
          </button>
        </>
      )}
    </div>
  );
}

function useMapShortcuts(model: MapModel) {
  const ref = useRef(model);
  ref.current = model;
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
      if (typing || document.querySelector('[role="dialog"]')) return;
      const model = ref.current;
      if (mod && k === 'z' && !e.shiftKey) {
        e.preventDefault();
        s.undo();
      } else if (mod && (k === 'y' || (k === 'z' && e.shiftKey))) {
        e.preventDefault();
        s.redo();
      } else if (mod) return;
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
      else if (e.key === 'Enter') {
        const one = mv().sel.length === 1 ? model.byKey.get(mv().sel[0]) : null;
        if (one?.file) openInEditor(one.file);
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

export function MapWorkspace() {
  const project = useStudio((x) => x.project)!;
  const left = useMapView((x) => x.left);
  const right = useMapView((x) => x.right);
  const sel = useMapView((x) => x.sel);
  const model = useMapModel();
  useMapShortcuts(model);
  // 制作物を Map で開いた：前回の表示の状態（初めてなら Editor で編集中のページを選んだ状態）
  useEffect(() => {
    useMapView.getState().load(project.id, st().page);
  }, [project.id]);
  // 選んでいたものが消えていたら（削除・改名・元に戻す）、安全な選択に戻す
  useEffect(() => {
    const ok = (k: string) => model.byKey.has(k) || (isMemoKey(k) ? model.map.memos.some((x) => `m:${x.id}` === k) : k.startsWith('g:') && model.map.groups.some((g) => `g:${g.id}` === k));
    const next = sel.filter(ok);
    if (next.length !== sel.length) mv().select(next);
  }, [model, sel]);
  // 読めずに外した項目があれば、一度だけ知らせる（変更するまでは保存し直さない）
  const dropped = model.read.dropped;
  useEffect(() => {
    if (dropped) toast(`読めない Map 情報 ${dropped} 件を外して表示しています（Map を変更したときに整理して保存します）`);
  }, [project.id, dropped]);
  return (
    <div className={s.studio}>
      <TopBar />
      <MapToolBar model={model} />
      <div className={m.body}>
        {left && <PageListPanel model={model} />}
        <div className={m.canvasCol}>
          <ReadOnlyNotice model={model} />
          <PagesCanvas model={model} />
        </div>
        {right && <DetailPanel model={model} />}
      </div>
      <MapStatus model={model} />
    </div>
  );
}
