// A worker that writes, with a stand-in for the agent harness. The tests show
// what reaches the repository and what does not; they need no model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import type { WorkerTask } from '../src/kernel/runner.ts';
import type { Harness, HarnessRequest } from '../src/runtime/workspace.ts';
import { removeWork, writesChange } from '../src/runtime/writing.ts';
import { newRepository, POLICY_FILE } from './helpers/repository.ts';

// The runtime commits as whoever Git is set up for on the machine.
Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
});

const BRANCH = 'automa/change-1';

/** A harness whose agent does what the function says in the directory it is given. */
function agent(act: (request: HarnessRequest) => unknown | Promise<unknown>): Harness & { requests: HarnessRequest[] } {
  const requests: HarnessRequest[] = [];
  return {
    identity: { name: 'stand-in', harness: 'simulated', model: null },
    requests,
    async run(request) {
      requests.push(request);
      return (await act(request)) ?? { summary: 'Done.' };
    },
  };
}

function put(directory: string, path: string, text: string): void {
  mkdirSync(dirname(join(directory, path)), { recursive: true });
  writeFileSync(join(directory, path), text);
}

function taskFor(from: string, inputs: Record<string, unknown> = {}, permissions = ['read', 'write']): WorkerTask {
  return {
    role: 'implementer',
    objective: 'Make value.txt say fixed.',
    inputs: { from, branch: BRANCH, title: 'Make the value fixed', protected: ['docs/specs/**', '.automa/policies/**'], ...inputs },
    permissions,
    binding: {},
    timeoutMs: 30_000,
    result: 'work.returned',
    form: { type: 'object' },
  };
}

function setting() {
  const repository = newRepository();
  repository.write('docs/specs/export.md', '# Export\n');
  const from = repository.commit('Add a spec');
  const perform = (harness: Harness, task = taskFor(from), signal = new AbortController().signal) =>
    writesChange(repository.directory, harness)(task, { signal }) as Promise<{ commit: string; files: string[]; summary: string }>;
  const branch = () => {
    try {
      return repository.git('rev-parse', '--verify', '--quiet', `refs/heads/${BRANCH}`);
    } catch {
      return null;
    }
  };
  return { repository, from, perform, branch };
}

test('WRITE-001: the worker works in a directory of its own, and the working tree of the user is left as it is', async () => {
  const { repository, from, perform } = setting();
  repository.write('value.txt', 'my own unfinished work\n');
  repository.write('untracked.txt', 'not committed\n');
  const harness = agent(({ directory }) => {
    assert.equal(readFileSync(join(directory, 'value.txt'), 'utf8'), 'ok\n');
    assert.equal(existsSync(join(directory, 'untracked.txt')), false);
    assert.equal(existsSync(join(directory, '.git')), false);
    put(directory, 'value.txt', 'fixed\n');
  });

  await perform(harness);

  assert.equal(harness.requests[0]?.write, true);
  assert.equal(harness.requests[0]?.directory.startsWith(repository.directory), false);
  assert.equal(readFileSync(join(repository.directory, 'value.txt'), 'utf8'), 'my own unfinished work\n');
  assert.equal(repository.git('rev-parse', 'HEAD'), from);
  assert.equal(repository.git('symbolic-ref', 'HEAD'), 'refs/heads/main');
  assert.equal(repository.git('status', '--porcelain'), 'M value.txt\n?? untracked.txt'.trim());
});

