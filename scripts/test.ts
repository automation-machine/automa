// Runs the tests with a directory of their own for what they write, and removes it afterwards. The tests make
// repositories and checkouts by the hundred, and they used to stay in the temporary directory of the machine.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'automa-tests-'));
const files = process.argv.slice(2);
let status: number | null = 1;
try {
  status = spawnSync(process.execPath, ['--test', ...(files.length > 0 ? files : ['test/**/*.test.ts'])], {
    stdio: 'inherit',
    // Every system reads one of these for its temporary directory.
    env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
  }).status;
} finally {
  rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
process.exitCode = status ?? 1;
