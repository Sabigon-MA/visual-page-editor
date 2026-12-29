// 上部固定ツールバー（UX-02.3-02。UI デザイン：FreeLayout-Impl/UX-02.3/02-上部固定ツールバーUIデザイン）
// 元に戻す・やり直す｜置くもの｜[名前の札][揃える 等間隔 重なり 詳細][種類ごとの操作 → その他]｜複製 コピー 貼り付け 削除｜素材 コード Webテスト
// - 高さは 48px で、選ぶものによって変えない。種類ごとの操作以外は、いつも同じ位置
// - 使えない操作は隠さずに灰色にして、マウスを載せると理由が出る
// - ボタンを押してもフォーカスを取らない（文字の編集中に押しても、選んだ範囲と編集の状態を保つ）
import { useEffect, useMemo, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { nodeName, TAG_LABEL } from '../../../doc/html';
import { SNIPPETS } from '../../../doc/snippets';
import { codeLayoutOf, pageDoc, useStudio } from '../../../store/studio';
import { ICONS } from '../../Shell/icons';
import { toast } from '../../common/Toast';
import { copySelected, deleteSelected, duplicateSelected, hasClip, pasteElement } from '../actions';
import { useFrame } from '../bridge';
import { align, areaElOf, clearFreeClip, copyFree, distribute, duplicateFree, frameDoc, hasFreeClip, isAreaEl, isFreeEl, pasteFree, setAreaHeight, useFree, zorder, type FreeTool } from '../Free/freeOps';
import { insertSnippetAuto } from '../Free/freeSnippets';
import { BG_TAGS, backgroundOf, imageAssets, removeBackground, replaceImage, setBackground, type ImageSource } from '../imageOps';
import { startCrop, useCropItems } from '../ImageTools';
import { finishTextEdit, isComposing, startTextEditAt, textEditable } from '../StudioCanvas';
import { themeVars } from '../StyleTrace';
import { setStyleValue, styleChangesHtml } from '../styleOps';
import { useHistoryTip } from '../undoToast';
import { MenuItem, TB_ICON, TbBtn, TbMenu, CtxRow, useTbMenu, type CtxItem } from './parts';
import { arrangeState, barKind, editState, FONT_SIZES, hexOf, parseFontSize, type BarKind } from './toolbarModel';
import t from './Toolbar.module.css';

const st = () => useStudio.getState();
const REASON_BUSY = '文字の編集・切り抜きを終えると使えます';
const iconOf = (k: keyof typeof ICONS) => ICONS[k];

const ALIGN_ITEMS: { id: Parameters<typeof align>[0]; label: string }[] = [
  { id: 'left', label: '左' },
  { id: 'hcenter', label: '左右の中央' },
  { id: 'right', label: '右' },
  { id: 'top', label: '上' },
  { id: 'vcenter', label: '上下の中央' },
  { id: 'bottom', label: '下' },
];
const Z_ITEMS: { id: Parameters<typeof zorder>[0]; label: string }[] = [
  { id: 'front', label: '最前面へ' },
  { id: 'forward', label: '前面へ' },
  { id: 'backward', label: '背面へ' },
  { id: 'back', label: '最背面へ' },
];
const PLACE: { tool: FreeTool; label: string; icon: string; tip: string }[] = [
  { tool: 'text', label: '文章', icon: TB_ICON.text, tip: '文章：自由配置のエリアをクリックした場所に文章を置きます（ドラッグで幅を決めたテキストボックス）' },
  { tool: 'heading', label: '見出し', icon: TB_ICON.heading, tip: '見出し：自由配置のエリアをクリックした場所に見出しを置きます' },
  { tool: 'image', label: '画像', icon: TB_ICON.image, tip: '画像：自由配置のエリアをクリックした場所に画像を置きます（素材トレイからドラッグしても置けます）' },
  { tool: 'button', label: 'ボタン', icon: TB_ICON.button, tip: 'ボタン：自由配置のエリアをクリックした場所にボタンを置きます' },
  { tool: 'shape', label: '四角形', icon: TB_ICON.shape, tip: '四角形：自由配置のエリアをクリックした場所に四角形を置きます' },
];
// よく使う色（テーマの色のあとに出す）
const PRESET = ['#1d1b29', '#5f5b72', '#ffffff', '#4338ca', '#c2410c', '#1d9e75', '#b42318', '#e39b2d'];

// コードを開く・閉じる。要素を選んでいれば、その要素の行から開く（T-02：「コードで見る」をまとめた）
// smart：開いているときに押すと、カーソルが選んだ要素の外ならその行へ移り、中なら閉じる（ツールバーのボタン）
export function toggleCode(smart = false) {
  const s = st();
  const hidden = codeLayoutOf(s).mode === 'tab' && (s.rightTab !== 'code' || !s.rightOpen);
  const n = s.selected[0] ? pageDoc(s)?.byPath.get(s.selected[0]) : null;
  const node = n && n.tag !== 'body' && !n.implied ? n : null;
  if (s.codeOpen && !hidden) {
    const inside = node && s.cursor?.file === s.page && s.cursor.offset >= node.start && s.cursor.offset <= node.end;
    if (smart && node && !inside) return s.openFile(s.page, node.start);
    return s.closeCode();
  }
  s.openCode();
  if (node) s.openFile(s.page, node.start);
}

// 文字の見た目を書く。文字の編集中は、変換中でなく、CSS だけで書けるときだけ（編集中の文字を消さない。T-04）
function applyStyle(path: string, prop: string, value: string, key?: string) {
  const s = st();
  if (s.editingText) {
    if (isComposing()) return toast('変換中の文字を確定してから、もう一度押してください');
    if (styleChangesHtml(path, prop, value)) return toast('この要素は HTML にも書く必要があるため、文字の編集中は変えられません。編集を終えてから押してください');
  }
  setStyleValue(path, prop, value, key ? { key } : {});
}

// 画像を選ぶ（差し替え・背景）：パソコンから、またはこのサイトの素材から
function ImagePick({ onChoose, onRemove, close }: { onChoose(src: ImageSource | null): void; onRemove?: () => void; close(): void }) {
  const project = useStudio((s) => s.project);
  const list = imageAssets();
  const url = useMemo(() => assetUrlFor(project?.assets ?? {}, editScope(project?.id ?? '')), [project?.assets, project?.id]);
  return (
    <>
      <MenuItem label="パソコンから選ぶ…" onClick={() => { close(); onChoose(null); }} />
      {list.length > 0 && <h5>このサイトの素材から</h5>}
      <div className={t.thumbs}>
        {list.map((a) => (
          <button key={a} type="button" className={t.thumb} onClick={() => { close(); onChoose(a); }} title={a}>
            <img src={url(a) ?? ''} alt={a} />
          </button>
        ))}
      </div>
      {onRemove && (
        <>
          <hr />
          <MenuItem label="背景の画像を外す" onClick={() => { close(); onRemove(); }} />
        </>
      )}
    </>
  );
}

// 文字サイズ：今の大きさを見ながら、数字を入れるか候補から選ぶ
function SizeControl({ path, px, editing }: { path: string; px: number; editing: boolean }) {
  const [v, setV] = useState(String(px));
  useEffect(() => setV(String(px)), [px, path]);
  const commit = () => {
    const n = parseFontSize(v);
    if (n === null) {
      setV(String(px));
      return toast('文字サイズは数字（px）で入れてください');
    }
    if (n !== px) applyStyle(path, 'font-size', `${n}px`);
  };
  return (
    <span className={t.size} title="文字サイズ（この要素の文字全体。px）">
      <input
        aria-label="文字サイズ（px）"
        value={v}
        disabled={editing}
        title={editing ? '文字サイズ：文字の編集中は、下の候補から選べます' : '文字サイズ（px）。数字を入れて Enter'}
        onChange={(e) => setV(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
            (e.target as HTMLInputElement).blur();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            setV(String(px));
            (e.target as HTMLInputElement).blur();
          }
        }}
      />
      <TbMenu id="size" icon="" bare label="サイズ" title="文字サイズの候補から選ぶ（この要素の文字全体）">
        {(close) => <SizeList path={path} px={px} close={close} />}
      </TbMenu>
    </span>
  );
}
function SizeList({ path, px, close }: { path: string; px: number; close(): void }) {
  return (
    <>
      <h5>文字サイズ（今：{px}px。この要素の文字全体）</h5>
      <div className={t.sizes}>
        {FONT_SIZES.map((n) => (
          <MenuItem key={n} label={`${n}`} pressed={n === px} onClick={() => { close(); applyStyle(path, 'font-size', `${n}px`); }} />
        ))}
      </div>
    </>
  );
}

