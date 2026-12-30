// 遷移テスト：訪問者として、はじめのページからリンクを押して移動してみる（今の HTML の href を使う）。
// 未接続・リンク切れ・JavaScript のリンクを見つけたら問題の一覧に入れ、「このリンクを直す」でテストを止めて直せる。
// テスト中の移動は編集の履歴に入れず、保存もしない。終えたら、テストの前の見方・選択・表示位置に戻る
import { useMemo, useRef, useState } from 'react';
import { assetUrlFor, editScope } from '../../../doc/assetUrls';
import { classify } from '../../../doc/links';
import { renderPage } from '../../../doc/render';
import { pageList } from '../../../doc/types';
import { useFlowView, type FlowTestState } from '../../../store/flowView';
import { DEVICE_LABEL, DEVICE_WIDTH, docOf, useStudio, type Device } from '../../../store/studio';
import { ICONS } from '../../Shell/icons';
import { Icon } from '../../common/Fields';
import { revealPage, selectLink } from './flowOps';
import type { FlowModel } from './flowModel';
import { jumpInPage } from '../inPage';
import s from '../Studio.module.css';
import f from './Flow.module.css';

const fv = () => useFlowView.getState();

export function startTest(model: FlowModel, page?: string) {
  const v = fv();
  const sel = v.sel ? model.byId.get(v.sel) : null;
  const pages = pageList(model.base.project);
  const start = page ?? (sel?.file || (v.page && model.base.project.files[v.page] !== undefined ? v.page : null) || (pages.includes('index.html') ? 'index.html' : pages[0]));
  if (!start) return;
  fv().set({ connecting: null, picker: null, test: { list: [{ page: start, hash: '' }], at: 0, problems: [], paused: false, width: null, before: { mode: v.mode, sel: v.sel, page: v.page, view: v.view } } });
}

export function endTest() {
  const t = fv().test;
  if (!t) return;
  fv().set({ test: null });
  fv().patch({ ...t.before });
}

export function resumeTest() {
  const t = fv().test;
  if (t) fv().set({ test: { ...t, paused: false } });
}

export function FlowTest({ model }: { model: FlowModel }) {
  const test = useFlowView((x) => x.test);
  if (!test || test.paused) return null;
  return <TestView model={model} test={test} />;
}

