// 「画面の見方」（UX-03）：押したときだけ、今の画面の上に場所ごとの役割を重ねて見せる。自動では開かない
import { useEffect, useState } from 'react';
import { useStudio } from '../../../store/studio';
import { TERM } from '../words';
import g from './Guide.module.css';

const TEXT: Record<string, [string, string]> = {
  left: ['① 左で足す', `「${TERM.add}」で部品を押してから、ページの置きたい場所をクリック。ページ・${TERM.layers}・${TERM.theme}・${TERM.tray}もここから開きます。`],
  center: ['② まん中で選ぶ', '変えたいものをクリック。ドラッグで動かす、ダブルクリックで文字を書き換える、右クリックでできることを出す。下の帯で、外側のものも選べます。'],
  right: ['③ 右で変える', '選んだものにできることが、ここに出ます。押したときの動き・見た目・文字・色など。'],
  top: ['上：作業の切り替えと保存', `「${TERM.map}」「${TERM.history}」へ移る・${TERM.record}・${TERM.test}・${TERM.exportSite}。変えた内容は自動で保存しています。`],
};

export function Tour() {
  const open = useStudio((s) => s.guideOpen);
  const [rects, setRects] = useState<{ z: string; r: DOMRect }[]>([]);
  const close = () => useStudio.getState().set({ guideOpen: false });
  useEffect(() => {
    if (!open) return;
    const read = () => setRects([...document.querySelectorAll<HTMLElement>('[data-zone]')].filter((e) => e.offsetWidth > 0).map((e) => ({ z: e.dataset.zone!, r: e.getBoundingClientRect() })));
    read();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      close();
    };
    window.addEventListener('resize', read);
    window.addEventListener('keydown', esc, true);
    return () => {
      window.removeEventListener('resize', read);
      window.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  if (!open) return null;
  return (
    <div className={g.tour} role="dialog" aria-modal="true" aria-label="画面の見方" onClick={close}>
      {rects.map(({ z, r }) => {
        const t = TEXT[z];
        if (!t) return null;
        return (
          <div key={z} className={g.tourBox} data-flat={r.height < 120 || undefined} style={{ left: r.left, top: r.top, width: r.width, height: r.height }}>
            <div>
              <b>{t[0]}</b>
              <span>{t[1]}</span>
            </div>
          </div>
        );
      })}
      <button type="button" className={g.tourClose} onClick={close} autoFocus>
        閉じる（Esc）
      </button>
    </div>
  );
}
