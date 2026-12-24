// テストを動かす（npm test から呼ぶ）。Windows で作業フォルダーのドライブ名が小文字（c:\...）のときに、
// Vitest が 2 回読み込まれてテストが 1 件も動かない問題（DEV-01）を避けるため、
// フォルダーの名前を実際の大文字・小文字にそろえてから Vitest を起動する
import { realpathSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

const cwd = realpathSync.native(process.cwd());
const bin = join(cwd, 'node_modules', 'vitest', 'vitest.mjs');
const r = spawnSync(process.execPath, [bin, ...process.argv.slice(2)], { cwd, stdio: 'inherit' });
if (r.error) console.error(r.error);
process.exit(r.status ?? 1);
