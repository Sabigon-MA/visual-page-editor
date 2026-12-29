// 画像を選んだときの「画像」の欄（Style Trace の上）。
// 差し替え・切り抜き・代替テキスト（IM-12）・縦横比（IM-09）・外観（IM-13：角丸・透明度・枠線・影・回転・反転）。
// 値は「共通／この要素だけ」と、選んでいる画面幅の範囲に書く。項目ごとに元に戻せる（IM-14）。
import { useEffect, useRef, useState } from 'react';
import { flipValue, parseFlip, parseRotate, ratioId, RATIOS, SHADOWS } from '../../doc/images';
import { resolvePath } from '../../doc/types';
import type { HNode } from '../../doc/html';
import { useStudio } from '../../store/studio';
import { setAttribute } from './actions';
import { traceOf } from './bridge';
import { setFreeImageRatio } from './Free/freeOps';
import { replaceImage, resettable, resetStyles, setOriginalRatio, setStyleValues } from './imageOps';
import { startCrop } from './ImageTools';
import { setStyleValue } from './styleOps';
import i from './Inspector.module.css';

const BORDERS: { id: string; label: string; value: string | null }[] = [
  { id: 'none', label: 'なし', value: null },
  { id: 'thin', label: '細い', value: '1px solid rgba(0, 0, 0, 0.15)' },
  { id: 'thick', label: '太い', value: '4px solid #ffffff' },
];