test('WRITE-002: the runtime commits what the worker changed on the branch of the change, and states the commit itself', async () => {
  const { repository, from, perform, branch } = setting();
  const harness = agent(({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    put(directory, 'src/new.txt', 'new\n');
    rmSync(join(directory, 'check.mjs'));
    return { summary: 'Fixed.', commit: 'what the worker claims', files: [] };
  });

  const result = await perform(harness);

  assert.equal(result.summary, 'Fixed.');
  assert.equal(result.commit, branch());
  assert.deepEqual(result.files, ['check.mjs', 'src/new.txt', 'value.txt']);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
  assert.equal(repository.git('log', '-1', '--format=%s', result.commit), 'Make the value fixed');
  assert.equal(repository.git('show', `${result.commit}:value.txt`), 'fixed');
  assert.equal(repository.git('rev-parse', 'main'), from);
});

test('WRITE-002: the agent is told what it may do and what it may not change', async () => {
  const { perform } = setting();
  const harness = agent(({ directory }) => put(directory, 'value.txt', 'fixed\n'));

  await perform(harness);

  const prompt = harness.requests[0]?.prompt ?? '';
  assert.match(prompt, /^Make value\.txt say fixed\./);
  assert.match(prompt, /You may read and change them, and add and remove files\. You may not run commands or use the network\./);
  assert.match(prompt, /You may not change these files: docs\/specs\/\*\*, \.automa\/policies\/\*\*\./);
});

test('WRITE-003: a result that changes a file the task protects is refused, and nothing is committed', async () => {
  for (const path of ['docs/specs/export.md', 'docs/specs/new.md', POLICY_FILE]) {
    const { perform, branch } = setting();
    const harness = agent(({ directory }) => {
      put(directory, 'value.txt', 'fixed\n');
      put(directory, path, 'loosened\n');
    });

    await assert.rejects(perform(harness), new RegExp(`changed files it may not change: ${path.replaceAll('.', '\\.')}$`));
    assert.equal(branch(), null);
  }
});

test('WRITE-003: removing a protected file is refused as well', async () => {
  const { perform, branch } = setting();
  const harness = agent(({ directory }) => rmSync(join(directory, 'docs/specs/export.md')));

  await assert.rejects(perform(harness), /changed files it may not change: docs\/specs\/export\.md$/);
  assert.equal(branch(), null);
});

test('WRITE-004: the log of a run is protected whatever the task says', async () => {
  const { from, perform, branch } = setting();
  const harness = agent(({ directory }) => put(directory, '.automa/runs/made-up.jsonl', '{}\n'));

  await assert.rejects(perform(harness, taskFor(from, { protected: [] })), /changed files it may not change: \.automa\/runs\/made-up\.jsonl$/);
  assert.equal(branch(), null);
});

test('WRITE-004: a file where the directory of the logs belongs is refused', async () => {
  for (const path of ['.automa/runs', '.automa']) {
    const repository = newRepository(null);
    const from = repository.git('rev-parse', 'HEAD');
    const harness = agent(({ directory }) => put(directory, path, 'in the way\n'));

    await assert.rejects(
      Promise.resolve(writesChange(repository.directory, harness)(taskFor(from, { protected: [] }), { signal: new AbortController().signal })),
      /changed files it may not change: \.automa/,
    );
  }
});

test('WRITE-005: a worker that changes nothing has failed, whatever it answers', async () => {
  const { perform, branch } = setting();

  await assert.rejects(perform(agent(() => ({ summary: 'All done.' }))), /The worker changed nothing, or only files that the project ignores/);
  assert.equal(branch(), null);
});

test('WRITE-006: work that was not finished is discarded, and the next attempt starts from the same commit', async () => {
  const { repository, from, perform, branch } = setting();
  const stopped = new AbortController();
  const crashing = agent(({ directory }) => {
    put(directory, 'value.txt', 'half\n');
    throw new Error('The harness could not reach its model');
  });
  const late = agent(({ directory }) => {
    put(directory, 'value.txt', 'too late\n');
    stopped.abort();
  });

  await assert.rejects(perform(crashing), /could not reach its model/);
  await assert.rejects(perform(late, taskFor(from), stopped.signal), /was stopped before it was done/);
  assert.equal(branch(), null);

  const again = agent(({ directory }) => {
    assert.equal(readFileSync(join(directory, 'value.txt'), 'utf8'), 'ok\n');
    put(directory, 'value.txt', 'fixed\n');
  });
  const result = await perform(again);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
});

test('WRITE-006: a commit of an attempt that was never recorded is replaced by the next attempt', async () => {
  const { repository, from, perform, branch } = setting();
  await perform(agent(({ directory }) => put(directory, 'value.txt', 'first\n')));

  const result = await perform(agent(({ directory }) => put(directory, 'value.txt', 'second\n')));

  assert.equal(branch(), result.commit);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
  assert.equal(repository.git('show', `${result.commit}:value.txt`), 'second');
});

test('WRITE-007: the directory of the worker is removed whether the task succeeded or failed', async () => {
  const { perform } = setting();
  const good = agent(({ directory }) => put(directory, 'value.txt', 'fixed\n'));
  const bad = agent(() => {
    throw new Error('It failed');
  });

  await perform(good);
  await assert.rejects(perform(bad));

  for (const harness of [good, bad]) assert.equal(existsSync(harness.requests[0]?.root ?? ''), false);
});

test('WRITE-008: a repository inside the repository is refused', async () => {
  const { perform, branch } = setting();
  const harness = agent(({ directory }) => {
    const inner = join(directory, 'vendor');
    mkdirSync(inner);
    writeFileSync(join(inner, 'file.txt'), 'inside\n');
    const run = (...args: string[]) => execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], { cwd: inner, stdio: 'ignore' });
    run('init', '--quiet');
    run('add', '--all');
    run('commit', '--quiet', '--message', 'Inner');
  });

  await assert.rejects(perform(harness), /may not: vendor \(a repository inside the repository\)/);
  assert.equal(branch(), null);
});

