// Webテスト（UF-19）：編集の枠なしで、リンク・動き・アニメーションを確かめる。終わったら編集していた状態に戻る
import { useEffect, useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../doc/assetUrls';
import { renderPage } from '../../doc/render';
import { pageLabel, pageList, resolvePath } from '../../doc/types';
import { DEVICE_LABEL, DEVICE_WIDTH, renderFiles, useStudio, type Device } from '../../store/studio';
import { Icon } from '../common/Fields';
import { ICONS } from '../Shell/icons';
import { jumpInPage } from './inPage';
import p from './Preview.module.css';

export function Preview() {
  const project = useStudio((st) => st.project)!;
  const errors = useStudio((st) => st.errors);
  const good = useStudio((st) => st.good);
  const startPage = useStudio((st) => st.page);
  const [hist, setHist] = useState<{ list: { page: string; hash: string }[]; at: number }>({ list: [{ page: startPage, hash: '' }], at: 0 });
  const [width, setWidth] = useState<number | null>(null);
  const [seq, setSeq] = useState(0);
  const [msg, setMsg] = useState('');
  const [stopped, setStopped] = useState(false);
  const escaped = useRef<number | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const cur = hist.list[hist.at];
  const files = useMemo(() => renderFiles({ ...useStudio.getState(), project, errors, good }), [project, errors, good]);
  const html = useMemo(() => renderPage(files, cur.page, { mode: 'preview', assetUrl: assetUrlFor(project.assets, editScope(project.id)) }).html, [files, cur.page, project.assets, seq]);

  useEffect(() => setStopped(false), [hist.at]);
  const go = (page: string, hash = '') => setHist((h) => ({ list: [...h.list.slice(0, h.at + 1), { page, hash }], at: h.at + 1 }));
  const close = () => useStudio.getState().set({ preview: false });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ページの中の場所へ移る。もう見えている・見つからないときは、何も起きていないように見えないよう知らせる
  const jump = (d: Document, hash: string) => {
    const r = jumpInPage(d, hash);
    setMsg(r === 'missing' ? `移動先（#${hash}）が見つかりません` : r === 'seen' ? '押せています。移動先は、もう画面に見えています' : '');
  };

  // ページの中のリンク：このサイトのページなら切り替え、外のサイト・メール・電話は知らせるだけ
  const onLoad = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    // 念のため：ページの JavaScript などで試す画面がほかのアドレスへ移ったら、元のページに戻す（PageEdit の中に PageEdit を開かない）
    // 戻してもまた移るページは、そこで止める（読み込みを繰り返さない）
    if (!/^about:/i.test(d.URL)) {
      setMsg('このページは、ほかのアドレスへ移ろうとしました。「動きを試す」では開けないため、止めました');
      if (escaped.current === hist.at) setStopped(true);
      else {
        escaped.current = hist.at;
        setSeq((x) => x + 1);
      }
      return;
    }
    if (cur.hash && jumpInPage(d, cur.hash) === 'missing') setMsg(`ページは開きましたが、移動先（#${cur.hash}）が見つかりません`);
    d.addEventListener('keydown', (e) => e.key === 'Escape' && close());
    d.addEventListener('click', (e) => {
      const a = (e.target as Element).closest?.('a[href]');
      if (!a) return;
      const href = a.getAttribute('href')!;
      e.preventDefault();
      if (href === '' || href === '#') return setMsg('まだ動きが決まっていません。編集に戻って選ぶと、右の「押したら、どうする？」で決められます');
      if (href.startsWith('#')) return jump(d, href.slice(1));
      if (/^(mailto|tel):/i.test(href)) return setMsg(`${href.startsWith('mailto') ? 'メール' : '電話'}のリンクです（${href.replace(/^\w+:/, '')}）。「動きを試す」では送りません`);
      if (/^https?:|^\/\//i.test(href)) return setMsg(`外のサイトへのリンクです（${href}）。書き出したサイトでは${a.getAttribute('target') === '_blank' ? '新しいタブで' : ''}開きます`);
      const [path, hash = ''] = href.split('#');
      const target = resolvePath(cur.page, path);
      if (target && project.files[target] !== undefined) {
        if (target === cur.page) return jump(d, hash);
        setMsg('');
        go(target, hash);
      } else setMsg(`移動先のページ（${href}）が見つかりません`);
    });
    d.addEventListener('submit', (e) => {
      e.preventDefault();
      setMsg('フォームの送信です。「動きを試す」では送りません');
    });
  };

  return (
    <div className={p.wrap} role="dialog" aria-label="動きを試す">
      <div className={p.bar}>
        <button type="button" className={p.btn} disabled={hist.at === 0} onClick={() => setHist((h) => ({ ...h, at: h.at - 1 }))} aria-label="戻る">
          <Icon path={ICONS.back2} />
        </button>
        <button type="button" className={p.btn} disabled={hist.at >= hist.list.length - 1} onClick={() => setHist((h) => ({ ...h, at: h.at + 1 }))} aria-label="進む">
          <Icon path={ICONS.forward2} />
        </button>
        <button type="button" className={p.btn} onClick={() => { escaped.current = null; setStopped(false); setSeq((x) => x + 1); }} aria-label="再読み込み">
          <Icon path={ICONS.reload} />
        </button>
        <select className={p.address} value={cur.page} onChange={(e) => go(e.target.value)} aria-label="表示するページ">
          {pageList(project).map((pg) => (
            <option key={pg} value={pg}>
              {pg}（{pageLabel(project, pg)}）
            </option>
          ))}
        </select>
        <div className={p.widths}>
          <button type="button" aria-pressed={width === null} onClick={() => setWidth(null)}>
            画面いっぱい
          </button>
          {(['pc', 'tablet', 'sp'] as Device[]).map((d) => (
            <button key={d} type="button" aria-pressed={width === DEVICE_WIDTH[d]} onClick={() => setWidth(DEVICE_WIDTH[d])}>
              {DEVICE_LABEL[d]}
            </button>
          ))}
        </div>
        <button type="button" className={p.back} onClick={close}>
          編集に戻る（Esc）
        </button>
      </div>
      {msg && (
        <div className={p.msg} role="status">
          {msg}
          <button type="button" onClick={() => setMsg('')} aria-label="閉じる">
            ×
          </button>
        </div>
      )}
      <div className={p.stage}>
        {!stopped && <iframe key={`${seq}-${hist.at}`} ref={frame} className={p.frame} style={width ? { width } : undefined} title="動きを試す" srcDoc={html} onLoad={onLoad} />}
      </div>
    </div>
  );
}
