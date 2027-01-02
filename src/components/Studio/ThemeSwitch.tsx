// 画面の明るさの切り替え（ホームの「設定」と、制作物の名前のメニュー）
import { setTheme, THEMES, useTheme } from '../../store/theme';
import t from './ThemeSwitch.module.css';

export function ThemeSwitch() {
  const mode = useTheme((s) => s.mode);
  return (
    <div className={t.wrap} role="radiogroup" aria-label="画面の明るさ">
      {THEMES.map((x) => (
        <button key={x.v} type="button" role="radio" aria-checked={mode === x.v} title={x.tip} onClick={() => setTheme(x.v)}>
          {x.label}
        </button>
      ))}
    </div>
  );
}