test('WRITE-008: a symbolic link is refused, so nothing outside the directory is committed through one', async (context) => {
  const { repository, perform, branch } = setting();
  repository.write('secret.txt', 'outside the directory of the worker\n');
  let made = true;
  const harness = agent(({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    try {
      symlinkSync(join(repository.directory, 'secret.txt'), join(directory, 'src-link.txt'));
      symlinkSync(repository.directory, join(directory, 'linked'), 'junction');
    } catch {
      made = false;
    }
  });

  const outcome = perform(harness).then(() => null, (error: Error) => error);
  const error = await outcome;
  if (!made) return context.skip('This machine does not let the test make a symbolic link');

  // Removing the directory removes the links and not what they point to.
  assert.equal(readFileSync(join(repository.directory, 'secret.txt'), 'utf8'), 'outside the directory of the worker\n');
  assert.match(error?.message ?? '', /may not: linked \(a symbolic link\), src-link\.txt \(a symbolic link\)/);
  assert.equal(branch(), null);
});

test('WRITE-008: a link and a repository inside the repository that the commit already holds are left as they are', async () => {
  const { repository, perform } = setting();
  const inner = '1234567890123456789012345678901234567890';
  // The link points at a file of the commit. A link without a target cannot be written out on every system.
  const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repository.directory, input: 'value.txt', encoding: 'utf8' }).trim();
  repository.git('update-index', '--add', '--cacheinfo', `160000,${inner},vendor/lib`);
  repository.git('update-index', '--add', '--cacheinfo', `120000,${target},link.txt`);
  repository.git('commit', '--quiet', '--message', 'Add a submodule and a link');
  const from = repository.git('rev-parse', 'HEAD');

  const result = await perform(agent(({ directory }) => put(directory, 'value.txt', 'fixed\n')), taskFor(from));

  assert.deepEqual(result.files, ['value.txt']);
  assert.match(repository.git('ls-tree', result.commit, 'vendor/lib'), new RegExp(`^160000 commit ${inner}`));
  assert.match(repository.git('ls-tree', result.commit, 'link.txt'), /^120000 blob/);
});

