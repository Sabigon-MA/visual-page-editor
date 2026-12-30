// 左のパネル（IA-04。UX-03 で「部品を足す・ページ・中身の一覧・ファイル・サイトの色」）。アイコンの列から開き、もう一度押すと閉じる
import { useState } from 'react';
import { insertDecl, setDeclValue } from '../../doc/css';
import { fileList, isCss, isHtml, pageLabel, pageList } from '../../doc/types';
import { sheetOf, useStudio, type LeftPanel } from '../../store/studio';
import { Icon } from '../common/Fields';
import { ICONS } from '../Shell/icons';
import { addFile, addPage, deleteFile, deletePage, duplicatePage, renamePage, titlePage } from './actions';
import { useFrame } from './bridge';
import { LayerTree } from './LayerTree';
import { PageThumb } from './Map/PagesCanvas';
import { AddPanel } from './Add/AddPanel';
import { themeVars } from './StyleTrace';
import { colorName, PANEL_LEAD, RAIL_WORD, TERM } from './words';
import s from './Studio.module.css';

export const RAIL: { id: LeftPanel; label: string; icon: string }[] = [
  { id: 'add', label: RAIL_WORD.add.label, icon: ICONS.plus },
  { id: 'pages', label: RAIL_WORD.pages.label, icon: ICONS.pages },
  { id: 'layers', label: RAIL_WORD.layers.label, icon: ICONS.layers },
  { id: 'files', label: RAIL_WORD.files.label, icon: ICONS.open },
  { id: 'theme', label: RAIL_WORD.theme.label, icon: ICONS.palette },
];

export function LeftPanelView({ panel }: { panel: LeftPanel }) {
  const close = () => useStudio.getState().setLayout({ leftPanel: null });
  const title = RAIL.find((r) => r.id === panel)!.label;
  return (
    <aside className={s.left} aria-label={title} data-zone="left">
      <div className={s.panelHead}>
        {title}
        <button type="button" className={s.iconBtn} onClick={close} aria-label="パネルを閉じる" title="閉じる：左のパネルを閉じて、キャンバスを広くします">
          ×
        </button>
      </div>
      {panel !== 'add' && <p className={s.panelLead}>{PANEL_LEAD[panel]}</p>}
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

function PagesPanel() {
  const project = useStudio((st) => st.project)!;
  const page = useStudio((st) => st.page);
  const pages = pageList(project);
  return (
    <div className={s.panelBody}>
      {pages.map((p, n) => (
        <div key={p} className={`${s.listItem} ${s.pageRow} ${s.pageCard}`} role="button" tabIndex={0} aria-selected={p === page} onClick={() => useStudio.getState().setPage(p)} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && useStudio.getState().setPage(p)}>
          <span className={s.pageNo}>{n + 1}</span>
          <span className={s.pageThumb} aria-hidden>
            <PageThumb file={p} width={188} height={112} />
          </span>
          <span className={s.pageText}>
            {pageLabel(project, p)}
            {n === 0 && <span className={s.hint}>（最初のページ）</span>}
            {p === 'index.html' ? (
              <span className={s.sub}>{p}</span>
            ) : (
              <button type="button" className={`${s.sub} ${s.fileName}`} onClick={(e) => { e.stopPropagation(); renamePage(p); }} title="ファイル名を変える：英数字のファイル名（about.html など）にできます。このページへのリンクも、合わせて直します">
                {p}
              </button>
            )}
          </span>
          <span className={s.rowActions}>
            <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); void titlePage(p); }} title="名前：ページの名前を変えます。ブラウザのタブや検索結果に出ます">
              名前
            </button>
            <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); duplicatePage(p); }} title="複製：このページと同じページを、もう1つ作ります">
              複製
            </button>
            {pages.length > 1 && (
              <button type="button" className={s.miniBtn} onClick={(e) => { e.stopPropagation(); deletePage(p); }} title="削除：このページを消します。消す前に確かめます">
                削除
              </button>
            )}
          </span>
        </div>
      ))}
      <button type="button" className={s.btn} style={{ margin: '10px 4px', width: 'calc(100% - 8px)', justifyContent: 'center' }} onClick={() => void addPage()}>
        ＋ 新しいページ
      </button>
    </div>
  );
}

function LayersPanel() {
  const [q, setQ] = useState('');
  return (
    <>
      <SearchBox value={q} onChange={setQ} placeholder="名前や文字で探す" />
      <div className={s.panelBody}>
        <LayerTree query={q} />
      </div>
    </>
  );
}

// 画像置き場を開いて、その画像の詳しい情報を見せる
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
          <div className={s.groupTitle}>{TERM.tray}の画像</div>
          {Object.keys(project.assets).sort().map((f) => (
            <div key={f} className={s.listItem} role="button" tabIndex={0} title={`${TERM.tray}で、使っている場所などを見る`} onClick={() => showAsset(f)} onKeyDown={(e) => e.key === 'Enter' && showAsset(f)}>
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
      {vars.map((v) => (
        <div key={`${v.file}${v.name}`} className={s.swatchRow}>
          <label className={s.swatch} style={{ background: v.value }} title={`${colorName(v.name)}：押すと、色を選べます`}>
            <input type="color" value={/^#[0-9a-f]{6}$/i.test(v.value) ? v.value : '#000000'} onChange={(e) => setVar(v.file, v.name, e.target.value, `theme:${v.name}`)} />
          </label>
          <div>
            <div>{colorName(v.name)}</div>
            <div className={`${s.hint} ${s.mono}`}>
              {v.name} · {v.value}
            </div>
          </div>
        </div>
      ))}
      {!vars.length && <p className={s.empty}>このページには、まとめて変えられる色がまだありません。下の「＋ 色を追加」で足せます。</p>}
      <button type="button" className={s.btn} style={{ margin: '10px 4px', width: 'calc(100% - 8px)', justifyContent: 'center' }} onClick={addVar}>
        ＋ 色を追加
      </button>
    </div>
  );
}
