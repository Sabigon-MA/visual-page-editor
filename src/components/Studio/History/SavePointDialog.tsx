// 地点を保存するダイアログ（はじめての保存では、案の名前も決める）
import { useEffect, useRef, useState } from 'react';
import { isCss, pageLabel, pageList } from '../../../doc/types';
import { DEFAULT_PLAN_NAME, editingPlan, pointsOf } from '../../../history/head';
import { pendingDrafts } from '../../../store/flowView';
import { useHistoryView } from '../../../store/historyView';
import { useStudio } from '../../../store/studio';
import { Icon } from '../../common/Fields';
import { savePoint } from './ops';
import { HICON, longDate, WorkThumb } from './Thumbs';
import s from '../Studio.module.css';
import m from '../Map/Map.module.css';
import h from './History.module.css';

export function SavePointDialog() {
  const project = useStudio((x) => x.project)!;
  const editorPage = useStudio((x) => x.page);
  const head = useHistoryView((x) => x.head);
  const saving = useHistoryView((x) => x.saving);
  const first = !head;
  const pages = pageList(project);
  const count = head ? pointsOf(head, head.editingPlanId).length : 0;
  const [planName, setPlanName] = useState(DEFAULT_PLAN_NAME);
  const [name, setName] = useState(first ? '最初の地点' : `地点 ${count + 1}`);
  const [memo, setMemo] = useState('');
  const [page, setPage] = useState(project.files[editorPage] !== undefined ? editorPage : pages[0] ?? 'index.html');
  const [error, setError] = useState('');
  const [now] = useState(() => Date.now());
  const drafts = pendingDrafts().length;
  const nameRef = useRef<HTMLInputElement>(null);
  const close = () => {
    if (!useHistoryView.getState().saving) useHistoryView.getState().set({ dialog: false });
  };
  useEffect(() => {
    nameRef.current?.select();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        close();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, []);
  const submit = async () => {
    if (!name.trim()) return setError('保存地点の名前を入れてください');
    if (first && !planName.trim()) return setError('案の名前を入れてください');
    setError('');
    const err = await savePoint({ name: name.trim(), memo, page, ...(first ? { planName: planName.trim() } : {}) });
    if (err) setError(err);
    else useHistoryView.getState().set({ dialog: false });
  };
  const css = Object.keys(project.files).filter(isCss).length;
  const assets = Object.keys(project.assets).length;
  return (
    // Editor・Map・History のどこからでも開くので、色の変数（--s-*）を持つ .studio を外側に付ける
    <div className={`${s.studio} ${h.overlay}`} style={{ background: 'rgba(20, 16, 60, 0.32)', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', zIndex: 200 }} onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <form
        className={h.dialog}
        role="dialog"
        aria-modal="true"
        aria-label={first ? '最初の地点を保存' : '地点を保存'}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <h2>{first ? '最初の地点を保存' : '地点を保存'}</h2>
        <p className={h.dialogLead}>{first ? 'この制作物の履歴を始めます。いまの作業を、名前を付けて残します。' : 'いまの作業を、名前を付けて残します。あとで確認できます。'}</p>
        {first && (
          <div className={h.first}>
            <b>はじめての保存です。</b>いまの作業は「{planName.trim() || DEFAULT_PLAN_NAME}」になり、ここから別案を作れるようになります。いまの制作物の中身は変わりません。
          </div>
        )}
        {drafts > 0 && (
          <div className={h.draftNote} role="note">
            Page Flow に、まだ HTML に書き込んでいない href の変更が {drafts} 件あります。この下書きは地点に入りません（入れるときは、先に Page Flow で「適用」してください）。下書きは消えません。
          </div>
        )}
        {first && (
          <label className={m.field}>
            <b style={{ color: 'var(--s-text)' }}>この案の名前</b>
            <input value={planName} onChange={(e) => setPlanName(e.target.value)} maxLength={60} />
          </label>
        )}
        <label className={m.field}>
          <b style={{ color: 'var(--s-text)' }}>保存地点の名前</b>
          <input ref={nameRef} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} data-autofocus />
        </label>
        <label className={m.field}>
          <b style={{ color: 'var(--s-text)' }}>メモ（なくてもかまいません）</b>
          <textarea value={memo} onChange={(e) => setMemo(e.target.value)} placeholder="何を試したか、次に何をするかなど" style={{ minHeight: 56 }} />
        </label>
        <div className={h.summary}>
          <div className={h.thumbBox}>
            <WorkThumb page={page} />
          </div>
          <dl className={m.stats} style={{ flex: 1 }}>
            <dt>保存日時</dt>
            <dd>{longDate(now)}（保存したときの日時）</dd>
            <dt>制作案</dt>
            <dd>{first ? planName.trim() || DEFAULT_PLAN_NAME : editingPlan(head).name}</dd>
            <dt>代表ページ</dt>
            <dd>
              <select value={page} onChange={(e) => setPage(e.target.value)} aria-label="代表ページ">
                {pages.map((p) => (
                  <option key={p} value={p}>
                    {pageLabel(project, p)}
                  </option>
                ))}
              </select>
            </dd>
            <dt>残すもの</dt>
            <dd>
              {pages.length} ページ・CSS {css} 件・素材 {assets} 件・制作物の設定・Map の情報
            </dd>
          </dl>
        </div>
        <div className={h.boxes}>
          <div>
            <b>自動保存</b>作業中の内容を守ります。履歴マップのカードは増えません
          </div>
          <div>
            <b>元に戻す</b>この案の直前の操作を戻します
          </div>
          <div>
            <b>地点を保存</b>名前を付けて、あとで確認できる印を残します
          </div>
        </div>
        {error && (
          <div className={h.error} role="alert">
            {error}
            {/* 容量が足りないとき（6-18）：容量の内訳へ案内する */}
            {error.includes('容量が足りない') && (
              <div style={{ marginTop: 6 }}>
                <button type="button" className={s.btn} onClick={() => useHistoryView.getState().set({ dialog: false, capOpen: true })}>
                  容量の内訳を見る
                </button>
              </div>
            )}
          </div>
        )}
        <div className={h.dialogFoot}>
          <button type="button" className={s.btn} onClick={close} disabled={saving}>
            やめる
          </button>
          <button type="submit" className={`${s.btn} ${s.primary}`} disabled={saving} data-primary>
            <Icon path={HICON.flag} size={13} /> {saving ? '保存しています…' : '保存する'}
          </button>
        </div>
      </form>
    </div>
  );
}
