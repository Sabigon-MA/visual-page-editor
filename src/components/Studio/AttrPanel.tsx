// 属性（右パネル）：要素の種類・リンク先・画像の説明（代替テキスト）など、HTML の属性を変える。
// 要素を選んでいないときは、ページの設定（タイトル・説明文・ファイル名・読み込む CSS）を出す（ST-01）。
// UX-03：右のパネル「変える」では only で、選んだものに合う設定（移動先・画像の説明・入力欄）だけを出す。
// クラス・ID などのすべての属性は「CSSの設定をすべて見る（コードを書く人向け）」を開いたときに出す
import { useState } from 'react';
import { appendToHead, escapeText, removeRange, renameTag, setAttr, setInner, TAG_LABEL } from '../../doc/html';
import { isCss, pageLabel, pageList, relativePath, resolvePath } from '../../doc/types';
import { docOf, pageDoc, useStudio } from '../../store/studio';
import { canEditPage, renamePage, setAttribute } from './actions';
import { friendly, TERM } from './words';
import i from './Inspector.module.css';

const HEADINGS = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p'];

function Field({ label, value, onCommit, placeholder, mono, hint }: { label: string; value: string; onCommit(v: string): void; placeholder?: string; mono?: boolean; hint?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <label className={i.row}>
      <span className={i.label}>
        {label}
        {hint && <span className={i.css}>{hint}</span>}
      </span>
      <input
        className={i.input}
        style={mono ? { fontFamily: 'DM Mono, ui-monospace, monospace' } : undefined}
        value={draft ?? value}
        placeholder={placeholder}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          if (draft !== null && draft !== value) onCommit(draft);
          setDraft(null);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setDraft(null);
        }}
      />
    </label>
  );
}

// 見出しの大きさ（大見出し・見出し・小見出し・文章を入れ替える）
export function HeadingKind({ path }: { path: string }) {
  const node = useStudio((s) => pageDoc(s)?.byPath.get(path) ?? null);
  if (!node || !HEADINGS.includes(node.tag)) return null;
  const st = useStudio.getState;
  return (
    <select
      className={i.input}
      value={node.tag}
      aria-label="文字の種類"
      title="文字の種類：大見出し・見出し・文章などを入れ替えます。検索や読み上げで、ページの組み立てとして使われます"
      onChange={(e) => {
        if (!canEditPage()) return;
        const s = st();
        s.applyFiles({ [s.page]: renameTag(s.project!.files[s.page], node, e.target.value) }, { origin: 'canvas', select: [path] });
      }}
    >
      {HEADINGS.map((h) => (
        <option key={h} value={h}>
          {TAG_LABEL[h]}
        </option>
      ))}
    </select>
  );
}

