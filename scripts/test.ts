// Runs the tests with a directory of their own for what they write, and removes it afterwards. The tests make
// repositories and checkouts by the hundred, and they used to stay in the temporary directory of the machine.
// Beside the usual output, the runner writes its report to test-report.xml, which the change flow reads.
// With --one it runs one test, as the controlled faults of the change flow do: AUTOMA_TEST_FILE names the file and
// AUTOMA_TEST_NAME the test, with the names of the groups around it before it.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = mkdtempSync(join(tmpdir(), 'automa-tests-'));
let files = process.argv.slice(2);
let named: string[] = [];
if (files[0] === '--one') {
  const { AUTOMA_TEST_FILE: file, AUTOMA_TEST_NAME: name } = process.env;
  if (file === undefined || name === undefined) throw new Error('--one needs AUTOMA_TEST_FILE and AUTOMA_TEST_NAME');
  // The name is a name and no pattern.
  named = [`--test-name-pattern=^${name.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')}$`];
  // A path is a path and no option of the runner.
  files = [file.startsWith('-') ? `./${file}` : file];
}
let status: number | null = 1;
try {
  const reporters = ['--test-reporter=spec', '--test-reporter-destination=stdout', '--test-reporter=junit', '--test-reporter-destination=test-report.xml'];
  status = spawnSync(process.execPath, ['--test', ...reporters, ...named, ...(files.length > 0 ? files : ['test/**/*.test.ts'])], {
    stdio: 'inherit',
    // Every system reads one of these for its temporary directory.
    env: { ...process.env, TMPDIR: root, TEMP: root, TMP: root },
  }).status;
} finally {
  // A file that a process still holds must not turn tests that passed into a failed run.
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch (error) {
    console.error(`The directory of the tests could not be removed: ${root}. ${error instanceof Error ? error.message : String(error)}`);
  }
}
process.exitCode = status ?? 1;
