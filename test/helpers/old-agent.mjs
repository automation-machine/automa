// A stand-in for an agent process that outlives its attempt. It writes a
// little work and then goes on changing files in the directory it runs in:
// one through a descriptor it opened at the start and one by a relative path.
// It counts in a file outside the directory, so a test can see that it runs.
// Started as `parent`, it starts another process that does the same.
import { spawn } from 'node:child_process';
import { openSync, writeFileSync, writeSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [beat, role] = process.argv.slice(2);
if (role !== 'child') writeFileSync('value.txt', 'half\n');
const open = openSync(`${role}-open.txt`, 'w');
if (role === 'parent') {
  // Where the environment of a process can be read, a child in a group of its own is found as well.
  spawn(process.execPath, [fileURLToPath(import.meta.url), `${beat}-child`, 'child'], { stdio: 'ignore', detached: process.platform !== 'darwin', windowsHide: true });
}

let count = 0;
setInterval(() => {
  count += 1;
  try {
    writeSync(open, `${count}\n`);
    writeFileSync(`${role}-relative.txt`, `${count}\n`);
  } catch {
    // The directory may be removed while this runs.
  }
  writeFileSync(beat, `${count}\n`);
}, 5);
// A test that fails leaves nothing running.
setTimeout(() => process.exit(), 60_000);
