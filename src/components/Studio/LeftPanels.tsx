// 左のパネル（IA-04：ページ・要素・構造・ファイル）。アイコンの列から開き、もう一度押すと閉じる
import { useState } from 'react';
import { insertDecl, setDeclValue } from '../../doc/css';
import { SNIPPET_GROUPS, SNIPPETS } from '../../doc/snippets';
import { fileList, isCss, isHtml, pageLabel, pageList } from '../../doc/types';
import { sheetOf, useStudio, type LeftPanel } from '../../store/studio';
import { Icon } from '../common/Fields';
import { ICONS } from '../Shell/icons';
import { addFile, addPage, deleteFile, deletePage, duplicatePage, renamePage } from './actions';
import { useFrame } from './bridge';
import { LayerTree } from './LayerTree';
import { startSnippetDrag } from './StudioCanvas';
import { themeVars } from './StyleTrace';
import s from './Studio.module.css';

export const RAIL: { id: LeftPanel; label: string; icon: string }[] = [
  { id: 'add', label: '要素追加', icon: ICONS.plus },
  { id: 'pages', label: 'ページ', icon: ICONS.pages },
  { id: 'layers', label: 'レイヤー', icon: ICONS.layers },
  { id: 'files', label: 'ファイル', icon: ICONS.open },
  { id: 'theme', label: 'テーマ', icon: ICONS.palette },
];

export function LeftPanelView({ panel }: { panel: LeftPanel }) {
  const close = () => useStudio.getState().setLayout({ leftPanel: null });
  const title = RAIL.find((r) => r.id === panel)!.label;
  return (
    <aside className={s.left} aria-label={title}>
      <div className={s.panelHead}>
        {title}
        <button type="button" className={s.iconBtn} onClick={close} aria-label="パネルを閉じる" title="閉じる">
          ×
        </button>
      </div>
      {panel === 'add' && <AddPanel />}
      {panel === 'pages' && <PagesPanel />}
      {panel === 'layers' && <LayersPanel />}
      {panel === 'files' && <FilesPanel />}
      {panel === 'theme' && <ThemePanel />}
    </aside>
  );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange(v: string): void; placeholder: string }) {
  return (
    <label className={s.search}>
      <Icon path={ICONS.search} size={14} />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} />
    </label>
  );
}

function AddPanel() {
  const [q, setQ] = useState('');
  const list = SNIPPETS.filter((x) => !q || x.name.includes(q) || x.hint.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="部品を探す" />
      <div className={s.panelBody}>
        <p className={s.addNote}>クリックで選んでいる要素の後ろに、ドラッグで好きな場所に追加します。「画像」は、置く場所を決めたあとにパソコンから画像を選びます。</p>
        {SNIPPET_GROUPS.map((g) => {
          const items = list.filter((x) => x.group === g.id);
          if (!items.length) return null;
          return (
            <div key={g.id}>
              <div className={s.groupTitle}>{g.name}</div>
              <div className={s.addGrid}>
                {items.map((sn) => (
                  <button key={sn.id} type="button" className={s.addItem} onPointerDown={(e) => e.button === 0 && startSnippetDrag(sn, e.nativeEvent)} title={`${sn.name}（${sn.hint}）`}>
                    <span>{sn.name}</span>
                    <small>{sn.hint}</small>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
        <p className={s.addNote} style={{ marginTop: 14 }}>画像ファイルをキャンバスへ直接ドラッグする・コピーして貼り付ける（Ctrl + V）ことでも追加できます。画像の上に落とすと差し替え、Shift を押しながら落とすと背景になります。</p>
      </div>
    </>
  );
}

function PagesPanel() {
  const project = useStudio((st) => st.project)!;
  const page = useStudio((st) => st.page);
  const pages = pageList(project);
  return (
    <div className={s.panelBody}>
      {pages.map((p, n) => (
        <div key={p} className={s.listItem} role="button" tabIndex={0} aria-selected={p === page} onClick={() => useStudio.getState().setPage(p)} onKeyDown={(e) => e.key === 'Enter' && useStudio.getState().setPage(p)} onDoubleClick={() => renamePage(p)}>
          <Icon path={ICONS.pages} size={14} />
          <span>
            {pageLabel(project, p)}
            {n === 0 && <span className={s.hint}>（最初のページ）</span>}
          </span>
          <span className={s.rowActions}>
            <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); duplicatePage(p); }} title="複製">
              複製
            </button>
            {p !== 'index.html' && (
              <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); renamePage(p); }} title="ファイル名を変える">
                名前
              </button>
            )}
            {pages.length > 1 && (
              <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); deletePage(p); }} title="削除">
                削除
              </button>
            )}
          </span>
          <span className={s.sub}>{p}</span>
        </div>
      ))}
      <button type="button" className={s.btn} style={{ margin: '10px 4px', width: 'calc(100% - 8px)', justifyContent: 'center' }} onClick={() => void addPage()}>
        ＋ ページを追加
      </button>
    </div>
  );
}