function TestView({ model, test }: { model: FlowModel; test: FlowTestState }) {
  const project = useStudio((x) => x.project)!;
  const frame = useRef<HTMLIFrameElement>(null);
  const [msg, setMsg] = useState('');
  const [seq, setSeq] = useState(0);
  const cur = test.list[test.at];
  const html = useMemo(() => (cur.missing ? '' : renderPage(model.files, cur.page, { mode: 'preview', annotate: true, assetUrl: assetUrlFor(project.assets, editScope(project.id)) }).html), [model.files, cur.page, cur.missing, project.assets, seq]);
  const put = (t: FlowTestState) => fv().set({ test: t });
  const go = (page: string, hash = '', missing?: string) => put({ ...test, list: [...test.list.slice(0, test.at + 1), { page, hash, missing }], at: test.at + 1 });
  const problem = (linkId: string | null, text: string, note: string) => {
    const key = `${cur.page}|${linkId ?? text}`;
    if (test.problems.some((p) => p.key === key)) return test.problems;
    return [...test.problems, { key, text, page: cur.page, note, linkId }];
  };
  const ref = useRef({ test, go, problem, cur });
  ref.current = { test, go, problem, cur };

  const onLoad = () => {
    const d = frame.current?.contentDocument;
    if (!d) return;
    if (cur.hash) jumpInPage(d, cur.hash);
    d.addEventListener('keydown', (e) => e.key === 'Escape' && endTest());
    d.addEventListener(
      'click',
      (e) => {
        const r = ref.current;
        const el = (e.target as Element).closest?.('a, [onclick]');
        if (!el) return;
        const path = el.getAttribute('data-pe');
        const item = (model.byFile.get(r.cur.page) ?? []).find((l) => l.path === path) ?? null;
        const text = item?.text ?? (el.textContent ?? '').trim().slice(0, 30);
        const isA = el.tagName === 'A';
        const href = isA ? el.getAttribute('href') : null;
        // JavaScript で動くもの：テストでは動かさない
        if (!isA || (item && item.kind === 'script') || /^javascript:/i.test(href ?? '')) {
          e.preventDefault();
          e.stopPropagation();
          setMsg(`「${text}」は JavaScript で動くリンクです。遷移テストでは動かしません（要確認）`);
          put({ ...r.test, problems: r.problem(item?.id ?? null, text, 'JavaScript で動くリンク（要確認）') });
          return;
        }
        if (href === null || href.trim() === '#') {
          e.preventDefault();
          setMsg(`「${text}」はまだ行き先がありません（未接続）`);
          put({ ...r.test, problems: r.problem(item?.id ?? null, text, model.tentOf.has(item?.id ?? '') ? '構想への仮接続だけ（HTML には行き先がない）' : href === null ? '未接続（href がない）' : '行き先がまだ決まっていない') });
          return;
        }
        if (href.startsWith('#') && href.length > 1) {
          e.preventDefault();
          const moved = jumpInPage(d, href.slice(1));
          if (moved === 'missing') {
            setMsg(`このページに ${href} の場所がありません（リンク切れ）`);
            put({ ...r.test, problems: r.problem(item?.id ?? null, text, `${href} の場所がない`) });
          } else setMsg(moved === 'seen' ? '移動先は、もう画面に見えています' : '');
          return;
        }
        e.preventDefault();
        const c = classify(r.cur.page, href, project.files, docOf, project.assets);
        if (c.kind === 'external' || c.kind === 'mail') return setMsg(`${c.note}（${href}）。遷移テストでは開きません`);
        if (c.kind === 'empty') return setMsg('href="" のリンクです（今のページを開き直します）');
        if (c.kind === 'page' && c.status === 'ok' && c.to) {
          setMsg('');
          return r.go(c.to, c.hash);
        }
        if (c.kind === 'file' && c.status === 'ok') return setMsg(`${c.note}。遷移テストではファイルは開きません`);
        // ページはあるが # の場所がない：ページは開いて、問題に入れる
        if (c.kind === 'page' && c.to && project.files[c.to] !== undefined) {
          setMsg(`${c.note}（ページは開きます。場所へは移動しません）`);
          put({ ...r.test, list: [...r.test.list.slice(0, r.test.at + 1), { page: c.to, hash: '' }], at: r.test.at + 1, problems: r.problem(item?.id ?? null, text, c.note) });
          return;
        }
        // リンク切れ：404 を出して、問題に入れる
        setMsg('');
        put({ ...r.test, list: [...r.test.list.slice(0, r.test.at + 1), { page: c.to ?? href, hash: '', missing: c.note }], at: r.test.at + 1, problems: r.problem(item?.id ?? null, text, c.note) });
      },
      true,
    );
    d.addEventListener('submit', (e) => {
      e.preventDefault();
      setMsg('フォームの送信です。遷移テストでは送りません');
    });
  };

  const fix = async (linkId: string | null) => {
    if (!linkId) return;
    put({ ...test, paused: true });
    if (await selectLink(model, linkId, { mode: 'graph' })) {
      const l = model.byId.get(linkId);
      fv().patch({ code: true });
      if (l) revealPage(l.file);
    }
  };
  const device: Device = test.width === DEVICE_WIDTH.sp ? 'sp' : test.width === DEVICE_WIDTH.tablet ? 'tablet' : 'pc';
  const name = (p: string) => model.base.byKey.get(p)?.name ?? p;
  return (
    <div className={f.test} role="dialog" aria-label="遷移テスト">
      <div className={f.testBar}>
        <b>遷移テスト</b>
        <button type="button" className={s.iconBtn} disabled={test.at === 0} onClick={() => put({ ...test, at: test.at - 1 })} aria-label="戻る" title="戻る">
          <Icon path={ICONS.back2} />
        </button>
        <button type="button" className={s.iconBtn} disabled={test.at >= test.list.length - 1} onClick={() => put({ ...test, at: test.at + 1 })} aria-label="進む" title="進む">
          <Icon path={ICONS.forward2} />
        </button>
        <button type="button" className={s.iconBtn} onClick={() => setSeq((x) => x + 1)} aria-label="再読み込み" title="再読み込み">
          <Icon path={ICONS.reload} />
        </button>
        <label style={{ fontSize: 12, display: 'flex', alignItems: 'center', gap: 4 }}>
          はじめのページ
          <select value={test.list[0].page} onChange={(e) => put({ ...test, list: [{ page: e.target.value, hash: '' }], at: 0 })} style={{ height: 28, borderRadius: 6 }}>
            {pageList(project).map((p) => (
              <option key={p} value={p}>
                {name(p)}（{p}）
              </option>
            ))}
          </select>
        </label>
        <div className={f.trail} title="たどった道">
          {test.list.slice(0, test.at + 1).map((x, i) => (
            <span key={i}>
              {i > 0 && ' → '}
              {i === test.at ? <b>{x.missing ? `⚠ ${x.page}` : name(x.page)}</b> : x.missing ? `⚠ ${x.page}` : name(x.page)}
            </span>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 2 }} role="group" aria-label="画面の幅">
          {(['pc', 'tablet', 'sp'] as Device[]).map((dv) => (
            <button key={dv} type="button" className={s.btn} aria-pressed={device === dv} onClick={() => put({ ...test, width: dv === 'pc' ? null : DEVICE_WIDTH[dv] })}>
              {DEVICE_LABEL[dv]}
            </button>
          ))}
        </div>
        <button type="button" className={`${s.btn} ${s.primary}`} onClick={endTest} title="テストを終えて、前の見方に戻る（Esc）">
          テストを終える
        </button>
      </div>
      <div className={f.testBody}>
        <div className={f.testView}>
          {msg && (
            <div className={f.testMsg} role="status">
              {msg}
              <button type="button" className={s.btn} onClick={() => setMsg('')}>
                閉じる
              </button>
            </div>
          )}
          {cur.missing ? (
            <div className={f.missing}>
              <div>
                <b>404</b>
                ページが見つかりません：{cur.page}
                <div style={{ marginTop: 6, fontSize: 12 }}>{cur.missing}</div>
              </div>
            </div>
          ) : (
            <iframe ref={frame} key={`${test.at}-${seq}`} title={`遷移テスト：${cur.page}`} srcDoc={html} onLoad={onLoad} sandbox="allow-same-origin allow-scripts allow-forms" style={{ width: test.width ?? '100%', flex: 1 }} />
          )}
        </div>
        <aside className={f.problems} aria-label="見つかった問題">
          <b>見つかった問題 {test.problems.length}</b>
          {!test.problems.length && <span style={{ color: 'var(--s-text3)' }}>まだありません。リンクを押して進んでみてください</span>}
          {test.problems.map((p) => {
            const l = p.linkId ? model.byId.get(p.linkId) : null;
            const fixed = !!l && (l.status === 'ok' || model.tentOf.has(l.id)) && !/JavaScript/.test(p.note);
            return (
              <div key={p.key} className={`${f.problem} ${fixed ? f.fixed : ''}`}>
                <div>
                  <b>{name(p.page)}</b>「{p.text}」
                </div>
                <div style={{ color: fixed ? 'var(--s-ok)' : 'var(--s-text2)' }}>{fixed ? `✓ 修正済み（→ ${l!.href}）` : p.note}</div>
                {!fixed && p.linkId && (
                  <button type="button" className={s.btn} onClick={() => void fix(p.linkId)}>
                    このリンクを直す
                  </button>
                )}
              </div>
            );
          })}
          <div style={{ color: 'var(--s-text3)', fontSize: 11.5 }}>テスト中の移動は、元に戻すの履歴に入りません。外のサイト・メールは開きません。</div>
        </aside>
      </div>
    </div>
  );
}