// 文字色：テーマの色・よく使う色・ほかの色（右のパネルの色の選び方と同じ書き方）
function ColorList({ path, now, editing, close }: { path: string; now: string; editing: boolean; close(): void }) {
  const vars = themeVars();
  const set = (v: string, key?: string) => applyStyle(path, 'color', v, key);
  return (
    <>
      {vars.length > 0 && <h5>テーマの色</h5>}
      {vars.length > 0 && (
        <div className={t.colors}>
          {vars.map((x) => (
            <button key={x.name} type="button" className={t.colorBtn} style={{ background: x.value }} title={`${x.name}（${x.value}）`} aria-label={`テーマの色 ${x.name}`} onClick={() => { close(); set(`var(${x.name})`); }} />
          ))}
        </div>
      )}
      <h5>よく使う色</h5>
      <div className={t.colors}>
        {PRESET.map((c) => (
          <button key={c} type="button" className={t.colorBtn} style={{ background: c }} aria-pressed={now === c} title={c} aria-label={`色 ${c}`} onClick={() => { close(); set(c); }} />
        ))}
      </div>
      <hr />
      <label className={t.pick} data-off={editing || undefined} title={editing ? '文字の編集中は、上の色から選べます（色を選ぶ画面を開くと、編集が終わるため）' : '色を選ぶ画面から選ぶ'}>
        <input type="color" value={now || '#000000'} disabled={editing} onChange={(e) => set(e.target.value, `color-pick:${path}`)} aria-label="ほかの色" />
        ほかの色…
      </label>
    </>
  );
}