export function ImageCard({ path, node, el }: { path: string; node: HNode; el: HTMLImageElement }) {
  const altReview = useStudio((s) => s.altReview);
  const focusAlt = useStudio((s) => s.focusAlt);
  const page = useStudio((s) => s.page);
  const altRef = useRef<HTMLInputElement>(null);
  const [alt, setAlt] = useState<string | null>(null);
  const st = useStudio.getState;
  useEffect(() => setAlt(null), [path]);
  useEffect(() => {
    if (focusAlt) altRef.current?.focus();
  }, [focusAlt]);
  // 追加した直後など、まだ読み込み中の画像は、読み込めたら大きさを表示し直す
  const [, setLoaded] = useState(0);
  const loading = !el.complete || !el.naturalWidth;
  useEffect(() => {
    if (!loading) return;
    const done = () => setLoaded((n) => n + 1);
    el.addEventListener('load', done);
    el.addEventListener('error', done);
    return () => {
      el.removeEventListener('load', done);
      el.removeEventListener('error', done);
    };
  }, [el, loading]);

  const t = traceOf(path, st().styleState);
  const cs = el.ownerDocument.defaultView!.getComputedStyle(el);
  const applied = (p: string) => t?.trace.props.get(p)?.find((d) => d.status === 'applied')?.value ?? '';
  const src = node.attrs.src ?? '';
  const asset = resolvePath(page, src);
  const decorative = node.attrs.alt === '';
  const missing = node.attrs.alt === undefined;
  const r = el.getBoundingClientRect();
  // 比率が決まっていて（auto でない）、はめ込みが「覆う」なら切り抜き中。それ以外は元の比率
  const ratio = cs.objectFit === 'cover' && !/^auto/.test(cs.aspectRatio) ? ratioId(cs.aspectRatio) : 'original';
  const radius = applied('border-radius');
  const opacity = Math.round(parseFloat(cs.opacity) * 100);
  const rotate = parseRotate(applied('rotate'));
  const flip = parseFlip(applied('scale'));
  const shadow = SHADOWS.find((x) => x.value === (applied('box-shadow') || null))?.id ?? (applied('box-shadow') ? 'custom' : 'none');
  const border = BORDERS.find((x) => x.value === (applied('border') || null))?.id ?? (applied('border') ? 'custom' : 'none');

  const commitAlt = () => {
    if (alt === null) return;
    setAttribute(path, 'alt', alt.trim());
    setAlt(null);
    if (altReview === path) st().set({ altReview: null });
  };
  const reset = (props: string[]) => resetStyles(path, props);
  // 「なし」にする：この要素のために書いた値なら消す。共通の定義から来ている値なら、打ち消す値を書く
  const clear = (prop: string, none: string) => (resettable(path, prop) ? reset([prop]) : setStyleValue(path, prop, none));
  const Reset = ({ props }: { props: string[] }) =>
    props.some((p) => resettable(path, p)) ? (
      <button type="button" className={i.imgReset} onClick={() => reset(props)} title="この設定を消して、元の見え方に戻す">
        元に戻す
      </button>
    ) : null;
  const setRatio = (v: string | null) => {
    if (setFreeImageRatio(path, v, `ratio:${Date.now()}`)) return;
    if (!v) return setOriginalRatio(path);
    const heightSet = !!t?.trace.props.get('height')?.some((d) => d.status === 'applied' && d.value !== 'auto');
    const entries: [string, string][] = [['aspect-ratio', v], ['object-fit', 'cover']];
    if (heightSet) entries.push(['height', 'auto']);
    setStyleValues(path, entries);
  };

  return (
    <section className={i.section} aria-label="画像">
      <h3 className={i.sectionTitle}>画像</h3>
      <div className={i.imgHead}>
        <img className={i.imgThumb} src={el.currentSrc || el.src} alt="" />
        <div className={i.imgMeta}>
          <span className={i.mono} title={src}>
            {asset ?? src}
          </span>
          <span className={i.muted}>
            {loading ? (el.complete ? '画像を読み込めません。ファイルの場所を確かめてください' : '画像を読み込み中…') : `元の画像 ${el.naturalWidth}×${el.naturalHeight}・表示 ${Math.round(r.width)}×${Math.round(r.height)}`}
          </span>
          <div className={i.imgBtns}>
            <button type="button" onClick={() => void replaceImage(path)} title="パソコンから別の画像を選んで替える（大きさ・配置・リンクはそのまま）">
              差し替え
            </button>
            <button type="button" onClick={() => startCrop(path)} title="表示する範囲を決める">
              切り抜き
            </button>
          </div>
        </div>
      </div>

      {/* 代替テキスト（IM-12）。同じ画像でも、置いた場所ごとに書く */}
      <div className={i.row}>
        <div className={i.label}>
          <span>代替テキスト</span>
          <span className={i.css}>alt</span>
        </div>
        {altReview === path && !decorative && (
          <p className={i.imgWarn} role="status">
            画像が変わりました。説明が新しい画像に合っているか確かめてください
            <button type="button" onClick={() => st().set({ altReview: null })}>
              このままでよい
            </button>
          </p>
        )}
        {!decorative && (
          <input
            ref={altRef}
            className={i.input}
            value={alt ?? node.attrs.alt ?? ''}
            placeholder="画像の内容を短く（例：窓辺の席でコーヒーを飲む人）"
            onChange={(e) => setAlt(e.target.value)}
            onBlur={commitAlt}
            onKeyDown={(e) => e.key === 'Enter' && (e.currentTarget as HTMLInputElement).blur()}
            aria-label="代替テキスト"
          />
        )}
        {missing && <p className={i.imgWarn}>説明がありません。読み上げや、画像が表示されないときに使われます</p>}
        <label className={i.check}>
          <input
            type="checkbox"
            checked={decorative}
            onChange={(e) => {
              setAttribute(path, 'alt', e.target.checked ? '' : null);
              if (e.target.checked && altReview === path) st().set({ altReview: null });
              if (!e.target.checked) setTimeout(() => altRef.current?.focus(), 50);
            }}
          />
          飾りの画像（説明は不要。alt を空にします）
        </label>
      </div>

      {/* 縦横比（IM-09）：表示枠の比率だけを変え、画像はゆがめずに、はみ出す分を隠す */}
      <div className={i.row}>
        <div className={i.label}>
          <span>縦横比</span>
          <span className={i.css}>aspect-ratio</span>
          <Reset props={['aspect-ratio', 'object-fit', 'object-position']} />
        </div>
        <div className={i.chips}>
          {RATIOS.map((x) => (
            <button key={x.id} type="button" aria-pressed={ratio === x.id} onClick={() => setRatio(x.value)}>
              {x.label}
            </button>
          ))}
        </div>
      </div>

      {/* 外観（IM-13） */}
      <div className={i.row}>
        <div className={i.label}>
          <span>角丸</span>
          <span className={i.css}>border-radius</span>
          <Reset props={['border-radius']} />
        </div>
        <div className={i.imgSlider}>
          <input type="range" min={0} max={Math.max(48, Math.round(Math.min(r.width, r.height) / 2))} value={parseFloat(radius) || 0} onChange={(e) => setStyleValue(path, 'border-radius', `${e.target.value}px`, { key: `radius:${path}` })} aria-label="角丸" />
          <span className={i.mono}>{radius || '0'}</span>
        </div>
      </div>
      <div className={i.row}>
        <div className={i.label}>
          <span>透明度</span>
          <span className={i.css}>opacity</span>
          <Reset props={['opacity']} />
        </div>
        <div className={i.imgSlider}>
          <input type="range" min={0} max={100} value={opacity} onChange={(e) => setStyleValue(path, 'opacity', String(Number(e.target.value) / 100), { key: `opacity:${path}` })} aria-label="透明度" />
          <span className={i.mono}>{opacity}%</span>
        </div>
      </div>
      <div className={i.row}>
        <div className={i.label}>
          <span>枠線</span>
          <span className={i.css}>border</span>
          <Reset props={['border']} />
        </div>
        <div className={i.chips}>
          {BORDERS.map((x) => (
            <button key={x.id} type="button" aria-pressed={border === x.id} onClick={() => (x.value ? setStyleValue(path, 'border', x.value) : clear('border', 'none'))}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      <div className={i.row}>
        <div className={i.label}>
          <span>影</span>
          <span className={i.css}>box-shadow</span>
          <Reset props={['box-shadow']} />
        </div>
        <div className={i.chips}>
          {SHADOWS.map((x) => (
            <button key={x.id} type="button" aria-pressed={shadow === x.id} onClick={() => (x.value ? setStyleValue(path, 'box-shadow', x.value) : clear('box-shadow', 'none'))}>
              {x.label}
            </button>
          ))}
        </div>
      </div>
      <div className={i.row}>
        <div className={i.label}>
          <span>回転・反転</span>
          <span className={i.css}>rotate / scale</span>
          <Reset props={['rotate', 'scale']} />
        </div>
        <div className={i.chips}>
          <button type="button" onClick={() => setStyleValue(path, 'rotate', `${(rotate - 90) % 360}deg`)} title="左に 90° 回す">
            ⟲ 90°
          </button>
          <button type="button" onClick={() => setStyleValue(path, 'rotate', `${(rotate + 90) % 360}deg`)} title="右に 90° 回す">
            ⟳ 90°
          </button>
          <span className={i.mono}>{rotate}°</span>
          <button type="button" aria-pressed={flip.x} onClick={() => { const v = flipValue(!flip.x, flip.y); if (v) setStyleValue(path, 'scale', v); else clear('scale', 'none'); }}>
            左右反転
          </button>
          <button type="button" aria-pressed={flip.y} onClick={() => { const v = flipValue(flip.x, !flip.y); if (v) setStyleValue(path, 'scale', v); else clear('scale', 'none'); }}>
            上下反転
          </button>
        </div>
      </div>
    </section>
  );
}
