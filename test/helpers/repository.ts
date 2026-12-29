// A small Git repository for a test: a base on `main` whose check passes, and
// whatever the test commits on top of it.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const identity = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
};

// The runtime makes commits of its own in such a repository, as whoever Git is set up for. A machine that runs
// the tests may be set up for nobody, so every test that makes a repository commits as the same test identity.
Object.assign(process.env, identity);

// The runtime keeps unfinished work among the user's application data. A test keeps it in a directory of its own.
const data = mkdtempSync(join(tmpdir(), 'automa-data-'));
Object.assign(process.env, { LOCALAPPDATA: data, XDG_DATA_HOME: data });

/** The check of the test repository: it passes when value.txt says "ok". */
const checkScript = `import { readFileSync } from 'node:fs';
const value = readFileSync('value.txt', 'utf8').trim();
if (value !== 'ok') {
  console.error('value.txt says ' + value);
  process.exit(1);
}
console.log('value.txt says ok');
`;

export const passingCheck = { name: 'value', run: 'node check.mjs', timeoutMs: 30_000 };

/** The policy of the PR review flow in the test repository, unless a test says otherwise. */
export const defaultPolicy = {
  format: 1,
  attempts: 2,
  reviewTimeoutMs: 30_000,
  checks: [passingCheck],
  testBasis: ['check.mjs'],
  host: 'local',
  approval: { mode: 'ask', judges: ['person'] },
};

export const POLICY_FILE = '.automa/policies/pr-review.json';

export type Repository = {
  directory: string;
  git(...args: string[]): string;
  write(path: string, text: string): void;
  /** Commits everything and returns the commit. */
  commit(message: string): string;
};

export function newRepository(policy: Record<string, unknown> | null = {}): Repository {
  const directory = mkdtempSync(join(tmpdir(), 'automa-repo-'));
  const repository: Repository = {
    directory,
    git: (...args) =>
      execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], {
        cwd: directory,
        encoding: 'utf8',
        env: { ...process.env, ...identity },
        stdio: ['ignore', 'pipe', 'pipe'],
      }).trim(),
    write(path, text) {
      mkdirSync(dirname(join(directory, path)), { recursive: true });
      writeFileSync(join(directory, path), text);
    },
    commit(message) {
      repository.git('add', '--all');
      repository.git('commit', '--quiet', '--message', message);
      return repository.git('rev-parse', 'HEAD');
    },
  };
  repository.git('init', '--quiet', '--initial-branch', 'main');
  repository.write('check.mjs', checkScript);
  repository.write('value.txt', 'ok\n');
  if (policy !== null) repository.write(POLICY_FILE, JSON.stringify({ ...defaultPolicy, ...policy }, null, 2));
  repository.commit('Base');
  return repository;
}