export function EditToolbar() {
  const selected = useStudio((s) => s.selected);
  const editing = useStudio((s) => s.editingText);
  const cropping = useStudio((s) => s.cropping);
  const past = useStudio((s) => s.past.length);
  const future = useStudio((s) => s.future.length);
  const codeOpen = useStudio((s) => s.codeOpen);
  const trayOpen = useStudio((s) => s.trayOpen);
  useStudio((s) => s.project);
  useStudio((s) => s.viewWidth);
  useFrame((f) => f.tick);
  const tool = useFree((f) => f.tool);
  const [, bump] = useState(0);
  const undoTip = useHistoryTip('undo');
  const redoTip = useHistoryTip('redo');
  const selKey = selected.join('|');
  // 選ぶもの・状態が変わったら、開いているメニューを閉じる
  useEffect(() => useTbMenu.getState().set(null), [selKey, editing, cropping]);

  const doc = frameDoc();
  const els = selected.map((p) => doc?.querySelector(`[data-pe="${p}"]`)).filter((e): e is Element => !!e);
  const node = selected[0] ? pageDoc(st())?.byPath.get(selected[0]) ?? null : null;
  const one = selected.length === 1 ? els[0] ?? null : null;
  const allFree = els.length > 0 && els.length === selected.length && els.every((e) => isFreeEl(e) && areaElOf(e) === areaElOf(els[0]));
  const kind: BarKind = barKind({ count: selected.length, editing: !!editing, cropping: !!cropping, body: selected.length === 1 && node?.tag === 'body', area: !!one && isAreaEl(one), allFree });
  const arrange = arrangeState(kind, selected.length);
  const busy = kind === 'edit' || kind === 'crop';
  const ed = editState(kind, hasFreeClip() || hasClip());
  const cropItems = useCropItems(kind === 'crop' ? cropping : null);

  // 名前の札
  const chip = (() => {
    if (kind === 'none') return { text: '未選択', sub: '' };
    if (kind === 'edit') return { text: '文字を編集中', sub: '' };
    if (kind === 'crop') return { text: '切り抜き中', sub: '' };
    if (kind === 'multi' || kind === 'multiFree') return { text: `${selected.length}個を選択中`, sub: '' };
    if (kind === 'page') return { text: 'ページ全体', sub: 'body' };
    if (kind === 'area') return { text: 'エリア', sub: 'section' };
    return { text: node ? TAG_LABEL[node.tag] ?? node.tag : '要素', sub: node?.tag ?? '' };
  })();

  // 置くもの（T-07：自由配置のエリアがないページでは、今と同じ案内を出す）
  const pick = (tl: FreeTool) => {
    const next = tool === tl ? 'select' : tl;
    if (next !== 'select' && !frameDoc()?.querySelector('.pe-free[data-pe]')) {
      toast('このページには自由配置のエリアがありません。左の「要素追加」の「セクション（自由配置）」でエリアを足すと、好きな場所に置けます');
    }
    useFree.getState().set({ tool: next });
  };
  const sectionMenu = (close: () => void) => (
    <>
      <MenuItem label="自由配置のセクション" note="好きな場所に置ける" onClick={() => { close(); insertSnippetAuto(SNIPPETS.find((x) => x.id === 'free-section')!); }} />
      <MenuItem label="通常のセクション" note="自動で並ぶ" onClick={() => { close(); insertSnippetAuto(SNIPPETS.find((x) => x.id === 'section')!); }} />
      <hr />
      <MenuItem label="要素追加パネルを開く…" note="カード・フォームなど" onClick={() => { close(); st().setLayout({ leftPanel: 'add' }); }} />
    </>
  );

  // 種類ごとの操作
  const items: CtxItem[] = (() => {
    if (kind === 'crop') return cropItems;
    if (kind === 'none') return [{ key: 'hint', pr: 0, el: <span className={t.note}>要素をクリックすると、ここに操作が出ます。置くものは、このツールバーの左から選べます</span> }];
    if (kind === 'multiFree') return [{ key: 'hint', pr: 0, el: <span className={t.note}>Shift + クリックで足す・外す。まとめて動かせます</span> }];
    if (kind === 'multi') return [{ key: 'hint', pr: 0, el: <span className={t.note}>Shift + クリックで足す・外す</span> }];
    const path = (kind === 'edit' ? editing : selected[0]) ?? '';
    const el = kind === 'edit' ? doc?.querySelector(`[data-pe="${path}"]`) ?? null : one;
    const n = pageDoc(st())?.byPath.get(path) ?? null;
    if (!el || !n) return [];
    const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
    const out: CtxItem[] = [];
    const editingNow = kind === 'edit';
    if (n.hasText || editingNow) {
      const whole = '（この要素の文字全体）';
      const bold = parseInt(cs.fontWeight, 10) >= 600;
      const ta = cs.textAlign === 'start' ? 'left' : cs.textAlign === 'end' ? 'right' : cs.textAlign;
      const px = Math.round(parseFloat(cs.fontSize) * 10) / 10;
      const now = hexOf(cs.color) ?? '';
      if (!editingNow && textEditable(el)) out.push({ key: 'edit', pr: 1, el: <TbBtn icon={TB_ICON.edit} label="テキスト編集" title="文字を直接書き換える（ダブルクリックでも）" onClick={() => startTextEditAt(path)} /> });
      out.push({ key: 'bold', pr: 1, el: <TbBtn icon={TB_ICON.bold} label="太字" pressed={bold} title={`太字${whole}`} onClick={() => applyStyle(path, 'font-weight', bold ? '400' : '700')} />, more: (close) => <MenuItem label={bold ? '太字をやめる' : '太字にする'} note="文字全体" onClick={() => { close(); applyStyle(path, 'font-weight', bold ? '400' : '700'); }} /> });
      const alignBtns = (['left', 'center', 'right'] as const).map((a) => ({ a, label: a === 'left' ? '左揃え' : a === 'center' ? '中央揃え' : '右揃え', icon: TB_ICON[a] }));
      out.push({
        key: 'talign',
        pr: 2,
        el: (
          <span className={t.seg} role="group" aria-label="文字の揃え">
            {alignBtns.map((b) => (
              <TbBtn key={b.a} icon={b.icon} label={b.label} iconOnly pressed={ta === b.a} title={`${b.label}${whole}`} onClick={() => applyStyle(path, 'text-align', b.a)} />
            ))}
          </span>
        ),
        more: (close) => (
          <>
            <h5>文字の揃え</h5>
            {alignBtns.map((b) => <MenuItem key={b.a} label={b.label} pressed={ta === b.a} onClick={() => { close(); applyStyle(path, 'text-align', b.a); }} />)}
          </>
        ),
      });
      out.push({ key: 'size', pr: 3, el: <SizeControl path={path} px={px} editing={editingNow} />, more: (close) => <SizeList path={path} px={px} close={close} /> });
      out.push({
        key: 'color',
        pr: 3,
        el: (
          <TbMenu id="color" icon={TB_ICON.color} label="文字色" title={`文字色${whole}`} extra={<span className={t.swatchLine} style={{ background: cs.color }} />}>
            {(close) => <ColorList path={path} now={now} editing={editingNow} close={close} />}
          </TbMenu>
        ),
        more: (close) => (
          <>
            <h5>文字色</h5>
            <ColorList path={path} now={now} editing={editingNow} close={close} />
          </>
        ),
      });
    }
    if (editingNow) {
      out.push({ key: 'note', pr: 0, shrink: true, el: <span className={t.note}>Enter で改行、Esc か Ctrl + Enter で確定。ほかの所をクリックしても確定します</span> });
      out.push({ key: 'done', pr: 0, el: <TbBtn icon={TB_ICON.done} label="編集を終える" primary title="文字の編集を確定する（Esc）" onClick={finishTextEdit} /> });
      return out;
    }
    if (n.tag === 'a') out.push({ key: 'link', pr: 4, el: <TbBtn icon={TB_ICON.link} label="リンク先" title="リンク先を選ぶ（右のパネルの「属性」）" onClick={() => st().showRight('attrs')} />, more: (close) => <MenuItem label="リンク先…" onClick={() => { close(); st().showRight('attrs'); }} /> });
    if (n.tag === 'img') {
      const pickMenu = (close: () => void) => <ImagePick close={close} onChoose={(src) => void replaceImage(path, src)} />;
      out.push({ key: 'replace', pr: 1, el: <TbMenu id="replace" icon={TB_ICON.image} label="差し替え" title="別の画像に替える（大きさ・配置・リンクはそのまま）" wide>{pickMenu}</TbMenu>, more: (close) => <><h5>差し替え</h5>{pickMenu(close)}</> });
      out.push({ key: 'crop', pr: 1, el: <TbBtn icon={TB_ICON.crop} label="切り抜き" title="表示する範囲を決める（ダブルクリックでも）" onClick={() => startCrop(path)} />, more: (close) => <MenuItem label="切り抜き" onClick={() => { close(); startCrop(path); }} /> });
      const alt = () => {
        st().showRight('style');
        st().set({ focusAlt: st().focusAlt + 1 });
      };
      out.push({ key: 'alt', pr: 2, el: <TbBtn icon={TB_ICON.alt} label="代替テキスト" title="画像の説明（読み上げ・表示できないとき）を書く（右のパネル）" onClick={alt} />, more: (close) => <MenuItem label="代替テキスト…" onClick={() => { close(); alt(); }} /> });
    }
    if (kind === 'area') out.push({ key: 'fit', pr: 1, el: <TbBtn icon={TB_ICON.height} label="高さを中身に合わせる" title="エリアの高さを、中身のいちばん下＋余白に合わせる（今の画面幅）" onClick={() => setAreaHeight(path, 'fit')} />, more: (close) => <MenuItem label="高さを中身に合わせる" onClick={() => { close(); setAreaHeight(path, 'fit'); }} /> });
    if (BG_TAGS.has(n.tag) && n.tag !== 'img') {
      const bg = backgroundOf(path);
      const bgMenu = (close: () => void) => <ImagePick close={close} onChoose={(src) => void setBackground(path, src)} onRemove={bg ? () => removeBackground(path) : undefined} />;
      out.push({ key: 'bg', pr: 5, el: <TbMenu id="bg" icon={TB_ICON.bg} label={bg ? '背景画像：あり' : '背景画像'} title="この要素の背景に画像を敷く（中の文字や要素はそのまま）" wide>{bgMenu}</TbMenu>, more: (close) => <><h5>背景画像</h5>{bgMenu(close)}</> });
    }
    return out;
  })();
  const sig = `${kind}:${selKey}:${editing ?? ''}:${items.map((x) => x.key).join(',')}`;

  const dup = () => {
    if (!duplicateFree()) duplicateSelected();
  };
  const copy = () => {
    if (!copyFree()) {
      clearFreeClip();
      copySelected();
    }
    bump((n) => n + 1);
  };
  const paste = () => {
    if (hasFreeClip() && pasteFree()) return;
    pasteElement();
  };

  return (
    <div className={t.ribbon} role="toolbar" aria-label="編集ツールバー">
      <div className={t.grp} aria-label="元に戻す・やり直す">
        <TbBtn icon={iconOf('undo')} label="元に戻す" iconOnly id="tb-undo" title={undoTip} off={busy ? (kind === 'edit' ? '文字の編集中は Ctrl + Z で文字を戻せます' : '切り抜きを終えると使えます') : past ? null : '戻す操作がありません'} onClick={() => st().undo()} />
        <TbBtn icon={iconOf('redo')} label="やり直す" iconOnly id="tb-redo" title={redoTip} off={busy ? '編集を終えると使えます' : future ? null : 'やり直す操作がありません'} onClick={() => st().redo()} />
      </div>
      <span className={t.vsep} />
      <div className={`${t.grp} ${t.compact}`} role="toolbar" aria-label="置くもの">
        <TbBtn icon={TB_ICON.select} label="選択" pressed={tool === 'select'} title="選択：要素を選ぶ・動かす（Esc）" off={busy ? REASON_BUSY : null} onClick={() => useFree.getState().set({ tool: 'select' })} />
        {PLACE.map((p) => (
          <TbBtn key={p.tool} icon={p.icon} label={p.label} pressed={tool === p.tool} title={p.tip} off={busy ? REASON_BUSY : null} onClick={() => pick(p.tool)} />
        ))}
        <TbMenu id="section" icon={TB_ICON.section} label="セクション" title="選んでいる場所の下に、新しいセクションを足す" off={busy ? REASON_BUSY : null}>
          {sectionMenu}
        </TbMenu>
      </div>
      <span className={t.vsep} />
      <div className={t.ctx} data-kind={kind} role="group" aria-label="選んだものの操作">
        <span className={t.chip} title={node && kind !== 'none' && kind !== 'multi' && kind !== 'multiFree' ? nodeName(node) : chip.text} data-testid="tb-chip">
          {chip.text}
          {chip.sub && <small>{chip.sub}</small>}
        </span>
        <TbMenu id="align" icon={TB_ICON.align} label="揃える" off={arrange.align} title={selected.length > 1 ? '選んだ範囲に揃える' : 'エリアに揃える（左右・上下の中央など）'}>
          {(close) => ALIGN_ITEMS.map((a) => <MenuItem key={a.id} label={a.label} onClick={() => { close(); align(a.id); }} />)}
        </TbMenu>
        <TbMenu id="dist" icon={TB_ICON.dist} label="等間隔" off={arrange.dist} title="3 つ以上を、同じ間隔に並べる">
          {(close) => (
            <>
              <MenuItem label="横に等間隔" onClick={() => { close(); distribute('x'); }} />
              <MenuItem label="縦に等間隔" onClick={() => { close(); distribute('y'); }} />
            </>
          )}
        </TbMenu>
        <TbMenu id="z" icon={TB_ICON.z} label="重なり" off={arrange.z} title="前面・背面（重なりの順）">
          {(close) => Z_ITEMS.map((z) => <MenuItem key={z.id} label={z.label} onClick={() => { close(); zorder(z.id); }} />)}
        </TbMenu>
        <TbBtn icon={TB_ICON.detail} label="詳細" off={arrange.detail} title="右のパネル（Style Trace・属性）で、色・大きさ・余白などを細かく決める" onClick={() => st().showRight(selected.length ? 'style' : 'attrs')} />
        <span className={t.vsep} />
        <CtxRow items={items} sig={sig} />
      </div>
      <span className={t.vsep} />
      <div className={t.grp} role="group" aria-label="複製・コピー・貼り付け・削除">
        <TbBtn icon={iconOf('duplicate')} label="複製" off={ed.dup} title="複製（Ctrl + D）。少しずらして置きます" onClick={dup} />
        <TbBtn icon={iconOf('copy')} label="コピー" off={ed.copy} title="コピー（Ctrl + C）" onClick={copy} />
        <TbBtn icon={iconOf('paste')} label="貼り付け" off={ed.paste} title="貼り付け（Ctrl + V）" onClick={paste} />
        <TbBtn icon={iconOf('delete')} label="削除" danger off={ed.del} title="削除（Delete）" onClick={deleteSelected} />
      </div>
      <span className={t.vsep} />
      <div className={`${t.grp} ${t.compact}`} role="group" aria-label="素材・コード・確かめる">
        <TbBtn icon={iconOf('image')} label="素材" pressed={trayOpen} title="素材トレイを開く・閉じる（画像の再利用・使っている場所の確認）" onClick={() => st().setLayout({ trayOpen: !trayOpen })} />
        <TbBtn icon={iconOf('code')} label="コード" pressed={codeOpen} title="コードを開く・閉じる（Ctrl + E）。要素を選んでいれば、その要素の行を出します（もう一度押すと閉じます）" onClick={() => toggleCode(true)} />
        <TbBtn icon={TB_ICON.test} label="Webテスト" title="編集の枠なしで、リンクや動きを確かめる（F5）" off={busy ? REASON_BUSY : null} onClick={() => st().set({ preview: true })} />
      </div>
    </div>
  );
}

