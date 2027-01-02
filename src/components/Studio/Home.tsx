// ホーム（UI デザイン 01 / UF-01〜03・H-01〜03）。新規作成・最近の制作物・テンプレート・サンプル・活動履歴・設定。
// 背景は、すりガラス越しに図形が下から上へゆっくり昇る（重ならないように列を分ける）。
import { useEffect, useMemo, useState } from 'react';
import { assetUrlFor, homeScope, releaseAssetUrls } from '../../doc/assetUrls';
import { renderPage } from '../../doc/render';
import { blankProject, coffeeProject, newId } from '../../doc/samples';
import { TEMPLATES } from '../../doc/templates';
import { pageList, type DocProject } from '../../doc/types';
import { loadProjectBound } from '../../history/historyDB';
import { DeleteChangedError, deleteProject, getProject, hasHistory, listProjects, loadActivity, logActivity, onStorageBlocked, putProject, readDeleteState, renameProject, type Activity, type DeleteState } from '../../store/docStorage';
import { switchEngine } from './engine';
import { openBackup } from './backupImport';
import { PERSIST_TEXT, usePersist } from './persist';
import { desktop } from '../Shell/fileActions';
import { openTuneFolder } from '../../tune/actions';
import { projectSaves, useStudio } from '../../store/studio';
import { classifySaveError } from '../../store/saveQueue';
import { APP_ICON, ICONS } from '../Shell/icons';
import { Icon } from '../common/Fields';
import { choiceDialog, confirmDialog, promptDialog } from '../Dialog/confirm';
import { HelpBody, Welcome } from './Guide/Help';
import { seenWelcome } from './Guide/lessonSteps';
import h from './Home.module.css';
import { ThemeSwitch } from './ThemeSwitch';

// 以前のエディターの自動保存が、このブラウザに残っているか（読むだけ。変換も削除もしない）
function hasOldWork(): boolean {
  try {
    return !!localStorage.getItem('vpe-project');
  } catch {
    return false;
  }
}

// 以前のエディターに切り替える（選んだことを覚え、次に起動したときも以前のエディターを開く）
export async function openOldEditor() {
  const ok = await confirmDialog({
    title: '以前のエディターを開きます',
    message:
      '以前のエディター（自由に配置するエディター）に切り替えます。次に起動したときも、以前のエディターが開きます。\n' +
      '新しい PageEdit に戻るときは、以前のエディターのスタート画面の「新しい PageEdit に戻る」を押してください。\n\n' +
      '新しい PageEdit で作った制作物は、以前のエディターでは開けません（消えずに、新しい PageEdit に残っています）。',
    ok: '以前のエディターを開く',
  });
  if (ok) switchEngine(false);
}

type View = 'home' | 'projects' | 'templates' | 'samples' | 'help' | 'activity' | 'settings';

const NAV: { id: View; label: string; icon: string }[] = [
  { id: 'home', label: 'ホーム', icon: ICONS.home },
  { id: 'projects', label: '制作物', icon: '<rect x="2" y="2" width="5" height="5" rx="1"/><rect x="9" y="2" width="5" height="5" rx="1"/><rect x="2" y="9" width="5" height="5" rx="1"/><rect x="9" y="9" width="5" height="5" rx="1"/>' },
  { id: 'templates', label: 'テンプレート', icon: '<rect x="2" y="2.5" width="12" height="11" rx="1.2"/><path d="M2 6h12M6 6v7.5"/>' },
  { id: 'samples', label: 'サンプル', icon: ICONS.newFile },
  { id: 'help', label: '使い方', icon: '<circle cx="8" cy="8" r="6"/><path d="M6.2 6.3a1.8 1.8 0 1 1 2.5 1.7c-.5.3-.7.6-.7 1.2M8 11.3v.1"/>' },
  { id: 'activity', label: '活動履歴', icon: '<circle cx="8" cy="8" r="6"/><path d="M8 4.5V8l2.5 1.5"/>' },
];

