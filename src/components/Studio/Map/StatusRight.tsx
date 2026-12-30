// Map の 4 画面の状態の帯（右側）。同期（コードのエラー）・保存の失敗・エラーの数を、今の状態どおりに出す
import type { ReactNode } from 'react';
import { useStudio } from '../../../store/studio';
import s from '../Studio.module.css';

export function StatusRight({ children }: { children?: ReactNode }) {
  const errors = useStudio((x) => x.errors);
  const saveState = useStudio((x) => x.saveState);
  const saveError = useStudio((x) => x.saveError);
  const errCount = Object.values(errors).reduce((a, e) => a + e.length, 0);
  const errFiles = Object.keys(errors).filter((f) => errors[f].length);
  return (
    <span className={s.statusRight}>
      {children}
      {saveState === 'error' ? (
        <span className={s.warnText} title={saveError ? `${saveError.message}\n（${saveError.detail}）` : undefined} role="status">
          ⚠ 保存できていません（上の帯で確かめてください）
        </span>
      ) : saveState === 'saving' ? (
        <span>保存中…</span>
      ) : null}
      {errCount ? (
        <span className={s.warnText} title={`コードにエラーがあるファイル：${errFiles.join('、')}。「サイト全体」は最後に正しかった内容で表示しています`}>
          ⚠ コードのエラーのため、最後に正しかった内容で表示中
        </span>
      ) : (
        <span style={{ display: 'flex', alignItems: 'center', gap: 5 }} title="「サイト全体」の表示は、今の HTML・CSS と一致しています">
          <span className={s.dot} style={{ background: 'var(--s-ok)' }} />
          同期済み
        </span>
      )}
      <span>エラー {errCount}</span>
    </span>
  );
}
