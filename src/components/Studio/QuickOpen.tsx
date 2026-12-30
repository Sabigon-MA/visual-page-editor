// ファイル・レイヤーの一時表示（UI デザイン 04 / ED-02・ED-03）。コードの領域の中だけに出し、キャンバスには重ねない。
// 選ぶと閉じて、編集中のコードに戻る。Esc で選ばずに閉じる。
import { useMemo, useState } from 'react';
import { lineOf } from '../../doc/css';
import { classList, TAG_LABEL } from '../../doc/html';
import { fileList, isCss } from '../../doc/types';
import { pageDoc, useStudio } from '../../store/studio';
import { traceOf } from './bridge';
import c from './Code.module.css';

interface Item {
  kind: 'layer' | 'file';
  key: string;
  main: string;
  sub: string;
  run(): void;
}

export function QuickOpen({ onClose }: { onClose(): void }) {
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const st = useStudio.getState;

  const items = useMemo(() => {
    const s = st();
    const p = s.project!;
    const query = q.trim().toLowerCase();
    const layers: Item[] = [];
    const doc = pageDoc(s);
    for (const n of doc?.all ?? []) {
      if (n.tag === 'body' || n.implied || ['script', 'style', 'template'].includes(n.tag)) continue;
      const cls = classList(n);
      const hay = `${n.tag} ${cls.join(' ')} ${n.attrs.id ?? ''} ${n.text} ${TAG_LABEL[n.tag] ?? ''}`.toLowerCase();
      if (query && !hay.includes(query)) continue;
      const parent = n.parent && n.parent.tag !== 'body' ? `${n.parent.tag}${classList(n.parent)[0] ? `.${classList(n.parent)[0]}` : ''} ›` : '';
      layers.push({
        kind: 'layer', key: n.path, main: `${n.tag}${cls.length ? ` .${cls.join('.')}` : ''}${n.attrs.id ? ` #${n.attrs.id}` : ''}`, sub: parent,
        run: () => {
          const s2 = st();
          s2.select([n.path]);
          // 開いているのが CSS なら、その要素に効いているルールを、HTML なら要素を示す
          if (isCss(s2.activeFile)) {
            const r = traceOf(n.path, s2.styleState)?.trace.rules.find((x) => x.file === s2.activeFile);
            if (r) s2.revealAt(s2.activeFile, r.rule.selStart);
          } else s2.openFile(s2.page, n.start);
        },
      });
      if (layers.length >= 30) break;
    }
    const files: Item[] = [];
    for (const f of fileList(p)) {
      if (!query || f.toLowerCase().includes(query)) files.push({ kind: 'file', key: f, main: f, sub: '', run: () => st().openFile(f) });
    }
    // 中身に含むファイル（.title を含む・13行）
    if (query.length >= 2) {
      for (const f of fileList(p)) {
        const text = p.files[f];
        const i = text.toLowerCase().indexOf(query);
        if (i < 0 || f.toLowerCase().includes(query)) continue;
        files.push({ kind: 'file', key: `${f}@${i}`, main: f, sub: `${q.trim()} を含む · ${lineOf(text, i)}行`, run: () => st().openFile(f, i) });
      }
    }
    return [...layers, ...files.slice(0, 20)];
  }, [q, st]);

  const pick = (it: Item | undefined) => {
    if (!it) return;
    it.run();
    onClose();
  };

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((a) => Math.max(0, a - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      pick(items[active]);
    }
  };

  const layers = items.filter((i) => i.kind === 'layer');
  const files = items.filter((i) => i.kind === 'file');
  const row = (it: Item) => {
    const i = items.indexOf(it);
    return (
      <button key={it.key} type="button" className={c.quickItem} aria-selected={i === active} onMouseEnter={() => setActive(i)} onClick={() => pick(it)}>
        <span className={c.mono}>{it.main}</span>
        {it.sub && <span className={c.dim}>{it.sub}</span>}
        {i === active && <span className={c.enter}>Enter</span>}
      </button>
    );
  };

  return (
    <div className={c.quick} role="dialog" aria-label="ファイル・中身の一覧を探す" onKeyDown={onKey}>
      <div className={c.quickHead}>
        <span aria-hidden>🔍</span>
        <input
          autoFocus
          value={q}
          placeholder="要素名・クラス名・ファイル名で探す"
          onChange={(e) => {
            setQ(e.target.value);
            setActive(0);
          }}
          onBlur={(e) => {
            if (!e.currentTarget.closest('[role=dialog]')?.contains(e.relatedTarget as Node)) onClose();
          }}
        />
        <span className={c.quickHint}>↑↓ 移動 · Enter 開く · Esc 閉じる</span>
      </div>
      <div className={c.quickList}>
        {layers.length > 0 && <div className={c.quickGroup}>中身の一覧</div>}
        {layers.map(row)}
        {files.length > 0 && <div className={c.quickGroup}>ファイル</div>}
        {files.map(row)}
        {!items.length && <div className={c.quickGroup}>見つかりません</div>}
      </div>
    </div>
  );
}
