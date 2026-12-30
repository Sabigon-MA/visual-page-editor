// 「押したら、どうする？」（UX-04）：ボタン・リンクを選ぶと、右のパネルのいちばん上に出す。
// PowerPoint の「リンクの挿入」と同じく、行き先の種類を選んでから、中身を決める。決めると 1 行にまとまる
import { useEffect, useRef, useState } from 'react';
import { create } from 'zustand';
import type { HNode } from '../../../doc/html';
import { placesOf, pressOf, type PressKind, type PressTo } from '../../../doc/press';
import { pageLabel, pageList } from '../../../doc/types';
import { docOf, pageDoc, useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { ICONS } from '../../Shell/icons';
import { pressNewPage, setPress } from '../actions';
import { PageThumb } from '../Map/PagesCanvas';
import { friendly, PRESS, TERM } from '../words';
import c from './Press.module.css';

const st = () => useStudio.getState();

// ページの上の印・右クリックのメニューから、このカードへ移る
export const usePress = create<{ ask: number }>()(() => ({ ask: 0 }));
export const askPress = () => {
  st().setLayout({ rightOpen: true });
  if (st().rightTab === 'code') st().showRight('style');
  usePress.setState((x) => ({ ask: x.ask + 1 }));
};

const PRESS_ICON: Record<string, string> = {
  page: '<path d="M4 1.8h5.2L12.5 5v9.2H4z"/><path d="M9 2v3.2h3.3"/>',
  place: '<rect x="2.5" y="2" width="11" height="12" rx="1.5"/><path d="M8 4.5v6M5.6 8.4 8 10.8l2.4-2.4"/>',
  web: '<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2 1.8 2.8 3.8 2.8 6S10 12.2 8 14C6 12.2 5.2 10.2 5.2 8S6 3.8 8 2z"/>',
  mail: '<rect x="1.8" y="3.5" width="12.4" height="9" rx="1.4"/><path d="m2.3 4.6 5.7 4.3 5.7-4.3"/>',
  tel: '<path d="M4.2 2.2 6 5.6 4.8 7c.8 1.8 2.2 3.3 4.1 4.2l1.5-1.2 3.2 1.9-.5 1.9c-5.8.6-11-4.7-10.7-10.7z"/>',
};
PRESS_ICON.top = '<path d="M3 2.5h10M8 14V5.5M4.8 8.5 8 5.3l3.2 3.2"/>';
export const PressIcon = ({ kind }: { kind: PressKind }) => <Icon path={PRESS_ICON[kind] ?? '<circle cx="8" cy="8" r="6"/><path d="M6.3 6.2a1.8 1.8 0 1 1 2.5 1.7c-.6.3-.8.6-.8 1.200M8 11.3v.1"/>'} size={18} />;

type Row = 'page' | 'place' | 'web' | 'mail' | 'tel';
const ROWS: Row[] = ['page', 'place', 'web', 'mail', 'tel'];

export function PressCard({ node }: { node: HNode }) {
  const project = useStudio((s) => s.project)!;
  const page = useStudio((s) => s.page);
  const ask = usePress((s) => s.ask);
  const seen = useRef(ask);
  const box = useRef<HTMLElement>(null);
  const doc = pageDoc(st())!;
  const now = pressOf(node, project, page, doc);
  const [change, setChange] = useState(false);
  const [row, setRow] = useState<Row | null>(null);
  const undecided = now.kind === 'none';
  const choosing = undecided || change;
  const kindRow = (now.kind === 'top' ? 'place' : ROWS.includes(now.kind as Row) ? now.kind : null) as Row | null;
  useEffect(() => {
    if (seen.current === ask) return;
    seen.current = ask;
    setChange(true);
    setRow(kindRow);
    box.current?.scrollIntoView({ block: 'nearest' });
    box.current?.querySelector<HTMLElement>('[data-row]')?.focus({ preventScroll: true });
  }, [ask]);
  const done = (to: PressTo): string | null => {
    const why = setPress(node.path, to);
    if (!why) {
      setChange(false);
      setRow(null);
    }
    return why;
  };
  const what = friendly(node);
  return (
    <section ref={box} className={c.card} data-undecided={undecided || undefined} aria-label={PRESS.title}>
      <div className={c.head}>
        <b>{PRESS.title}</b>
        {change && !undecided && (
          <button type="button" className={c.link} onClick={() => setChange(false)} title="やめる：今の動きのままにします">
            やめる
          </button>
        )}
      </div>
      {choosing ? (
        <>
          {undecided && (
            <p className={c.todo}>
              <i aria-hidden>？</i>まだ決まっていません
            </p>
          )}
          <div className={c.rows}>
            {ROWS.map((k) => (
              <div key={k} className={c.item} data-open={row === k || undefined}>
                <button type="button" data-row={k} className={c.row} aria-expanded={row === k} title={`${PRESS.kinds[k].name}：${PRESS.kinds[k].tip}`} onClick={() => setRow(row === k ? null : k)}>
                  <PressIcon kind={k} />
                  <span>
                    <b>{PRESS.kinds[k].name}</b>
                    <small>{PRESS.kinds[k].desc}</small>
                  </span>
                </button>
                {row === k && (
                  <div className={c.form}>
                    {k === 'page' && <Pages node={node} now={now.kind === 'page' ? now.value : ''} done={done} made={() => { setChange(false); setRow(null); }} />}
                    {k === 'place' && <Places node={node} now={now.kind === 'top' ? '#top' : now.kind === 'place' ? now.value : null} done={done} />}
                    {(k === 'web' || k === 'mail' || k === 'tel') && <Address key={k} kind={k} first={now.kind === k ? now.value : ''} done={done} />}
                  </div>
                )}
              </div>
            ))}
          </div>
          {!undecided && (
            <button type="button" className={c.link} onClick={() => done({ kind: 'none' })} title={`行き先を外す：${what}は残して、押したときの動きだけを「まだ決まっていない」に戻します`}>
              行き先を外す
            </button>
          )}
        </>
      ) : (
        <>
          <div className={c.now} data-broken={now.broken || undefined}>
            <PressIcon kind={now.kind} />
            <span>{now.label}</span>
          </div>
          <span className={c.two}>
            <button type="button" className={c.btn} onClick={() => { setChange(true); setRow(kindRow); }} title="動きを変える：ほかの行き先を選び直します">
              変える
            </button>
            <button type="button" className={c.btn} onClick={() => st().set({ preview: true })} title={`押して試す：「${TERM.test}」を開いて、本当に押してみます（F5）`}>
              <Icon path={ICONS.play} size={11} /> 押して試す
            </button>
          </span>
        </>
      )}
    </section>
  );
}

// このサイトのページを、縮小した絵から選ぶ。なければ、名前を入れて作る
function Pages({ node, now, done, made }: { node: HNode; now: string; done(to: PressTo): string | null; made(): void }) {
  const project = useStudio((s) => s.project)!;
  const page = useStudio((s) => s.page);
  const list = pageList(project);
  const [name, setName] = useState('');
  const make = () => {
    if (name.trim() && pressNewPage(node.path, name)) made();
  };
  return (
    <>
      <div className={c.pages}>
        {list.map((p) => (
          <button key={p} type="button" className={c.page} aria-pressed={now === p} onClick={() => done({ kind: 'page', file: p })} title={`${pageLabel(project, p)}：押したら、このページを開くようにします`}>
            <span className={c.thumb} aria-hidden>
              <PageThumb file={p} width={104} height={66} />
            </span>
            <span className={c.pageName}>{pageLabel(project, p)}</span>
            {p === page && <small>今のページ</small>}
          </button>
        ))}
      </div>
      <form className={c.make} onSubmit={(e) => { e.preventDefault(); make(); }}>
        <span>開きたいページが、まだないとき</span>
        <span className={c.put}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="例：お問い合わせ" aria-label="新しいページの名前" />
          <button type="submit" disabled={!name.trim()}>
            作ってつなぐ
          </button>
        </span>
      </form>
    </>
  );
}

function Places({ node, now, done }: { node: HNode; now: string | null; done(to: PressTo): string | null }) {
  const page = useStudio((s) => s.page);
  const src = useStudio((s) => s.project!.files[page]);
  const list = placesOf(src, docOf(src)).filter((x) => x.path !== node.path);
  const here = (p: string) => node.path.startsWith(`${p}.`);
  return (
    <div className={c.places}>
      <button type="button" aria-pressed={now === '#top'} onClick={() => done({ kind: 'top' })} title="ページのいちばん上：長いページの下から、最初に戻るときに使います">
        ↑ ページのいちばん上
      </button>
      {list.map((x) => (
        <button key={x.path} type="button" aria-pressed={now !== null && x.id === now} onClick={() => done({ kind: 'place', path: x.path })} title={`${x.label}：押したら、ここまで動くようにします`}>
          {x.label}
          {here(x.path) && <small>（今いる所）</small>}
        </button>
      ))}
    </div>
  );
}

const BOX: Record<'web' | 'mail' | 'tel', { label: string; ph: string; type: string }> = {
  web: { label: 'サイトのアドレス', ph: '例：instagram.com/my-shop', type: 'url' },
  mail: { label: 'メールアドレス', ph: '例：shop@example.com', type: 'email' },
  tel: { label: '電話番号', ph: '例：03-1234-5678', type: 'tel' },
};
function Address({ kind, first, done }: { kind: 'web' | 'mail' | 'tel'; first: string; done(to: PressTo): string | null }) {
  const [v, setV] = useState(first);
  const [why, setWhy] = useState('');
  const w = BOX[kind];
  return (
    <form className={c.make} noValidate onSubmit={(e) => { e.preventDefault(); setWhy(done({ kind, text: v }) ?? ''); }}>
      <span>{w.label}</span>
      <span className={c.put}>
        <input autoFocus inputMode={w.type as 'url'} value={v} onChange={(e) => { setV(e.target.value); setWhy(''); }} placeholder={w.ph} aria-label={w.label} aria-invalid={!!why || undefined} />
        <button type="submit" disabled={!v.trim()}>
          決める
        </button>
      </span>
      {why && <em role="alert">{why}</em>}
      {kind === 'web' && !why && <small>新しいタブで開きます。自分のサイトは開いたままです。</small>}
    </form>
  );
}
