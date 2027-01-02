// 右のパネル「変える」（UX-03 B案）：選んだものにできることを、ここにまとめる
// 何も選んでいない → 「変えたいものをクリック」とページの設定／選んだ → 名前・文字の書き換え・複製など・合う設定だけ
// 文字の書き換え中・切り抜き中・複数・置く場所を選んでいるときは、それぞれ専用の表示にする
import { useState } from 'react';
import type { StyleState } from '../../../doc/css';
import { escapeText, nodeName } from '../../../doc/html';
import { FONT_LIST } from '../../../model/fonts';
import { deviceOf, pageDoc, useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { ICONS } from '../../Shell/icons';
import { commitText, deleteSelected } from '../actions';
import { AttrPanel, HeadingKind } from '../AttrPanel';
import { ALIGN_ITEMS, applyStyle, ImagePick, Z_ITEMS } from '../editOps';
import { align, distribute, setAreaHeight, useFree, zorder } from '../Free/freeOps';
import { BG_TAGS, backgroundOf, removeBackground, replaceImage, setBackground } from '../imageOps';
import { canPress, isButtonLook, pressOf } from '../../../doc/press';
import { cancelCrop, commitCrop, startCrop, useCropItems } from '../ImageTools';
import { finishTextEdit, startTextEditAt, textEditable } from '../StudioCanvas';
import { effectiveScope, sharedInfo } from '../styleOps';
import { StyleTrace } from '../StyleTrace';
import { TB_ICON, TbMenu } from '../Toolbar/parts';
import { excerpt, friendly, GUIDE, placeName, STATE_WORD, TERM } from '../words';
import { alignValue, BOLD, BORDER, Colors, doCopy, doDup, doPaste, FontSize, LINE, nearBorder, nearLine, nearShadow, Num, Seg, SHADOW, stateTip, useSel, type Sel } from './controls';
import { Looks } from './LookPicker';
import type { LookKind } from './looks';
import { colorOnly, shapeOf } from '../../../doc/shapes';
import { MdCard, useMdClose, WriteSwitch } from './MdCard';
import { openMd, useWrite } from './mdWrite';
import { askPress, PressCard } from './PressCard';
import { ShapeCard } from './ShapeCard';
import c from './Change.module.css';

const st = () => useStudio.getState();

const ALIGN_ICON: Record<string, string> = {
  left: '<path d="M2 2v12"/><rect x="4" y="4" width="9" height="3" rx=".7"/><rect x="4" y="9" width="5" height="3" rx=".7"/>',
  hcenter: '<path d="M8 1.5v13"/><rect x="3" y="4" width="10" height="3" rx=".7"/><rect x="5" y="9" width="6" height="3" rx=".7"/>',
  right: '<path d="M14 2v12"/><rect x="3" y="4" width="9" height="3" rx=".7"/><rect x="7" y="9" width="5" height="3" rx=".7"/>',
  top: '<path d="M2 2h12"/><rect x="4" y="4" width="3" height="9" rx=".7"/><rect x="9" y="4" width="3" height="5" rx=".7"/>',
  vcenter: '<path d="M1.5 8h13"/><rect x="4" y="3" width="3" height="10" rx=".7"/><rect x="9" y="5" width="3" height="6" rx=".7"/>',
  bottom: '<path d="M2 14h12"/><rect x="4" y="3" width="3" height="9" rx=".7"/><rect x="9" y="7" width="3" height="5" rx=".7"/>',
};

function AlignButtons({ off }: { off: string | null }) {
  const many = st().selected.length > 1;
  return (
    <span className={c.icons} role="group" aria-label="位置を揃える">
      {ALIGN_ITEMS.map((a) => (
        <button key={a.id} type="button" aria-disabled={!!off || undefined} data-off={off ?? undefined} title={`${a.label}に揃える：${many ? '選んだものどうしを' : 'セクションの'}${a.label}に揃えます`} aria-label={`${a.label}に揃える`} onClick={() => !off && align(a.id)}>
          <Icon path={ALIGN_ICON[a.id]} />
        </button>
      ))}
    </span>
  );
}
function ZButtons({ off }: { off: string | null }) {
  return (
    <span className={c.grid2}>
      {Z_ITEMS.map((z) => (
        <button key={z.id} type="button" className={c.plain} aria-disabled={!!off || undefined} data-off={off ?? undefined} title={`${z.label}：重なったときに、${z.label}に見せます`} onClick={() => !off && zorder(z.id)}>
          {z.label}
        </button>
      ))}
    </span>
  );
}

// 開け閉めできるまとまり
function Sec({ title, note, open: first = true, children }: { title: string; note?: string; open?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(first);
  return (
    <section className={c.sec}>
      <button type="button" className={c.secHead} aria-expanded={open} onClick={() => setOpen(!open)} title={`${title}：${open ? '閉じます' : '開きます'}`}>
        <b>{title}</b>
        {note && <small>{note}</small>}
        <i aria-hidden>{open ? '−' : '＋'}</i>
      </button>
      {open && <div className={c.secBody}>{children}</div>}
    </section>
  );
}
const Row = ({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) => (
  <div className={wide ? c.rowWide : c.row}>
    <span>{label}</span>
    {children}
  </div>
);

function FontPick({ sel }: { sel: Sel }) {
  const now = (sel.look('font-family') || '').split(',')[0].replace(/["']/g, '');
  return (
    <select className={c.select} value="" aria-label="書体" title="書体：文字の形（フォント）を選びます" onChange={(e) => e.target.value && applyStyle(sel.path, 'font-family', e.target.value)}>
      <option value="">{now}</option>
      {FONT_LIST.map((f) => (
        <option key={f.value} value={f.value}>
          {f.label}
        </option>
      ))}
    </select>
  );
}

// 「どこまで変える？」：同じ見た目のものがほかにあるときだけ聞く
function ScopeAsk({ sel }: { sel: Sel }) {
  useStudio((s) => s.scope);
  const info = sel.path ? sharedInfo(sel.path) : null;
  if (!info?.selector || info.count < 2 || info.selector.startsWith('[data-md]')) return null;
  return (
    <div className={c.ask}>
      <span>同じ種類のものが、ほかに{info.count - 1}個あります。どこまで変えますか？</span>
      <Seg
        label="変える範囲"
        value={effectiveScope(info)}
        options={[
          { v: 'single', label: 'これだけ変える', tip: 'これだけ変える：ほかのものは、今のまま残します' },
          { v: 'shared', label: `${info.count}個すべて`, tip: `${info.count}個すべて：同じ種類のものを、全部同じ見た目にします` },
        ]}
        onPick={(v) => st().set({ scope: v as 'single' | 'shared' })}
      />
    </div>
  );
}

const STATE_IDS: StyleState[] = ['default', 'hover', 'active'];
const canState = (tag?: string) => ['a', 'button', 'input', 'textarea', 'select'].includes(tag ?? '');

// スマホ・タブレットの幅で見ているときの知らせ（そこで変えた見た目は、その幅にだけ効く）
function DeviceNote() {
  const d = useStudio((s) => deviceOf(s.viewWidth));
  if (d === 'pc') return null;
  const [name, body] = (d === 'sp' ? GUIDE.phoneOnly : GUIDE.tabletOnly).split('：');
  return (
    <p className={c.device} role="note">
      <b>{name}</b>
      {body}
    </p>
  );
}

export function ChangePanel() {
  const sel = useSel();
  const tool = useFree((f) => f.tool);
  const detail = useStudio((s) => s.cssDetail);
  const codeOpen = useStudio((s) => s.codeOpen);
  const crop = useCropItems(sel.kind === 'crop' ? sel.cropping : null);
  const { kind, node, el, cs, path } = sel;
  const shapeId = useFree((f) => f.shape);
  const mdPath = useWrite((w) => w.path);
  useMdClose(path);

  // 置く場所を選んでいる間（左の「部品を足す」から）
  if (tool !== 'select' && kind !== 'edit' && kind !== 'crop')
    return (
      <div className={c.panel}>
        <Head name={`「${placeName(tool, shapeId)}」を置きます`} sub={`ページの置きたい場所をクリックしてください。${TERM.freeSection}の中に置けます。`} tone="work" />
        <button type="button" className={c.big} onClick={() => useFree.getState().set({ tool: 'select' })} title="やめる：置くのをやめて、選ぶ操作に戻ります（Esc）">
          やめる（Esc）
        </button>
      </div>
    );
  if (kind === 'crop')
    return (
      <div className={c.panel}>
        <Head name="画像を切り抜いています" sub="ページの上で画像をドラッグして、見せる所を決めます" tone="work" />
        <div className={c.cropItems}>
          {crop
            .filter((x) => x.key !== 'cancel' && x.key !== 'done')
            .map((x) => (
              <div key={x.key}>{x.el}</div>
            ))}
        </div>
        <span className={c.grid2}>
          <button type="button" className={c.plain} onClick={cancelCrop} title="キャンセル：切り抜きをやめて、始める前に戻します（Esc）">
            キャンセル
          </button>
          <button type="button" className={c.primary} onClick={commitCrop} title="完了：この範囲で切り抜きます（Enter）">
            完了
          </button>
        </span>
      </div>
    );
  if (kind === 'none' || !node)
    return (
      <div className={c.panel}>
        <div className={c.empty}>
          <svg viewBox="0 0 72 52" aria-hidden>
            <rect x="8" y="6" width="56" height="34" rx="4" fill="var(--t-bg-fff)" stroke="currentColor" strokeDasharray="4 3" />
            <path d="m34 22 17 9-7 2-3 7z" fill="currentColor" />
          </svg>
          <b>{GUIDE.emptyTitle}</b>
          <span>{GUIDE.emptyBody}</span>
          <span className={c.hintSmall}>部品を足すときは、左の「{TERM.add}」から。</span>
        </div>
        <Undecided />
        <Sec title="このページの設定" note="タブの名前・説明" open={false}>
          <AttrPanel />
        </Sec>
      </div>
    );
  if (kind === 'multi' || kind === 'multiFree')
    return (
      <div className={c.panel}>
        <Head name={`${sel.selected.length}個を選んでいます`} sub="Shift を押しながらクリックで、足す・外す。まとめて動かせます" />
        <Actions sel={sel} />
        {sel.arrange.align ? (
          <p className={c.lead}>{GUIDE.freeOnly}</p>
        ) : (
          <Sec title="位置と重なり">
            <Row label="揃える" wide>
              <AlignButtons off={null} />
            </Row>
            <Row label="同じ間隔に並べる" wide>
              <span className={c.grid2}>
                <button type="button" className={c.plain} aria-disabled={!!sel.arrange.dist || undefined} data-off={sel.arrange.dist ?? undefined} title="横の間隔を揃える：左右の間隔を同じにします" onClick={() => !sel.arrange.dist && distribute('x')}>
                  横の間隔
                </button>
                <button type="button" className={c.plain} aria-disabled={!!sel.arrange.dist || undefined} data-off={sel.arrange.dist ?? undefined} title="縦の間隔を揃える：上下の間隔を同じにします" onClick={() => !sel.arrange.dist && distribute('y')}>
                  縦の間隔
                </button>
              </span>
            </Row>
            <Row label="重なる順番" wide>
              <ZButtons off={sel.arrange.z} />
            </Row>
          </Sec>
        )}
        <Sec title="文字">
          <Row label="文字の色" wide>
            <Colors sel={sel} prop="color" label="文字の色" />
          </Row>
        </Sec>
        <CssDetail detail={detail} />
      </div>
    );
  if (!el || !cs) return <p className={c.lead}>{GUIDE.notShown}</p>;

  const img = node.tag === 'img';
  const editing = kind === 'edit';
  const md = !editing && mdPath === path; // マークダウンで書いている
  const many = node.attrs['data-md'] !== undefined; // マークダウンで書いた、見出しや一覧のまとまり
  // まとまりの中の段落や見出しを選んだとき：書き方の切り替えは、まとまり全体に効く
  let block = many ? null : node.parent;
  while (block && block.attrs['data-md'] === undefined) block = block.parent;
  const shape = shapeOf(node);
  const text = node.hasText || editing || many;
  const bg = BG_TAGS.has(node.tag) && !img ? backgroundOf(path) : null;
  const press = canPress(node);
  const plain = !node.children.length && !!node.text.trim();
  const look: LookKind | null = img ? 'image' : press ? (isButtonLook(node) ? 'button' : null) : shape ? (colorOnly(shape) ? 'figure' : 'shape') : /^(h[1-6]|p)$/.test(node.tag) ? 'text' : null;
  const has = img || ['input', 'textarea', 'select'].includes(node.tag);
  const where = img ? TERM.alt : '入力欄';
  return (
    <div className={c.panel}>
      {md ? <Head name="マークダウンで書いています" sub="書くと、ページの見た目がすぐに変わります" tone="work" /> : editing && press ? <Head name="ボタンの文字を入れてください" sub="入れたら Enter。続けて、押したときの動きを決めます" tone="work" /> : editing ? <Head name="文字を書き換えています" sub={/^h[1-6]$/.test(node.tag) ? 'Enter で決まります。改行は Shift + Enter' : node.tag === 'p' ? 'Enter で段落を分ける。Shift + Enter で改行。終わったら下のボタンか Esc' : 'Enter で改行。終わったら下のボタンか Esc。ほかの所をクリックしても決まります'} tone="work" /> : <Head name={friendly(node)} sub={press && plain ? undefined : excerpt(node, 22)} code={codeOpen ? nodeName(node) : undefined} />}
      {(md || block || (text && !press && sel.free && /^(h[1-6]|p|div)$/.test(node.tag))) && <WriteSwitch path={block?.path ?? path} />}
      {md && <MdCard key={`md-${path}`} path={path} />}
      {md ? (
        <Actions sel={sel} />
      ) : editing ? (
        <button type="button" className={c.primary} onMouseDown={(e) => e.preventDefault()} onClick={finishTextEdit} title="書き換えを終える：入力した文字を決めます（Esc）">
          {press ? '次へ：押したときの動きを決める' : '書き換えを終える'}
        </button>
      ) : (
        <>
          {press && plain && <WordInput key={path} path={path} value={node.text.trim()} what={friendly(node)} />}
          {press && <PressCard key={`press-${path}`} node={node} />}
          {many && (
            <>
              <button type="button" className={c.big} title="マークダウンで書き換える：見出し・段落・一覧を、まとめて書き直します" onClick={() => openMd(path)}>
                マークダウンで書き換える
              </button>
              <small className={c.hintSmall}>「ふつう」で書き換えるときは、直したい段落をダブルクリックします。</small>
            </>
          )}
          {text && !many && !(press && plain) && textEditable(el) && (
            <button type="button" className={c.big} title="文字を書き換える：ページの上で直接入力します。ダブルクリックでも始められます" onClick={() => startTextEditAt(path)}>
              文字を書き換える
            </button>
          )}
          {img && (
            <span className={c.grid2}>
              <TbMenu id="change-replace" icon={TB_ICON.image} label="別の画像に替える" title="別の画像に替える：大きさや位置はそのままで、画像だけを入れ替えます" wide>
                {(close) => <ImagePick close={close} onChoose={(src) => void replaceImage(path, src)} />}
              </TbMenu>
              <button type="button" className={c.big} title="切り抜く：画像の見せる範囲を決めます。ダブルクリックでも始められます" onClick={() => startCrop(path)}>
                切り抜く
              </button>
            </span>
          )}
          <Actions sel={sel} />
        </>
      )}
      <DeviceNote />
      {!editing && <ScopeAsk sel={sel} />}
      {shape && <ShapeCard sel={sel} shape={shape} />}
      {!editing && !md && look && <Looks path={path} kind={look} shape={shape} />}
      {has && !editing && (
        <Sec title={where}>
          <AttrPanel only />
        </Sec>
      )}
      {text && (
        <Sec key={`text-${press}-${editing}-${md}`} title="文字" note={editing ? undefined : `${Math.round(parseFloat(sel.look('font-size')) || 0)}px・${parseInt(sel.look('font-weight'), 10) >= 600 ? '太い' : 'ふつう'}`} open={(!press || editing) && !md}>
          <Row label="大きさ">
            <FontSize sel={sel} />
          </Row>
          <Row label="太さ">
            <Seg label="太さ" options={BOLD} value={parseInt(sel.look('font-weight'), 10) >= 600 ? '700' : '400'} onPick={(v) => applyStyle(path, 'font-weight', v)} />
          </Row>
          <Row label="揃え">
            <Seg label="揃え" options={[{ v: 'left', label: '左' }, { v: 'center', label: '中央' }, { v: 'right', label: '右' }]} value={alignValue(sel)} onPick={(v) => applyStyle(path, 'text-align', v)} />
          </Row>
          <Row label="行の間隔">
            <Seg label="行の間隔" options={LINE} value={nearLine(sel)} onPick={(v) => applyStyle(path, 'line-height', v)} />
          </Row>
          {!editing && (
            <Row label="書体">
              <FontPick sel={sel} />
            </Row>
          )}
          {!editing && !many && !md && (
            <Row label="文字の種類">
              <HeadingKind path={path} />
            </Row>
          )}
          <Row label="文字の色" wide>
            <Colors sel={sel} prop="color" label="文字の色" />
          </Row>
          <small className={c.hintSmall}>大きさ・色などは、この{friendly(node)}の文字全体に効きます。</small>
        </Sec>
      )}
      {!editing && (
        <>
          {canState(node.tag) && (
            <Sec key={`state-${path}`} title="いつの見た目を変える？" note={STATE_WORD[sel.styleState]} open={sel.styleState !== 'default'}>
              <Seg label="いつの見た目" wrap value={sel.styleState} options={STATE_IDS.map((x) => ({ v: x, label: STATE_WORD[x], tip: stateTip(x) }))} onPick={(v) => st().set({ styleState: v as StyleState })} />
              <small className={c.hintSmall}>{sel.styleState === 'default' ? '「マウスを乗せたとき」を選ぶと、そのときだけの色や影を決められます。' : `いまは「${STATE_WORD[sel.styleState]}」の色や影を変えています。終わったら「${STATE_WORD.default}」に戻してください。`}</small>
            </Sec>
          )}
          {!img && (
            <Sec key={`bg-${node.tag}`} title="背景" note="色・画像" open={!text && !look}>
              <Row label="背景の色" wide>
                <Colors sel={sel} prop="background-color" label="背景の色" none />
              </Row>
              {BG_TAGS.has(node.tag) && (
                <Row label="背景の画像">
                  <span className={c.inlineMenu}>
                    <TbMenu id="change-bg" icon={TB_ICON.bg} label={bg ? '画像を替える・外す' : '画像を選ぶ'} title="背景の画像：文字や部品の後ろに画像を敷きます" wide>
                      {(close) => <ImagePick close={close} onChoose={(src) => void setBackground(path, src)} onRemove={bg ? () => removeBackground(path) : undefined} />}
                    </TbMenu>
                  </span>
                </Row>
              )}
            </Sec>
          )}
          {kind !== 'page' && kind !== 'area' && (
            <Sec title="位置と重なり" note="揃える・手前や奥へ" open={false}>
              {sel.free ? (
                <>
                  <Row label="セクションの中で揃える" wide>
                    <AlignButtons off={sel.arrange.align} />
                  </Row>
                  <Row label="重なる順番" wide>
                    <ZButtons off={sel.arrange.z} />
                  </Row>
                  <small className={c.hintSmall}>ページの上でドラッグして動かせます。矢印キーで 1px、Shift と一緒に押すと 10px 動きます。</small>
                </>
              ) : (
                <p className={c.lead}>{GUIDE.autoPos}</p>
              )}
            </Sec>
          )}
          <Sec title="余白と大きさ" note="まわりのすき間" open={kind === 'area'}>
            {kind === 'area' && (
              <button type="button" className={c.plain} title="高さを中身に合わせる：いちばん下のものに合わせて、余った空白をなくします（今の画面の幅）" onClick={() => setAreaHeight(path, 'fit')}>
                高さを中身に合わせる
              </button>
            )}
            <Row label="内側の余白">
              <Num sel={sel} prop="padding" now={Math.round(parseFloat(sel.look('padding-top')) || 0)} label="内側の余白" tip="内側の余白：枠と中身のあいだの、すき間です" />
            </Row>
            {!sel.free && (
              <Row label="上のすき間">
                <Num sel={sel} prop="margin-top" label="上のすき間" tip="上のすき間：すぐ上のものとの、あいだです" />
              </Row>
            )}
            {!sel.free && (
              <Row label="下のすき間">
                <Num sel={sel} prop="margin-bottom" label="下のすき間" tip="下のすき間：すぐ下のものとの、あいだです" />
              </Row>
            )}
          </Sec>
          {(!shape || !colorOnly(shape)) && <Sec key={`deco-${img}`} title="飾り" note="角の丸み・枠線・影" open={false}>
            <Row label="角の丸み">
              <Num sel={sel} prop="border-radius" now={Math.round(parseFloat(sel.look('border-top-left-radius')) || 0)} label="角の丸み" tip="角の丸み：数字が大きいほど丸くなります" />
            </Row>
            <Row label="枠線">
              <Seg label="枠線" options={BORDER} value={nearBorder(sel)} onPick={(v) => applyStyle(path, 'border', v)} />
            </Row>
            <Row label="影">
              <Seg label="影" options={SHADOW} value={nearShadow(sel)} onPick={(v) => applyStyle(path, 'box-shadow', v)} />
            </Row>
          </Sec>}
          <CssDetail detail={detail} />
        </>
      )}
    </div>
  );
}

// コードを書く人向け：Style Trace（CSS の設定をすべて）と、すべての属性
function CssDetail({ detail }: { detail: boolean }) {
  return (
    <>
      <button type="button" className={c.more} aria-expanded={detail} onClick={() => st().set({ cssDetail: !detail })} title="CSSの設定をすべて見る：どの CSS が見た目を決めているか（Style Trace）と、クラス・ID などの属性を出します">
        {detail ? 'CSSの設定を閉じる' : TERM.cssDetail}
      </button>
      {detail && (
        <div className={c.detail}>
          <StyleTrace />
          <AttrPanel />
        </div>
      )}
    </>
  );
}

function Head({ name, sub, tone, crumbs, code }: { name: string; sub?: string; tone?: 'work'; crumbs?: boolean; code?: string }) {
  return (
    <div className={c.head} data-tone={tone}>
      {crumbs && <Crumbs />}
      <b>{name}</b>
      {code && <code className={c.code}>{code}</code>}
      {sub && <span className={c.sub}>{sub}</span>}
    </div>
  );
}

// 「ページ全体 › セクション › 見出し」：いまの場所。押すと外側のものを選べる（self：選んでいるものも出す）
export function Crumbs({ self }: { self?: boolean }) {
  const path = useStudio((s) => s.selected[0]);
  useStudio((s) => s.project);
  const doc = useStudio((s) => (s.project ? pageDoc(s) : null));
  const list = [];
  for (let n = path ? doc?.byPath.get(path) ?? null : null; n; n = n.parent) if (n.tag !== 'html' && !(n.attrs.class ?? '').split(' ').includes('pe-col')) list.unshift(n);
  const shown = self ? list : list.slice(0, -1);
  if (!shown.length) return null;
  return (
    <nav className={c.crumbs} aria-label="いまの場所">
      {shown.map((n, k) => (
        <span key={n.path}>
          {k > 0 && <i aria-hidden>›</i>}
          {self && k === shown.length - 1 ? (
            <b aria-current="true">{friendly(n)}</b>
          ) : (
            <button type="button" onClick={() => st().select([n.path])} title={`${friendly(n)}：外側の「${friendly(n)}」を選びます`}>
              {friendly(n)}
            </button>
          )}
        </span>
      ))}
    </nav>
  );
}

// ボタンの文字を、パネルでそのまま書き換える
function WordInput({ path, value, what }: { path: string; value: string; what: string }) {
  const [v, setV] = useState<string | null>(null);
  const put = () => {
    const t = v?.trim();
    setV(null);
    if (t && t !== value) commitText(path, escapeText(t));
  };
  return (
    <label className={c.word}>
      <span>{what}の文字</span>
      <input value={v ?? value} onChange={(e) => setV(e.target.value)} onBlur={put} onKeyDown={(e) => { if (e.nativeEvent.isComposing || e.keyCode === 229) return; if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.stopPropagation(); setV(null); } }} />
    </label>
  );
}

// 何も選んでいないとき：押したときの動きがまだ決まっていないボタンを知らせる。押すと、そのボタンを選ぶ
function Undecided() {
  const project = useStudio((s) => s.project)!;
  const page = useStudio((s) => s.page);
  const doc = pageDoc(st());
  const list = doc?.all.filter((n) => canPress(n) && isButtonLook(n) && pressOf(n, project, page, doc).kind === 'none') ?? [];
  if (!list.length) return null;
  return (
    <div className={c.todo}>
      <b>動きが決まっていないボタンが、{list.length}個あります</b>
      {list.slice(0, 5).map((n) => (
        <button key={n.path} type="button" onClick={() => { st().select([n.path]); askPress(); }} title="このボタンを選ぶ：押したときの動きを決めます">
          {excerpt(n, 18) || 'ボタン'}
        </button>
      ))}
    </div>
  );
}

function Actions({ sel }: { sel: Sel }) {
  const list: [string, string, () => void, string | null, string][] = [
    ['複製', ICONS.duplicate, doDup, sel.ed.dup, '複製：同じものをもう1つ作り、少しずらして置きます（Ctrl + D）'],
    ['コピー', ICONS.copy, doCopy, sel.ed.copy, 'コピー：あとで貼り付けられるように覚えます（Ctrl + C）'],
    ['貼り付け', ICONS.paste, doPaste, sel.ed.paste, '貼り付け：コピーしたものを置きます（Ctrl + V）'],
    ['削除', ICONS.delete, deleteSelected, sel.ed.del, '削除：選んだものを消します。「元に戻す」で戻せます（Delete）'],
  ];
  return (
    <span className={c.actions} role="group" aria-label="複製・コピー・貼り付け・削除">
      {list.map(([label, icon, run, off, tip]) => (
        <button key={label} type="button" aria-disabled={!!off || undefined} data-off={off ?? undefined} title={tip} onClick={() => !off && run()}>
          <Icon path={icon} />
          {label}
        </button>
      ))}
    </span>
  );
}