export function AttrPanel({ only }: { only?: boolean } = {}) {
  const selected = useStudio((s) => s.selected);
  const project = useStudio((s) => s.project);
  const page = useStudio((s) => s.page);
  const node = useStudio((s) => (s.selected[0] ? pageDoc(s)?.byPath.get(s.selected[0]) ?? null : null));
  if (!project) return null;
  if (!selected.length || !node) return <PageSettings />;
  const path = node.path;
  const set = (name: string, v: string | null) => setAttribute(path, name, v === '' && name !== 'alt' ? null : v);
  const st = useStudio.getState;

  const pages = pageList(project);
  const href = node.attrs.href ?? '';
  const target = resolvePath(page, href.split('#')[0] || page);
  const linkKind = !href ? 'none' : /^https?:/i.test(href) ? 'url' : /^mailto:/i.test(href) ? 'mail' : /^tel:/i.test(href) ? 'tel' : href.startsWith('#') ? 'anchor' : target && pages.includes(target) ? 'page' : 'other';
  const ids = (pageDoc(st())?.all ?? []).filter((n) => n.attrs.id).map((n) => n.attrs.id);

  return (
    <div className={only ? i.bare : i.wrap}>
      {!only && (
        <div className={i.head}>
          <div className={i.target}>
            <span className={i.tag}>{node.tag}</span>
            <span className={i.what}>{friendly(node)}</span>
          </div>
        </div>
      )}
      {node.implied && <p className={i.note}>これはコードには書かれていません（ブラウザが補ったものです）。変えられません。</p>}

      {!only && HEADINGS.includes(node.tag) && (
        <label className={i.row}>
          <span className={i.label}>文字の種類</span>
          <select
            className={i.input}
            value={node.tag}
            onChange={(e) => {
              if (!canEditPage()) return;
              const s = st();
              s.applyFiles({ [s.page]: renameTag(s.project!.files[s.page], node, e.target.value) }, { origin: 'canvas', select: [path] });
            }}
          >
            {HEADINGS.map((h) => (
              <option key={h} value={h}>
                {TAG_LABEL[h]}（{h}）
              </option>
            ))}
          </select>
        </label>
      )}

      {node.tag === 'a' && (
        <section className={i.section}>
          {!only && <h3 className={i.sectionTitle}>押したときの移動先</h3>}
          <label className={i.row}>
            <span className={i.label}>移動先</span>
            <select
              className={i.input}
              value={linkKind === 'page' ? `page:${target}` : linkKind}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('page:')) set('href', relativePath(page, v.slice(5)));
                else if (v === 'url') set('href', 'https://');
                else if (v === 'mail') set('href', 'mailto:');
                else if (v === 'tel') set('href', 'tel:');
                else if (v === 'anchor') set('href', ids[0] ? `#${ids[0]}` : '#');
                else if (v === 'none') set('href', null);
              }}
            >
              <option value="none">（なし）</option>
              <optgroup label="このサイトのページ">
                {pages.map((p) => (
                  <option key={p} value={`page:${p}`}>
                    {only ? pageLabel(project, p) : `${pageLabel(project, p)}（${p}）`}
                  </option>
                ))}
              </optgroup>
              <option value="anchor">このページ内の位置</option>
              <option value="url">Web サイト（URL）</option>
              <option value="mail">メール</option>
              <option value="tel">電話</option>
              {linkKind === 'other' && <option value="other">そのほか（{href}）</option>}
            </select>
          </label>
          {linkKind === 'anchor' && (
            <label className={i.row}>
              <span className={i.label}>位置（id）</span>
              <select className={i.input} value={href.slice(1)} onChange={(e) => set('href', `#${e.target.value}`)}>
                <option value="">ページの先頭</option>
                {ids.map((x) => (
                  <option key={x} value={x}>
                    #{x}
                  </option>
                ))}
              </select>
            </label>
          )}
          {(linkKind === 'url' || linkKind === 'mail' || linkKind === 'tel' || linkKind === 'other') && <Field label="アドレス" value={href} onCommit={(v) => set('href', v)} mono />}
          {linkKind === 'url' && (
            <label className={i.check}>
              <input type="checkbox" checked={node.attrs.target === '_blank'} onChange={(e) => set('target', e.target.checked ? '_blank' : null)} />
              新しいタブで開く
            </label>
          )}
        </section>
      )}

      {node.tag === 'img' && (
        <section className={i.section}>
          {!only && <h3 className={i.sectionTitle}>画像</h3>}
          {!only && <Field label="画像のパス" hint="src" value={node.attrs.src ?? ''} onCommit={(v) => set('src', v)} mono />}
          <label className={i.check}>
            <input type="checkbox" checked={node.attrs.alt === ''} onChange={(e) => setAttribute(path, 'alt', e.target.checked ? '' : '画像の説明')} />
            飾りの画像（説明は読み上げない）
          </label>
          {node.attrs.alt !== '' && <Field label={TERM.alt} hint={only ? '読み上げと、画像が出ないときに使います' : 'alt（代替テキスト）'} value={node.attrs.alt ?? ''} onCommit={(v) => setAttribute(path, 'alt', v)} placeholder="写真の内容を短く" />}
          {node.attrs.alt === undefined && <p className={i.note}>画像の内容を伝える説明がありません。読み上げや、画像が出ないときに使われます。</p>}
        </section>
      )}

      {['input', 'textarea', 'select'].includes(node.tag) && (
        <section className={i.section}>
          {!only && <h3 className={i.sectionTitle}>入力欄</h3>}
          <Field label="送信するときの名前" hint={only ? '受け取るときに、どの欄かを見分ける名前' : 'name'} value={node.attrs.name ?? ''} onCommit={(v) => set('name', v)} mono />
          <Field label="入力の例" hint={only ? '何も入れていないときに、薄く出す文' : 'placeholder'} value={node.attrs.placeholder ?? ''} onCommit={(v) => set('placeholder', v)} />
          <label className={i.check}>
            <input type="checkbox" checked={'required' in node.attrs} onChange={(e) => set('required', e.target.checked ? '' : null)} />
            入力を必須にする
          </label>
        </section>
      )}

      {!only && (
        <>
      <section className={i.section}>
        <h3 className={i.sectionTitle}>名前</h3>
        <Field label="クラス" hint="class（スペースで区切る）" value={node.attrs.class ?? ''} onCommit={(v) => set('class', v.trim().replace(/\s+/g, ' '))} mono />
        <Field label="ID（ページ内リンクの目印）" hint="id" value={node.attrs.id ?? ''} onCommit={(v) => set('id', v.trim())} mono />
        <Field label="読み上げ用の名前" hint="aria-label" value={node.attrs['aria-label'] ?? ''} onCommit={(v) => set('aria-label', v)} />
      </section>

      <section className={i.section}>
        <h3 className={i.sectionTitle}>そのほかの属性</h3>
        {Object.entries(node.attrs)
          .filter(([k]) => !['class', 'id', 'aria-label', 'href', 'target', 'src', 'alt', 'name', 'placeholder', 'required'].includes(k))
          .map(([k, v]) => (
            <Field key={k} label={k} value={v} onCommit={(nv) => set(k, nv)} mono />
          ))}
        <AddAttr onAdd={(k, v) => setAttribute(path, k, v)} />
      </section>
        </>
      )}
    </div>
  );
}