test('WRITE-002: what the machine ignores is committed all the same, and what the project ignores is not', async () => {
  const { repository, perform } = setting();
  repository.write('.gitignore', '*.tmp\n');
  const from = repository.commit('Ignore temporary files');
  put(repository.directory, '.git/info/exclude', '*.local\n');
  put(repository.directory, '.git/machine-ignore', '*.mine\n');
  Object.assign(process.env, { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.excludesFile', GIT_CONFIG_VALUE_0: join(repository.directory, '.git/machine-ignore') });
  try {
    const result = await perform(
      agent(({ directory }) => {
        for (const name of ['a.local', 'src/b.mine', 'c.tmp', 'd.txt']) put(directory, name, 'new\n');
      }),
      taskFor(from),
    );

    assert.deepEqual(result.files, ['a.local', 'd.txt', 'src/b.mine']);
  } finally {
    for (const name of ['GIT_CONFIG_COUNT', 'GIT_CONFIG_KEY_0', 'GIT_CONFIG_VALUE_0']) delete process.env[name];
  }
});

test('WRITE-009: the runtime writes only to branches under automa/, so a task cannot move another branch', async () => {
  const { repository, from, perform } = setting();
  const harness = agent(({ directory }) => put(directory, 'value.txt', 'fixed\n'));

  for (const name of ['main', 'automa/../main', 'refs/heads/main']) {
    await assert.rejects(perform(harness, taskFor(from, { branch: name })), /writes only to branches under automa\/|cannot be the name of a branch/);
  }
  assert.equal(harness.requests.length, 0);
  assert.equal(repository.git('rev-parse', 'main'), from);
});

test('WRITE-010: the branch of a change is removed when the change is integrated or given up', async () => {
  const { repository, from, perform, branch } = setting();
  await perform(agent(({ directory }) => put(directory, 'value.txt', 'fixed\n')));

  removeWork(repository.directory, BRANCH);
  // Taking an interrupted run up again removes it once more.
  removeWork(repository.directory, BRANCH);

  assert.equal(branch(), null);
  assert.equal(repository.git('rev-parse', 'main'), from);
  assert.throws(() => removeWork(repository.directory, 'main'), /writes only to branches under automa\//);
});

test('a task with other permissions, or without what the work needs, is refused before the agent runs', async () => {
  const { from, perform } = setting();
  const harness = agent(() => ({}));

  await assert.rejects(perform(harness, taskFor(from, {}, ['read'])), /reads and writes, and the task gives the permissions \["read"\]/);
  await assert.rejects(perform(harness, taskFor(from, { title: '' })), /names no commit to start from, branch and title/);
  await assert.rejects(perform(harness, taskFor(from, { protected: 'docs' })), /something else than a list of patterns/);
  assert.equal(harness.requests.length, 0);
});

test('SUGGEST-012: a worker that writes is given the suggestions made before, and may not name one that nobody made', async () => {
  const { from, perform } = setting();
  const asked = { ...taskFor(from), form: { type: 'object', properties: { summary: {}, suggestions: {} } } };
  const harness = agent(({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    return { summary: 'Done.', suggestions: [{ title: 'Again', text: 'As before.', repeats: ['abcdef12:3.1'] }] };
  });

  await assert.rejects(perform(harness, asked), /says that a suggestion repeats "abcdef12:3\.1", which no earlier suggestion is named/);
  assert.match(harness.requests[0]?.prompt ?? '', /The suggestions made before, with how often each was made and what was decided\./);
});

test('WRITE-003: a protected directory protects a hidden file in it too', async () => {
  const { perform, branch } = setting();
  const harness = agent(({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    put(directory, 'docs/specs/.hidden.md', '# Hidden\n');
  });

  await assert.rejects(perform(harness), /changed files it may not change: docs\/specs\/\.hidden\.md$/);
  assert.equal(branch(), null);
});

test('WRITE-004: a hidden file among the logs, and the directory of the logs in other letters, are protected as well', async () => {
  for (const path of ['.automa/runs/.hidden.jsonl', '.automa/Runs/made-up.jsonl', '.AUTOMA']) {
    const repository = newRepository(null);
    const from = repository.git('rev-parse', 'HEAD');
    const harness = agent(({ directory }) => put(directory, path, '{}\n'));

    await assert.rejects(
      Promise.resolve(writesChange(repository.directory, harness)(taskFor(from, { protected: [] }), { signal: new AbortController().signal })),
      /changed files it may not change: /,
      path,
    );
  }
});