export function timeAgo(t: number): string {
  const d = Date.now() - t;
  const min = Math.round(d / 60000);
  if (min < 1) return 'たった今';
  if (min < 60) return `${min}分前`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}時間前`;
  const day = Math.floor(d / 86400000);
  if (day === 1) return '昨日';
  if (day < 7) return `${day}日前`;
  const dt = new Date(t);
  return `${dt.getMonth() + 1}月${dt.getDate()}日`;
}

// 制作物の見た目（最初のページを縮めて表示）
function Thumb({ project, width = 1280 }: { project: DocProject; width?: number }) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(240);
  useEffect(() => {
    if (!box) return;
    // 次の描画のときに受け取る（ResizeObserver の中で表示を変えると、ブラウザが警告を出すため）
    let raf = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setW(box.clientWidth));
    });
    ro.observe(box);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [box]);
  const html = useMemo(() => {
    const page = pageList(project)[0];
    return page ? renderPage(project.files, page, { mode: 'thumb', inert: true, assetUrl: assetUrlFor(project.assets, homeScope(project.id)) }).html : '';
  }, [project]);
  const z = w / width;
  return (
    <div className={h.thumb} ref={setBox}>
      <iframe title="" tabIndex={-1} aria-hidden sandbox="allow-same-origin" srcDoc={html} loading="lazy" style={{ width, height: (w * 0.62) / z, transform: `scale(${z})` }} />
    </div>
  );
}

interface Starter {
  id: string;
  name: string;
  desc: string;
  make: () => DocProject;
  look?: DocProject; // 一覧に出す絵のもと
}

export function Home() {
  const [view, setView] = useState<View>('home');
  const [projects, setProjects] = useState<DocProject[] | null>(null);
  const [failed, setFailed] = useState<{ id: string; name: string; reason: string } | null>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<'recent' | 'all'>('recent');
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [sort, setSort] = useState<'updated' | 'name' | 'created'>('updated');
  const [activity, setActivity] = useState<Activity[]>(loadActivity);
  const [loadError, setLoadError] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [oldWork, setOldWork] = useState(hasOldWork);
  const [welcome, setWelcome] = useState(() => !seenWelcome()); // 初めて来た人にだけ、1 回
  useEffect(() => onStorageBlocked(setBlocked), []);

  const reload = () =>
    listProjects().then(
      (list) => {
        // 一覧にもうない制作物（削除したもの）の縮小表示の URL を解放する
        const ids = new Set(list.map((p) => homeScope(p.id)));
        releaseAssetUrls((s) => s.startsWith('home:') && !ids.has(s));
        setProjects(list);
        setActivity(loadActivity());
      },
      (e: unknown) => {
        setProjects([]);
        setLoadError(e instanceof Error ? e.message : String(e));
      },
    );
  useEffect(() => {
    reload();
  }, []);

  const create = async (make: () => DocProject, label: string) => {
    const p = make();
    try {
      await putProject(p);
      logActivity({ kind: 'create', projectId: p.id, name: p.name, detail: label });
      useStudio.getState().openProject(p);
    } catch (e) {
      setLoadError(`作れませんでした：${classifySaveError(e).message}`);
    }
  };

  // 開く（H-03：開けなかったら理由を示し、元の制作物はそのまま）
  const open = async (id: string, name: string) => {
    setFailed(null);
    try {
      // 前に開いていたときの保存が終わってから読む（古い内容を開かない）
      await projectSaves.settled(id);
      // 中身と、それがどの案の作業かを 1 つのトランザクションで読む（ほかのタブの切り替えと食い違わせない）
      const r = await loadProjectBound(id);
      if (!r) throw new Error('ブラウザの中に見つかりませんでした（削除されたか、別のブラウザで作ったものです）');
      const p = r.project;
      if (p.version !== 2 || !p.files) throw new Error('この制作物の形式を読めませんでした');
      useStudio.getState().openProject(p, r.bind);
    } catch (e) {
      setFailed({ id, name, reason: e instanceof Error ? e.message : String(e) });
    }
  };

  const rename = async (p: DocProject) => {
    const name = await promptDialog({ title: '名前を変える', input: { label: '名前', value: p.name } });
    if (!name?.trim()) return;
    try {
      // 同じ制作物の保存と順番に。一覧を読んだあとに保存された内容を消さないよう、最新を読み直して名前だけ変える（1 つのトランザクション）
      await projectSaves.serialize(p.id, () => renameProject(p.id, name.trim()));
      logActivity({ kind: 'rename', projectId: p.id, name: name.trim() });
    } catch (e) {
      setLoadError(`名前を変えられませんでした：${classifySaveError(e).message}`);
    }
    reload();
  };
  const duplicate = async (p: DocProject) => {
    // 保存地点がある制作物は、複製されるのがいまの作業だけであることを先に伝える（J-04）
    if (await hasHistory(p.id).catch(() => false)) {
      const ok = await confirmDialog({
        title: `「${p.name}」を複製します`,
        message: '複製されるのは、編集中の案のいまの作業だけです。記録とほかの制作案は複製されません（元の制作物の履歴はそのまま残ります）。',
        ok: '複製する',
      });
      if (!ok) return;
    }
    try {
      await projectSaves.settled(p.id);
      const cur = (await getProject(p.id)) ?? p;
      const copy: DocProject = { ...cur, id: newId(), name: `${cur.name} のコピー`, meta: { ...cur.meta, createdAt: Date.now(), updatedAt: Date.now() } };
      await putProject(copy);
      logActivity({ kind: 'duplicate', projectId: copy.id, name: copy.name });
    } catch (e) {
      setLoadError(`複製できませんでした：${classifySaveError(e).message}`);
    }
    reload();
  };
  const remove = async (p: DocProject, note = '') => {
    // 確認画面を開いたときの状態を覚え、削除の中で最新と比べる（確認のあいだに地点が保存された・制作物が変わったら消さない）
    let seen: DeleteState;
    try {
      seen = await readDeleteState(p.id);
    } catch (e) {
      setLoadError(`削除できませんでした。履歴があるかを確かめられなかったためです（${classifySaveError(e).message}）。もう一度お試しください`);
      return;
    }
    if (!seen.exists) {
      setLoadError(`「${p.name}」は、ほかのタブ（または画面）ですでに削除されています`);
      reload();
      return;
    }
    const c = await choiceDialog({
      title: `「${p.name}」を削除しますか？`,
      message: `${note}ブラウザの中から削除します。元に戻せません。必要なら先に書き出してください。${seen.history ? '\nこの制作物の記録と制作案（履歴）もすべて削除されます。' : ''}`,
      ok: '削除',
      danger: true,
    });
    if (c !== 'ok') return;
    try {
      // 制作物と履歴を 1 つのトランザクションで消す（途中で止まっても、片方だけが残らない）
      await projectSaves.serialize(p.id, () => deleteProject(p.id, seen));
    } catch (e) {
      if (e instanceof DeleteChangedError) {
        reload();
        if (!e.latest.exists) return void setLoadError(`「${p.name}」は、ほかのタブ（または画面）ですでに削除されています`);
        // 最新の状態で、もう一度確かめる
        return void remove(p, `確認しているあいだに、ほかのタブ（または画面）でこの制作物${e.latest.history && !seen.history ? 'に記録が作られました' : 'か履歴が変わりました'}。まだ削除していません。最新の状態で、もう一度確かめてください。\n\n`);
      }
      setLoadError(`削除できませんでした：${classifySaveError(e).message}`);
      reload();
      return;
    }
    logActivity({ kind: 'delete', projectId: p.id, name: p.name });
    reload();
  };

  // 一覧の絵は、本物のテンプレートを縮めて見せる（選ぶと、新しく作り直したものを開く）
  const starterList = useMemo<Starter[]>(() => [{ id: 'blank', name: '白紙', desc: '何もない所から作る', make: () => blankProject() }, ...TEMPLATES.map((t) => ({ ...t, look: t.make() }))], []);
  const sample = useMemo<Starter>(() => ({ id: 'coffee', name: 'KOMOREBI COFFEE', desc: 'コードで書いたお店のサイト', make: coffeeProject, look: coffeeProject() }), []);
  const q = query.trim().toLowerCase();
  const list = (projects ?? [])
    .filter((p) => !q || p.name.toLowerCase().includes(q))
    .sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, 'ja') : sort === 'created' ? b.meta.createdAt - a.meta.createdAt : b.meta.updatedAt - a.meta.updatedAt));
  const shown = view === 'home' && filter === 'recent' && !q ? list.slice(0, 8) : list;
  const starters = starterList.filter((x) => !q || `${x.name} ${x.desc}`.toLowerCase().includes(q));

  const projectGrid = (
    <>
      {failed && (
        <div className={h.failed} role="alert">
          <b>「{failed.name}」を開けませんでした。</b> {failed.reason}
          <div className={h.failedBtns}>
            <button type="button" onClick={() => open(failed.id, failed.name)}>
              もう一度試す
            </button>
            <button type="button" onClick={() => setFailed(null)}>
              一覧に戻る
            </button>
          </div>
        </div>
      )}
      {projects === null ? (
        <p className={h.muted}>読み込み中…</p>
      ) : !list.length ? (
        <div className={h.emptyState}>
          <p>{q ? `「${query}」に合う制作物はありません。` : 'まだ制作物はありません。上のテンプレートを選ぶか、白紙から始めてみましょう。'}</p>
          {!q && (
            <div className={h.failedBtns}>
              <button type="button" onClick={() => create(() => blankProject(), '白紙')}>
                白紙から作る
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className={layout === 'grid' ? h.grid : h.list}>
          {shown.map((p) => (
            <div key={p.id} className={h.card} role="button" tabIndex={0} onClick={() => open(p.id, p.name)} onKeyDown={(e) => e.key === 'Enter' && open(p.id, p.name)}>
              {layout === 'grid' && <Thumb project={p} />}
              <div className={h.cardInfo}>
                <b>{p.name}</b>
                <span>{timeAgo(p.meta.updatedAt)}</span>
                {layout === 'list' && <span>{pageList(p).length}ページ</span>}
              </div>
              <div className={h.cardMenu} onClick={(e) => e.stopPropagation()}>
                <button type="button" onClick={() => rename(p)}>
                  名前
                </button>
                <button type="button" onClick={() => duplicate(p)}>
                  複製
                </button>
                <button type="button" onClick={() => remove(p)}>
                  削除
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );

  const starterRow = (items: Starter[]) => (
    <div className={h.starters}>
      {items.map((x) => (
        <button key={x.id} type="button" className={h.starter} onClick={() => create(x.make, x.name)}>
          {x.look ? (
            <Thumb project={x.look} />
          ) : (
            <div className={h.art} data-blank>
              <span>＋</span>
            </div>
          )}
          <span>{x.name}</span>
          <small>{x.desc}</small>
        </button>
      ))}
    </div>
  );

  return (
    <div className={h.home}>
      {welcome && projects?.length === 0 && !oldWork && <Welcome close={() => setWelcome(false)} />}
      <nav className={h.nav} aria-label="ホームのメニュー">
        <div className={h.brand}>
          <img src={APP_ICON} alt="" />
          PageEdit
        </div>
        <button type="button" className={h.newBtn} onClick={() => create(() => blankProject(), '白紙')}>
          ＋ 新規作成
        </button>
        <button type="button" className={h.navBtn} onClick={() => void openBackup()} title="続きを編集するためのZIPを読み込んで、新しい制作物として続きを編集します">
          <Icon path={ICONS.open} size={16} />
          バックアップから開く
        </button>
        {NAV.map((n) => (
          <button key={n.id} type="button" className={h.navBtn} aria-pressed={view === n.id} onClick={() => setView(n.id)}>
            <Icon path={n.icon} size={16} />
            {n.label}
          </button>
        ))}
        <div style={{ flex: 1 }} />
        {desktop && (
          <button type="button" className={h.navBtn} onClick={() => void openTuneFolder()} title="Vite + React のプロジェクトをそのまま動かして、色・文字・余白だけを変えます。変更は CSS にだけ書くので、送信やデータの取得などの動きは変わりません">
            <Icon path={ICONS.palette} size={16} />
            見た目の調整
          </button>
        )}
        <button type="button" className={h.navBtn} aria-pressed={view === 'settings'} onClick={() => setView('settings')}>
          <Icon path={ICONS.gear} size={16} />
          設定
        </button>
      </nav>
      <main className={h.main}>
        <div className={h.hero}>
          {/* すりガラス越しに、図形が下から上へ昇る。横には重ならないよう等間隔に置き、図形そのものをぼかす */}
          <div className={h.shapes} aria-hidden>
            {SHAPES.map((c, n) => (
              <span key={n} style={{ background: c, left: `${1 + n * 16.6}%`, animationDelay: `${-[0, 9, 4, 13, 2, 7][n] * 1.3}s`, animationDuration: `${19 + (n % 3) * 3}s`, ['--rest' as string]: `${[30, 90, 10, 70, 40, 100][n]}px` }} />
            ))}
          </div>
          <div className={h.glass} />
          <h1 className={h.title}>PageEdit</h1>
          <label className={h.searchBox}>
            <Icon path={ICONS.search} size={16} />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="制作物・テンプレートを検索" aria-label="制作物・テンプレートを検索" />
          </label>
        </div>
        <div className={h.content}>
          {blocked && (
            <div className={h.failed} role="alert">
              ほかのタブで、以前の PageEdit が開いたままです。保存の仕組みを新しくするため、ほかのタブを閉じてください（閉じると自動で続きます。制作物は消えません）。
            </div>
          )}
          {loadError && <div className={h.failed}>{loadError}</div>}
          {oldWork && view === 'home' && (
            <div className={h.notice} role="note">
              <b>以前のエディターの作業が、このブラウザに残っています。</b>
              以前のエディターを開くと、そのまま続きを編集できます。新しい PageEdit に自動で変換したり、消したりはしません。
              <div className={h.failedBtns}>
                <button type="button" onClick={() => void openOldEditor()}>
                  以前のエディターを開く
                </button>
                <button type="button" onClick={() => setOldWork(false)}>
                  閉じる
                </button>
              </div>
            </div>
          )}
          {view === 'home' && (
            <>
              <h2 className={h.h2}>新規作成</h2>
              {starterRow(starters)}
              <div className={h.sectionHead}>
                <h2 className={h.h2}>最近の制作物</h2>
                <div className={h.chips}>
                  <button type="button" aria-pressed={filter === 'recent'} onClick={() => setFilter('recent')}>
                    最近
                  </button>
                  <button type="button" aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                    すべて
                  </button>
                </div>
                <Controls sort={sort} setSort={setSort} layout={layout} setLayout={setLayout} />
              </div>
              {projectGrid}
            </>
          )}
          {view === 'projects' && (
            <>
              <div className={h.sectionHead}>
                <h2 className={h.h2}>制作物（{list.length}）</h2>
                <Controls sort={sort} setSort={setSort} layout={layout} setLayout={setLayout} />
              </div>
              {projectGrid}
            </>
          )}
          {view === 'templates' && (
            <>
              <h2 className={h.h2}>テンプレート</h2>
              <p className={h.muted}>近いものを選んで、文字と画像を自分のものに変えるだけで始められます。</p>
              {starterRow(starters)}
            </>
          )}
          {view === 'samples' && (
            <>
              <h2 className={h.h2}>サンプル</h2>
              <p className={h.muted}>コードで書いたサイトの例です。HTML と CSS の中身を見たいときに開きます。自分の制作物としてコピーされるので、自由に試せます。</p>
              {starterRow([sample])}
            </>
          )}
          {view === 'help' && (
            <>
              <h2 className={h.h2}>使い方</h2>
              <HelpBody />
            </>
          )}
          {view === 'activity' && (
            <>
              <h2 className={h.h2}>活動履歴</h2>
              {!activity.length && <p className={h.muted}>まだ記録はありません。制作物を作ったり開いたりすると、ここに並びます。</p>}
              <ul className={h.activity}>
                {activity.map((a, n) => {
                  const exists = projects?.some((p) => p.id === a.projectId);
                  return (
                    <li key={n}>
                      <span className={h.when}>{timeAgo(a.t)}</span>
                      <span>{{ create: '作成', open: '開いた', export: '書き出し', delete: '削除', rename: '名前を変更', duplicate: '複製' }[a.kind]}</span>
                      {exists ? (
                        <button type="button" onClick={() => open(a.projectId, a.name)}>
                          {a.name}
                        </button>
                      ) : (
                        <span className={h.muted}>{a.name}</span>
                      )}
                      {a.detail && <span className={h.muted}>{activityWord(a.detail)}</span>}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {view === 'settings' && <Settings />}
        </div>
      </main>
    </div>
  );
}

// 背景の図形の色（UI 設計書 p.2：紫・橙・緑・桃・緑・橙）
// 最近の活動の補足：保存されている言葉（前の呼び方）を、今の呼び方で見せる（記録の中身は変えない。UX-03）
const ACTIVITY_WORD: [RegExp, string][] = [
  [/^サイト一式（zip）/, '完成サイトのZIP'],
  [/^編集用バックアップ（zip）/, '続きを編集するためのZIP'],
  [/^控え（zip）/, 'バックアップ'],
  [/^編集用バックアップから/, 'バックアップから'],
];
const activityWord = (detail: string) => ACTIVITY_WORD.reduce((t, [re, to]) => t.replace(re, to), detail);

const SHAPES = ['#8b7cf6', '#f6ad55', '#68d391', '#f687b3', '#5fc4a0', '#f6ad55'];

function Controls({ sort, setSort, layout, setLayout }: { sort: string; setSort(v: 'updated' | 'name' | 'created'): void; layout: string; setLayout(v: 'grid' | 'list'): void }) {
  return (
    <div className={h.controls}>
      <select value={sort} onChange={(e) => setSort(e.target.value as 'updated')} aria-label="並べ方">
        <option value="updated">更新日順</option>
        <option value="created">作成日順</option>
        <option value="name">名前順</option>
      </select>
      <div className={h.chips}>
        <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')} aria-label="カードで表示">
          ▦
        </button>
        <button type="button" aria-pressed={layout === 'list'} onClick={() => setLayout('list')} aria-label="一覧で表示">
          ☰
        </button>
      </div>
    </div>
  );
}

function Settings() {
  const codeFocus = useStudio((s) => s.codeFocus);
  const persist = usePersist((s) => s.state);
  return (
    <>
      <h2 className={h.h2}>設定</h2>
      <section className={h.settings}>
        <h3>画面の明るさ</h3>
        <ThemeSwitch />
        <p>PageEdit の画面だけが変わります。作っているページの色は変わりません。</p>
        <h3>編集</h3>
        <label>
          <input type="checkbox" checked={codeFocus} onChange={(e) => useStudio.getState().setLayout({ codeFocus: e.target.checked })} />
          Code Focus：選択部分のコードを強調（コードのカーソル位置に対応する要素を、画面で琥珀色に示す）
        </label>
        <h3>保存</h3>
        <p>制作物は、このブラウザの中に自動で保存します。ブラウザのデータを消すと消えることがあるので、大切なものは制作物の名前のメニューの「続きを編集するためのZIP」で手元に残してください。ホームの「バックアップから開く」で、新しい制作物として続きを編集できます。</p>
        {PERSIST_TEXT[persist] && <p>{PERSIST_TEXT[persist]}</p>}
        <h3>以前のエディター</h3>
        <p>これまでの PageEdit（自由に配置するエディター）を開けます。以前のエディターで作ったプロジェクト（.vpe）は、そちらで開いてください。新しい PageEdit で作った制作物は、以前のエディターでは開けません。</p>
        <button type="button" onClick={() => void openOldEditor()}>
          以前のエディターを開く
        </button>
      </section>
    </>
  );
}