function AddAttr({ onAdd }: { onAdd(k: string, v: string): void }) {
  const [k, setK] = useState('');
  const [v, setV] = useState('');
  return (
    <form
      className={i.addForm}
      onSubmit={(e) => {
        e.preventDefault();
        if (/^[a-zA-Z_:][\w:.-]*$/.test(k.trim())) {
          onAdd(k.trim(), v);
          setK('');
          setV('');
        }
      }}
    >
      <div className={i.addBtns}>
        <input className={i.input} value={k} onChange={(e) => setK(e.target.value)} placeholder="属性の名前" aria-label="属性の名前" />
        <input className={i.input} value={v} onChange={(e) => setV(e.target.value)} placeholder="値" aria-label="属性の値" />
        <button type="submit" style={{ flex: 'none', width: 48 }}>
          追加
        </button>
      </div>
    </form>
  );
}

// ページの設定（要素を選んでいないとき）。言語と読み込む CSS は「コードを書く人向け」を開いたときだけ出す
function PageSettings() {
  const detail = useStudio((s) => s.cssDetail);
  const project = useStudio((s) => s.project)!;
  const page = useStudio((s) => s.page);
  const src = project.files[page];
  const doc = docOf(src);
  const st = useStudio.getState;
  const write = (html: string) => {
    if (!canEditPage()) return;
    st().applyFiles({ [page]: html }, { origin: 'page', key: `page:${page}` });
  };
  const setTitle = (t: string) => {
    if (doc.title) write(src.slice(0, doc.title.innerStart) + escapeText(t) + src.slice(doc.title.innerEnd));
    else write(appendToHead(src, doc, `<title>${escapeText(t)}</title>`));
  };
  const setDesc = (t: string) => {
    if (doc.description) write(t ? setAttr(src, doc.description.node, 'content', t) : removeRange(src, doc.description.node.start, doc.description.node.end));
    else if (t) write(appendToHead(src, doc, `<meta name="description" content="${t.replace(/"/g, '&quot;')}">`));
  };
  const linked = doc.stylesheets.map((l) => ({ ...l, file: resolvePath(page, l.href) }));
  const unlinked = Object.keys(project.files).filter((f) => isCss(f) && !linked.some((l) => l.file === f));
  const htmlNode = doc.all.find((n) => n.tag === 'html');

  return (
    <div className={i.wrap}>
      <Field label="ページのタイトル" hint={detail ? 'title（ブラウザのタブ・検索結果）' : 'タブと検索結果に出る名前'} value={doc.title?.text ?? ''} onCommit={setTitle} />
      <Field label="説明文" hint="検索結果・SNS で共有したとき" value={doc.description?.content ?? ''} onCommit={setDesc} />
      {detail && htmlNode && <Field label="ページの言語" hint="lang" value={htmlNode.attrs.lang ?? ''} onCommit={(v) => write(setAttr(src, htmlNode, 'lang', v || null))} mono />}
      <div className={i.row}>
        <span className={i.label}>ファイル名</span>
        <div className={i.addBtns}>
          <span className={i.input} style={{ display: 'flex', alignItems: 'center', fontFamily: 'DM Mono, monospace' }}>
            {page}
          </span>
          <button type="button" style={{ flex: 'none', width: 64 }} onClick={() => renamePage(page)} disabled={page === 'index.html'} title={page === 'index.html' ? 'index.html は最初に表示されるページなので、名前を変えません' : ''}>
            変える
          </button>
        </div>
      </div>
      {detail && (
      <section className={i.section}>
        <h3 className={i.sectionTitle}>読み込む CSS</h3>
        {linked.map((l) => (
          <div key={l.start} className={i.source}>
            <span className={i.mono}>{l.href}</span>
            {!l.file || project.files[l.file] === undefined ? <span className={i.muted}>見つかりません</span> : null}
            <button type="button" className={i.toCode} onClick={() => write(removeRange(src, l.start, l.end))}>
              外す
            </button>
          </div>
        ))}
        {unlinked.map((f) => (
          <div key={f} className={i.source}>
            <span className={i.mono} style={{ color: 'var(--t-ink-9a96ab)' }}>
              {f}
            </span>
            <button type="button" className={i.toCode} onClick={() => write(appendToHead(src, doc, `<link rel="stylesheet" href="${relativePath(page, f)}">`))}>
              読み込む
            </button>
          </div>
        ))}
      </section>
      )}
      <button type="button" className={i.addBtn} aria-expanded={detail} onClick={() => st().set({ cssDetail: !detail })}>
        {detail ? 'コードを書く人向けの設定を閉じる' : 'ページの言語・読み込む CSS も見る（コードを書く人向け）'}
      </button>
      {doc.body && !doc.body.children.length && (
        <button type="button" className={i.addBtn} onClick={() => write(setInner(src, doc.body!, '\n  <main class="section">\n    <h1>見出し</h1>\n  </main>\n'))}>
          ひな形の中身を入れる
        </button>
      )}
    </div>
  );
}
