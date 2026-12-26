// Design History（保存地点・制作案）の保存データの型（設計：DesignHistory-Architecture/保存データ構造.md）。
// projects の記録（DocProject version 2）は変えない。いつも「編集中の案のいまの作業」を表す。
// 履歴は同じ IndexedDB の histories・points・works・blobs に置く。

export const HISTORY_FORMAT = 'pageedit-history';
export const HISTORY_VERSION = 1;

export type PlanId = string; // 'pl_…'
export type PointId = string; // 'pt_…'
export type AssetHash = string; // 'sha256-' + 16 進 64 桁（data URL の文字列の SHA-256）

// 制作物ごとに 1 つ。地点の中身は持たない（履歴マップ・一覧はこれだけで描ける）
export interface HistoryHead {
  format: typeof HISTORY_FORMAT;
  v: number;
  projectId: string;
  rev: number; // 書き換えるたびに +1（トランザクションの中で確かめ、ほかの画面の書き換えと混ぜない）
  mainPlanId: PlanId;
  editingPlanId: PlanId; // projects の記録は、この案のいまの作業
  workEpoch: number; // いまの作業の回。案の切り替え・復元のたびに +1（日時は使わない）
  plans: PlanInfo[];
  points: PointInfo[];
  createdAt: number;
  [extra: string]: unknown; // 新しい版の項目は消さずに残す
}

// このタブ（編集の回）の中身が、どの案のどの回の作業か（保存しない。画面の中だけで持つ）。
// planId が null：開いたときに履歴がなかった（workEpoch が 1 のままなら、編集中の案＝最初の案のもの）
export interface PlanBind {
  planId: PlanId | null;
  epoch: number;
}
export const UNBOUND: PlanBind = { planId: null, epoch: 0 };

export interface PlanInfo {
  id: PlanId;
  name: string;
  memo: string;
  createdAt: number;
  fromPointId: PointId | null; // 分かれ目。最初の案は null（「別案を試す」で地点なしに分かれた案も null。そのときは fromPlanId がある）
  basePointId: PointId | null; // いまの作業の元（最後に保存した地点・復元した地点）
  archived: boolean;
  archivedAt?: number;
  workUpdatedAt: number;
  // 「別案を試す」で、保存地点のない作業から分かれた案だけが持つ（UX-04。ほかの案にはない）
  fromPlanId?: PlanId; // 分かれた元の案（名前ではなく ID で追う。元の案を消しても、この案は壊れない）
  fromFp?: string; // 分かれたときの作業の指紋。中身が同じかを比べるためだけに使う（この指紋から中身は戻せない）
}

export type PointKind = 'normal' | 'backup';

export interface PointInfo {
  id: PointId;
  planId: PlanId;
  parentId: PointId | null; // 同じ案の 1 つ前。案の最初の地点は分かれ目（最初の案は null）
  kind: PointKind;
  name: string; // 変えられる
  memo: string; // 変えられる
  createdAt: number;
  page: string; // 代表ページ
  fp: string; // 中身の指紋
  size: { text: number; pages: number; assets: number; assetBytes: number };
  restoreOf?: { pointId: PointId; name: string; at: number };
}

// 地点から除くもの以外の DocMeta（pageOrder・map・retiredAssets・この版が知らない項目）
export type SnapMeta = Record<string, unknown>;

// 地点・いまの作業に共通の、保存した形
export interface StoredState {
  enc: 'deflate-json'; // files を JSON にして fflate の deflate で縮めたもの
  files: Uint8Array;
  assets: Record<string, AssetHash>;
  meta: SnapMeta;
}

export interface PointBody extends StoredState {
  v: number;
  projectId: string;
  id: PointId;
  fp: string;
}

export interface WorkBody extends StoredState {
  v: number;
  projectId: string;
  planId: PlanId;
  fp: string;
  updatedAt: number;
  lastPage?: string;
}

export interface AssetBlob {
  projectId: string;
  hash: AssetHash;
  data: string; // data URL をそのまま（壊れた素材も、そのまま残す）
  bytes: number;
}

// 読み出した地点の中身（素材は名前 → hash のまま）
export interface PointState {
  files: Record<string, string>;
  assets: Record<string, AssetHash>;
  meta: SnapMeta;
}