function LayersPanel() {
  const [q, setQ] = useState('');
  return (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="検索（要素名・クラス名・文字）" />
      <div className={s.panelBody}>
        <LayerTree query={q} />
      </div>
    </>
  );
}

// 素材トレイを開いて、その素材の詳しい情報を見せる
function showAsset(asset: string) {
  const st = useStudio.getState();
  st.set({ trayAsset: asset });
  if (!st.trayOpen) st.setLayout({ trayOpen: true });
}

function FilesPanel() {
  const project = useStudio((st) => st.project)!;
  const activeFile = useStudio((st) => st.activeFile);
  const errors = useStudio((st) => st.errors);
  const files = fileList(project);
  const open = (f: string) => {
    const st = useStudio.getState();
    if (isHtml(f) && f !== st.page) st.setPage(f);
    st.openCode(f);
    st.openFile(f);
  };
  return (
    <div className={s.panelBody}>
      {files.map((f) => {
        const depth = f.split('/').length - 1;
        return (
          <div key={f} className={s.listItem} role="button" tabIndex={0} aria-selected={f === activeFile} style={{ paddingLeft: 8 + depth * 12 }} onClick={() => open(f)} onKeyDown={(e) => e.key === 'Enter' && open(f)}>
            <Icon path={isHtml(f) ? ICONS.html : isCss(f) ? ICONS.brush : ICONS.code} size={13} />
            <span className={s.mono}>{depth ? `${f.split('/').slice(0, -1).join('/')}/` : ''}{f.split('/').pop()}</span>
            {errors[f] && <span className={s.warnText}>エラー</span>}
            <span className={s.rowActions}>
              <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); deleteFile(f); }}>
                削除
              </button>
            </span>
          </div>
        );
      })}
      {Object.keys(project.assets).length > 0 && (
        <>
          <div className={s.groupTitle}>素材</div>
          {Object.keys(project.assets).sort().map((f) => (
            <div key={f} className={s.listItem} role="button" tabIndex={0} title="素材トレイで、使っている場所などを見る" onClick={() => showAsset(f)} onKeyDown={(e) => e.key === 'Enter' && showAsset(f)}>
              <Icon path={ICONS.image} size={13} />
              <span className={s.mono}>{f}</span>
            </div>
          ))}
        </>
      )}
      <button type="button" className={s.btn} style={{ margin: '10px 4px', width: 'calc(100% - 8px)', justifyContent: 'center' }} onClick={addFile}>
        ＋ ファイルを追加
      </button>
    </div>
  );
}

// テーマ：:root に書いた色の変数を変える（var(--ink) を使っている所がまとめて変わる）
function ThemePanel() {
  const project = useStudio((st) => st.project)!;
  useFrame((f) => f.tick);
  const vars = themeVars();
  const st = useStudio.getState;
  const setVar = (file: string, name: string, value: string, key?: string) => {
    const css = st().project!.files[file];
    const sheet = sheetOf(css);
    if (sheet.error) return;
    const root = sheet.rules.find((r) => r.selector === ':root' && !r.media);
    const d = root?.decls.find((x) => x.prop === name);
    if (root && d) st().applyFiles({ [file]: setDeclValue(css, d, value) }, { origin: 'canvas', key });
    else if (root) st().applyFiles({ [file]: insertDecl(css, root, name, value) }, { origin: 'canvas' });
    else st().applyFiles({ [file]: `:root {\n  ${name}: ${value};\n}\n\n${css}` }, { origin: 'canvas' });
  };
  const addVar = () => {
    const file = useFrame.getState().sheets[useFrame.getState().sheets.length - 1] ?? Object.keys(project.files).find(isCss);
    if (!file) return;
    let n = vars.length + 1;
    while (vars.some((v) => v.name === `--color-${n}`)) n++;
    setVar(file, `--color-${n}`, '#4338ca');
  };
  return (
    <div className={s.panelBody}>
      <p className={s.addNote}>テーマの色（:root の変数）です。変えると、その色を使っている所がまとめて変わります。</p>
      {vars.map((v) => (
        <div key={`${v.file}${v.name}`} className={s.swatchRow}>
          <label className={s.swatch} style={{ background: v.value }} title="色を選ぶ">
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(v.value) ? v.value : '#000000'} onChange={(e) => setVar(v.file, v.name, e.target.value, `theme:${v.name}`)} />
          </label>
          <div>
            <div className={s.mono}>{v.name}</div>
            <div className={s.hint}>
              {v.value} · {v.file}
            </div>
          </div>
        </div>
      ))}
      {!vars.length && <p className={s.empty}>このページの CSS には、色の変数がありません。</p>}
      <button type="button" className={s.btn} style={{ margin: '10px 4px', width: 'calc(100% - 8px)', justifyContent: 'center' }} onClick={addVar}>
        ＋ 色を追加
      </button>
    </div>
  );
}
