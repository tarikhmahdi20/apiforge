// Vitest breaks when the shell's drive letter differs in case from the real path (e:\\ vs E:\\),
// because it is then loaded twice. Start it from the canonical path.
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import path from 'node:path';

const root = realpathSync.native(path.join(import.meta.dirname, '..'));
const vitest = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
const { status } = spawnSync(process.execPath, [vitest, 'run', '--project', ...process.argv.slice(2)], { cwd: root, stdio: 'inherit' });
process.exit(status ?? 1);
