// A worker that writes, with a stand-in for the agent harness. The tests show
// what reaches the repository and what does not; they need no model.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs, { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { mock, test } from 'node:test';
import type { WorkerTask } from '../src/kernel/runner.ts';
import type { Harness, HarnessRequest } from '../src/runtime/workspace.ts';
import { removeKept, removeWork, workPlace, writesChange } from '../src/runtime/writing.ts';
import { newRepository, POLICY_FILE } from './helpers/repository.ts';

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

/** The task as a run gives it, so its unfinished work can be kept. */
const ofRun = (task: WorkerTask, run: string = randomUUID()): WorkerTask => ({ ...task, run });

/**
 * Gives a task to an agent that does some work and never answers, as when the process that runs it stops. Nothing
 * of the runtime runs after that, so its directory is left as it is.
 */
function interrupted(perform: (harness: Harness, task: WorkerTask) => Promise<unknown>, task: WorkerTask, act: (request: HarnessRequest) => void) {
  const harness = agent((request) => {
    act(request);
    return new Promise(() => {});
  });
  void perform(harness, task);
  assert.equal(harness.requests.length, 1);
  return harness;
}

const read = (directory: string, path: string) => readFileSync(join(directory, path), 'utf8');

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

test('WRITE-002: the runtime removes the files the worker named, commits that with what it changed on the branch of the change, and states the commit itself', async () => {
  const { repository, from, perform, branch } = setting();
  const harness = agent(({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    put(directory, 'src/new.txt', 'new\n');
    return { summary: 'Fixed.', commit: 'what the worker claims', files: [], remove: ['check.mjs'] };
  });

  const result = await perform(harness);

  assert.equal(result.summary, 'Fixed.');
  assert.equal('remove' in result, false);
  assert.equal(repository.git('ls-tree', '--name-only', result.commit, 'check.mjs'), '');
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
  assert.match(prompt, /You may read and change them, and add files\. You may not run commands or use the network\./);
  assert.match(prompt, /You may not change these files: docs\/specs\/\*\*, \.automa\/policies\/\*\*\./);
});

test('WRITE-018: the form of the answer has a list of the files to be removed, and the task says what the runtime does with it', async () => {
  const { from, perform } = setting();
  const harness = agent(({ directory }) => put(directory, 'value.txt', 'fixed\n'));
  const form = { type: 'object', additionalProperties: false, properties: { summary: {}, commit: {}, files: {} }, required: ['summary', 'commit', 'files'] };

  await perform(harness, { ...taskFor(from), form });

  const given = harness.requests[0]?.form as { properties: Record<string, { type?: string; items?: unknown }>; required: string[] };
  assert.deepEqual(Object.keys(given.properties), ['summary', 'remove']);
  assert.deepEqual([given.properties.remove?.type, given.properties.remove?.items], ['array', { type: 'string' }]);
  assert.deepEqual(given.required, ['summary', 'remove']);
  const prompt = harness.requests[0]?.prompt ?? '';
  assert.match(prompt, /The runtime removes these files when you are done\./);
  assert.match(prompt, /Emptying a file does not remove it\./);
  assert.match(prompt, /To move a file, write it under its new path and name the old one under remove\./);
});

/** An agent that names these files to be removed, after it has done what `act` does. */
const removing = (remove: unknown, act: (request: HarnessRequest) => void = () => {}) =>
  agent((request) => {
    act(request);
    return { summary: 'Done.', remove };
  });

test('WRITE-019: a name that is not exactly the path of a file in the directory fails the task with every such name, and nothing is removed or committed', async () => {
  const { repository, perform, branch } = setting();
  repository.write('dir/a.txt', 'a\n');
  const from = repository.commit('Add a directory');
  const names = ['missing.txt', 'dir', '../outside.txt', 'VALUE.txt', './value.txt', 'dir//a.txt', join(repository.directory, 'value.txt'), ''];
  const task = ofRun(taskFor(from));
  let root = '';
  const harness = removing(['value.txt', ...names], (request) => {
    root = request.root;
    put(request.root, 'outside.txt', 'outside the directory of the files\n');
  });
  const { rmSync: remove } = fs;
  const removed: string[] = [];
  mock.method(fs, 'rmSync', (...args: Parameters<typeof remove>) => {
    removed.push(String(args[0]));
    remove(...args);
  });
  syncBuiltinESMExports();
  try {
    await assert.rejects(perform(harness, task), (error: Error) => {
      assert.match(error.message, /not a file in its directory: /);
      for (const name of names) assert.ok(error.message.includes(JSON.stringify(name)), name);
      assert.equal(error.message.includes('"value.txt"'), false);
      return true;
    });
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }

  assert.equal(branch(), null);
  // The file that was named rightly was not removed either, and nothing outside the directory was.
  for (const path of [join(root, 'work', 'value.txt'), join(root, 'outside.txt')]) assert.equal(removed.includes(path), false, path);
  assert.equal(read(repository.directory, 'value.txt'), 'ok\n');
});

test('WRITE-019: a file of the start commit that is already gone counts as removed, also when the attempt was interrupted after the runtime removed it', async () => {
  const { perform } = setting();
  const gone = removing(['check.mjs'], ({ directory }) => rmSync(join(directory, 'check.mjs')));
  assert.deepEqual((await perform(gone)).files, ['check.mjs']);

  const { from, perform: again } = setting();
  const task = ofRun(taskFor(from));
  interrupted(again, task, ({ directory }) => rmSync(join(directory, 'check.mjs')));
  assert.deepEqual((await again(removing(['check.mjs', 'check.mjs']), task)).files, ['check.mjs']);
});

test('WRITE-019: a file of the start commit that was removed and has made way for a directory fails the task when it is named', async () => {
  const { from, perform, branch } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => rmSync(join(directory, 'check.mjs')));
  const harness = removing(['check.mjs'], ({ directory }) => put(directory, 'check.mjs/inside.txt', 'inside\n'));

  await assert.rejects(perform(harness, task), /not a file in its directory: "check\.mjs"/);
  assert.equal(branch(), null);
});

test('WRITE-019: a file the worker added, also in an earlier attempt, can be named and is not part of the result, and directories left empty go with it', async () => {
  const { from, perform, repository } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => put(directory, 'deep/er/earlier.txt', 'earlier\n'));

  const harness = removing(['deep/er/earlier.txt', 'now.txt'], ({ directory }) => {
    put(directory, 'now.txt', 'now\n');
    put(directory, 'value.txt', 'fixed\n');
  });
  const result = await perform(harness, task);

  assert.deepEqual(result.files, ['value.txt']);
  assert.equal(repository.git('ls-tree', '-r', '--name-only', result.commit).includes('deep'), false);
});

test('WRITE-003: naming a protected file to be removed is refused, also one that is not there, and nothing is committed', async () => {
  for (const path of ['docs/specs/export.md', 'docs/specs/none.md', POLICY_FILE]) {
    const { perform, branch } = setting();
    const harness = removing([path], ({ directory }) => put(directory, 'value.txt', 'fixed\n'));

    await assert.rejects(perform(harness), new RegExp(`named to be removed files it may not change: ${path.replaceAll('.', '\\.')}$`));
    assert.equal(branch(), null);
  }
});

test('WRITE-004: naming a log to be removed is refused whatever the task protects, in other capitals too', async () => {
  for (const path of ['.automa/runs/made-up.jsonl', '.AUTOMA/Runs/made-up.jsonl', '.automa']) {
    const { from, perform, branch } = setting();
    const harness = removing([path], ({ directory }) => put(directory, 'value.txt', 'fixed\n'));

    await assert.rejects(perform(harness, taskFor(from, { protected: [] })), /named to be removed files it may not change: \.(automa|AUTOMA)/, path);
    assert.equal(branch(), null);
  }
});

test('WRITE-005: naming only a file of the start commit is a change, and taking back a new file is none', async () => {
  const { perform, branch } = setting();
  await assert.rejects(perform(removing(['new.txt'], ({ directory }) => put(directory, 'new.txt', 'new\n'))), /The worker changed nothing/);
  assert.equal(branch(), null);

  assert.deepEqual((await perform(removing(['check.mjs']))).files, ['check.mjs']);
});

test('WRITE-008: naming a link, a repository inside the repository or a path through either is refused, and no link is followed', async () => {
  const { repository, perform, branch } = setting();
  const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repository.directory, input: 'value.txt', encoding: 'utf8' }).trim();
  repository.git('update-index', '--add', '--cacheinfo', `160000,1234567890123456789012345678901234567890,vendor/lib`);
  repository.git('update-index', '--add', '--cacheinfo', `120000,${target},link.txt`);
  repository.git('commit', '--quiet', '--message', 'Add a submodule and a link');
  const from = repository.git('rev-parse', 'HEAD');
  const outside = newRepository();
  const names = ['link.txt', 'vendor/lib', 'vendor/lib/file.txt', 'linked', 'linked/value.txt', 'inner', 'inner/file.txt'];
  const harness = removing(names, ({ directory }) => {
    put(directory, 'inner/.git/HEAD', 'ref: refs/heads/main\n');
    put(directory, 'inner/file.txt', 'inside\n');
    symlinkSync(outside.directory, join(directory, 'linked'), 'junction');
  });

  await assert.rejects(perform(harness, taskFor(from)), (error: Error) => {
    assert.match(error.message, /may not remove: /);
    for (const name of names) assert.ok(error.message.includes(`${name} (`), name);
    return true;
  });
  assert.equal(branch(), null);
  assert.equal(read(outside.directory, 'value.txt'), 'ok\n');
});

test('WRITE-019: an answer that gives something else than a list of paths under remove has failed', async () => {
  for (const remove of ['value.txt', [1], null]) {
    const { perform, branch } = setting();

    await assert.rejects(perform(removing(remove)), /under remove something else than a list of paths/);
    assert.equal(branch(), null);
  }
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

test('WRITE-006: the work of an attempt that failed is discarded, and the next attempt starts from the same commit', async () => {
  const { repository, from, perform, branch } = setting();
  const task = ofRun(taskFor(from));
  const failing = [
    agent(({ directory }) => {
      put(directory, 'value.txt', 'half\n');
      throw new Error('The harness could not reach its model');
    }),
    agent(({ directory }) => {
      put(directory, 'value.txt', 'half\n');
      return 'not an object';
    }),
    agent(({ directory }) => {
      put(directory, 'value.txt', 'half\n');
      put(directory, 'docs/specs/export.md', 'loosened\n');
    }),
  ];

  for (const harness of failing) {
    await assert.rejects(perform(harness, task));
    assert.doesNotMatch(harness.requests[0]?.prompt ?? '', /unfinished work/);
  }
  assert.equal(branch(), null);

  const again = agent(({ directory }) => {
    assert.equal(readFileSync(join(directory, 'value.txt'), 'utf8'), 'ok\n');
    put(directory, 'value.txt', 'fixed\n');
  });
  const result = await perform(again, task);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
  assert.deepEqual(result.files, ['value.txt']);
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

test('WRITE-001: a worker that continues has the unfinished work outside the repository, and the working tree of the user is left as it is', async () => {
  const { repository, from, perform } = setting();
  repository.write('value.txt', 'my own unfinished work\n');
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));

  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'half\n');
    assert.equal(existsSync(join(directory, '.git')), false);
    put(directory, 'value.txt', 'fixed\n');
  });
  await perform(again, task);

  assert.equal(again.requests[0]?.directory.startsWith(repository.directory), false);
  assert.equal(read(repository.directory, 'value.txt'), 'my own unfinished work\n');
  assert.equal(repository.git('rev-parse', 'HEAD'), from);
  assert.equal(repository.git('status', '--porcelain'), 'M value.txt');
});

test('WRITE-005: a worker that continues and finds nothing left to change has not failed', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'fixed\n'));

  const result = await perform(agent(() => {}), task);

  assert.deepEqual(result.files, ['value.txt']);
});

test('WRITE-011: work that was interrupted or ran out of time is continued, more than once, and becomes one commit', async () => {
  const { repository, from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'half\n');
    rmSync(join(directory, 'check.mjs'));
  });
  const timeUp = new AbortController();
  const late = agent(({ directory }) => {
    put(directory, 'src/new.txt', 'new\n');
    timeUp.abort();
  });
  await assert.rejects(perform(late, task, timeUp.signal), /was stopped before it was done/);

  const last = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'half\n');
    assert.equal(read(directory, 'src/new.txt'), 'new\n');
    assert.equal(existsSync(join(directory, 'check.mjs')), false);
    put(directory, 'value.txt', 'fixed\n');
  });
  const result = await perform(last, task);

  assert.deepEqual(result.files, ['check.mjs', 'src/new.txt', 'value.txt']);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
});

test('WRITE-011: no file is removed for an earlier attempt, and the removals of the finished answer are part of the one commit', async () => {
  const { repository, from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => put(directory, 'moved.mjs', read(directory, 'check.mjs')));

  const last = removing(['check.mjs'], ({ directory }) => {
    // The earlier attempt never answered, so the runtime removed nothing for it.
    assert.equal(existsSync(join(directory, 'check.mjs')), true);
    assert.equal(existsSync(join(directory, 'moved.mjs')), true);
  });
  const result = await perform(last, task);

  assert.deepEqual(result.files, ['check.mjs', 'moved.mjs']);
  assert.equal(repository.git('rev-parse', `${result.commit}^`), from);
});

test('WRITE-012: a worker is told that it continues its own work only when it is given some', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, () => {});
  const second = interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));
  const third = agent(() => {});
  await perform(third, task);

  for (const harness of [first, second]) assert.doesNotMatch(harness.requests[0]?.prompt ?? '', /unfinished work/);
  assert.match(third.requests[0]?.prompt ?? '', /your own unfinished work from an earlier attempt at this task\. Go on from there\. A file may have been left half written, and a file that the earlier attempt meant to remove may still be there, so name under remove every file that shall be removed\./);
});

test('WRITE-013: a protected file in unfinished work is given back as the commit has it, and the worker is told', async () => {
  const { repository, from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    put(directory, 'docs/specs/export.md', 'loosened\n');
    put(directory, 'docs/specs/new.md', 'added\n');
    put(directory, '.automa/runs/made-up.jsonl', '{}\n');
    rmSync(join(directory, POLICY_FILE));
  });

  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'fixed\n');
    assert.equal(read(directory, 'docs/specs/export.md'), '# Export\n');
    assert.equal(existsSync(join(directory, 'docs/specs/new.md')), false);
    assert.equal(existsSync(join(directory, '.automa/runs/made-up.jsonl')), false);
    assert.equal(read(directory, POLICY_FILE), read(repository.directory, POLICY_FILE));
  });
  const result = await perform(again, task);

  assert.deepEqual(result.files, ['value.txt']);
  const prompt = again.requests[0]?.prompt ?? '';
  for (const path of ['docs/specs/export.md', 'docs/specs/new.md', '.automa/runs/made-up.jsonl', POLICY_FILE]) assert.ok(prompt.includes(`"${path}"`), path);
});

test('WRITE-013: a directory in the place of a protected file is left out, and the other changes are kept', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    rmSync(join(directory, 'docs/specs/export.md'));
    put(directory, 'docs/specs/export.md/inside.txt', 'inside\n');
  });

  // Linux and macOS refuse to look for a path under a file. Windows says that it is missing, so it is made to refuse too.
  const { lstatSync } = fs;
  mock.method(fs, 'lstatSync', (...args: Parameters<typeof lstatSync>) => {
    const found = lstatSync(...args);
    if (found !== undefined) return found;
    let at = dirname(String(args[0]));
    while (!existsSync(at) && at !== dirname(at)) at = dirname(at);
    if (fs.statSync(at).isFile()) throw Object.assign(new Error(`ENOTDIR: not a directory, lstat '${String(args[0])}'`), { code: 'ENOTDIR' });
    return found;
  });
  syncBuiltinESMExports();
  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'fixed\n');
    assert.equal(read(directory, 'docs/specs/export.md'), '# Export\n');
  });
  let result: { files: string[] };
  try {
    result = await perform(again, task);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }

  assert.deepEqual(result.files, ['value.txt']);
  const prompt = again.requests[0]?.prompt ?? '';
  for (const path of ['docs/specs/export.md', 'docs/specs/export.md/inside.txt']) assert.ok(prompt.includes(`"${path}"`), path);
});

test('WRITE-013: links and inner repositories in unfinished work are left out, and nothing is reached through them', async () => {
  const { repository, perform } = setting();
  const target = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: repository.directory, input: 'value.txt', encoding: 'utf8' }).trim();
  repository.git('update-index', '--add', '--cacheinfo', `160000,1234567890123456789012345678901234567890,vendor/lib`);
  repository.git('update-index', '--add', '--cacheinfo', `120000,${target},link.txt`);
  repository.git('commit', '--quiet', '--message', 'Add a submodule and a link');
  const from = repository.git('rev-parse', 'HEAD');
  const outside = newRepository();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'fixed\n');
    rmSync(join(directory, 'link.txt'));
    put(directory, 'vendor/lib/file.txt', 'inside\n');
    put(directory, 'inner/.git/HEAD', 'ref: refs/heads/main\n');
    put(directory, 'inner/file.txt', 'inside\n');
    // A junction on Windows, and a symbolic link elsewhere.
    symlinkSync(outside.directory, join(directory, 'linked'), 'junction');
  });

  const again = agent(({ directory }) => {
    assert.equal(existsSync(join(directory, 'link.txt')), true);
    assert.equal(existsSync(join(directory, 'vendor/lib/file.txt')), false);
    assert.equal(existsSync(join(directory, 'inner')), false);
    assert.equal(existsSync(join(directory, 'linked')), false);
  });
  const result = await perform(again, task);

  assert.deepEqual(result.files, ['value.txt']);
  const prompt = again.requests[0]?.prompt ?? '';
  for (const path of ['link.txt', 'vendor/lib', 'inner', 'linked']) assert.ok(prompt.includes(`"${path}"`), path);
  assert.equal(read(outside.directory, 'value.txt'), 'ok\n');
});

test('WRITE-013: a repository is left out and named also at the top, and when its .git is a link that leads nowhere', async () => {
  const { repository, from, perform } = setting();
  const nowhere = join(repository.directory, 'missing');
  for (const make of [
    (directory: string) => put(directory, '.git/HEAD', 'ref: refs/heads/main\n'),
    (directory: string) => put(directory, '.git', 'gitdir: elsewhere\n'),
    (directory: string) => symlinkSync(nowhere, join(directory, '.git'), 'junction'),
  ]) {
    const task = ofRun(taskFor(from));
    interrupted(perform, task, ({ directory }) => {
      put(directory, 'value.txt', 'fixed\n');
      make(directory);
      put(directory, 'inner/file.txt', 'inside\n');
      symlinkSync(nowhere, join(directory, 'inner/.git'), 'junction');
    });

    const again = agent(({ directory }) => {
      assert.equal(read(directory, 'value.txt'), 'fixed\n');
      assert.equal(fs.readdirSync(directory).includes('.git'), false);
      assert.equal(existsSync(join(directory, 'inner')), false);
    });
    const result = await perform(again, task);

    assert.deepEqual(result.files, ['value.txt']);
    const prompt = again.requests[0]?.prompt ?? '';
    for (const path of ['.git', 'inner']) assert.ok(prompt.includes(`"${path}"`), path);
  }
});

test('WRITE-013: a worker is told only of the paths left out of the work it is given', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => {
    put(directory, 'inner/.git/HEAD', 'ref: refs/heads/main\n');
    put(directory, 'docs/specs/export.md', 'loosened\n');
  });
  const second = interrupted(perform, task, ({ directory }) => put(directory, 'inner', 'an ordinary file now\n'));
  const third = agent(({ directory }) => assert.equal(read(directory, 'inner'), 'an ordinary file now\n'));
  await perform(third, task);

  assert.match(second.requests[0]?.prompt ?? '', /were left out/);
  assert.match(third.requests[0]?.prompt ?? '', /your own unfinished work/);
  assert.doesNotMatch(third.requests[0]?.prompt ?? '', /were left out/);
});

test('WRITE-016: an attempt is on the disk before it is recorded, and recorded there before the earlier one is removed', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => put(directory, 'src/new.txt', 'new\n'));
  const place = workPlace(task.run) ?? '';

  const events: string[] = [];
  const names = new Map<number, string>();
  const { openSync, fsyncSync, renameSync, rmSync: remove } = fs;
  mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
    const file = openSync(...args);
    names.set(file, String(args[0]));
    return file;
  });
  mock.method(fs, 'fsyncSync', (file: number) => {
    fsyncSync(file);
    events.push(`sync ${names.get(file)}`);
  });
  mock.method(fs, 'renameSync', (...args: Parameters<typeof renameSync>) => {
    renameSync(...args);
    events.push(`rename ${String(args[1])}`);
  });
  mock.method(fs, 'rmSync', (...args: Parameters<typeof remove>) => {
    events.push(`remove ${String(args[0])}`);
    remove(...args);
  });
  syncBuiltinESMExports();
  const again = agent(() => {});
  try {
    await perform(again, task);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }

  const directory = again.requests[0]?.directory ?? '';
  const recordedAt = events.indexOf(`rename ${join(place, 'current.json')}`);
  const removedAt = events.indexOf(`remove ${first.requests[0]?.root}`);
  assert.ok(recordedAt >= 0 && removedAt > recordedAt);
  // Windows cannot write out a directory by itself.
  // The names that lead to the place of the run are written out too.
  const way = [dirname(place), dirname(dirname(place)), dirname(dirname(dirname(place)))];
  const directories = process.platform === 'win32' ? [] : [directory, join(directory, 'src'), dirname(directory), place, ...way];
  for (const path of [join(directory, 'value.txt'), join(directory, 'check.mjs'), join(directory, 'src/new.txt'), ...directories]) {
    const syncedAt = events.indexOf(`sync ${path}`);
    assert.ok(syncedAt >= 0 && syncedAt < recordedAt, path);
  }
  if (process.platform !== 'win32') assert.ok(events.slice(recordedAt, removedAt).includes(`sync ${place}`));
});

test('WRITE-013: a link or a repository in other capitals does not take the files of the commit with it', async () => {
  const { repository, perform } = setting();
  repository.write('dir/a.txt', 'a\n');
  const from = repository.commit('Add a directory');
  const outside = newRepository();
  for (const make of [
    (directory: string) => symlinkSync(outside.directory, join(directory, 'DIR'), 'junction'),
    (directory: string) => put(directory, 'DIR/.git/HEAD', 'ref: refs/heads/main\n'),
  ]) {
    const task = ofRun(taskFor(from));
    interrupted(perform, task, ({ directory }) => {
      put(directory, 'value.txt', 'fixed\n');
      rmSync(join(directory, 'dir'), { recursive: true });
      make(directory);
    });

    const again = agent(({ directory }) => assert.equal(read(directory, 'dir/a.txt'), 'a\n'));
    const result = await perform(again, task);

    assert.deepEqual(result.files, ['value.txt']);
    const prompt = again.requests[0]?.prompt ?? '';
    for (const path of ['DIR', 'dir/a.txt']) assert.ok(prompt.includes(`"${path}"`), path);
  }
});

/** Does something just before the runtime first opens a file, as a process that runs beside it could. */
async function beforeOpening<T>(path: string, act: () => void, run: () => Promise<T>): Promise<T> {
  const { openSync } = fs;
  let done = false;
  mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
    if (!done && String(args[0]) === path) {
      done = true;
      act();
    }
    return openSync(...args);
  });
  syncBuiltinESMExports();
  try {
    const result = await run();
    assert.equal(done, true, path);
    return result;
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test('WRITE-013: a directory that becomes a link while the work is given back is not read through', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => put(directory, 'src/new.txt', 'new\n'));
  const old = first.requests[0]?.directory ?? '';
  const outside = newRepository();
  outside.write('new.txt', 'outside the directory\n');

  const again = agent(({ directory }) => {
    assert.equal(existsSync(join(directory, 'src/new.txt')), false);
    put(directory, 'value.txt', 'fixed\n');
  });
  const swap = () => {
    renameSync(join(old, 'src'), join(old, 'moved'));
    symlinkSync(outside.directory, join(old, 'src'), 'junction');
  };
  const result = await beforeOpening(join(old, 'src', 'new.txt'), swap, () => perform(again, task));

  assert.deepEqual(result.files, ['value.txt']);
  assert.equal(read(outside.directory, 'new.txt'), 'outside the directory\n');
});

test('WRITE-013: a directory that becomes a link while the unfinished work is listed is not listed through', async () => {
  const { from, perform } = setting();
  // The link is made when the directory above has just been read, and when the directory itself has.
  for (const after of ['', 'src']) {
    const task = ofRun(taskFor(from));
    const first = interrupted(perform, task, ({ directory }) => put(directory, 'src/deep/new.txt', 'new\n'));
    const old = first.requests[0]?.directory ?? '';
    const outside = newRepository();
    outside.write('deep/new.txt', 'outside the directory\n');
    const beyond = fs.realpathSync(outside.directory);

    const { readdirSync } = fs;
    const reached: string[] = [];
    let swapped = false;
    mock.method(fs, 'readdirSync', (...args: Parameters<typeof readdirSync>) => {
      const path = String(args[0]);
      if (existsSync(path) && fs.realpathSync(path).startsWith(beyond)) reached.push(path);
      const found = readdirSync(...args);
      if (!swapped && path === join(old, after)) {
        swapped = true;
        renameSync(join(old, 'src'), join(old, 'moved'));
        symlinkSync(outside.directory, join(old, 'src'), 'junction');
      }
      return found;
    });
    syncBuiltinESMExports();
    const again = agent(({ directory }) => {
      assert.equal(existsSync(join(directory, 'src')), false);
      put(directory, 'value.txt', 'fixed\n');
    });
    let result: { files: string[] };
    try {
      result = await perform(again, task);
    } finally {
      mock.restoreAll();
      syncBuiltinESMExports();
    }

    assert.equal(swapped, true);
    assert.deepEqual(reached, []);
    assert.deepEqual(result.files, ['value.txt']);
    assert.equal(read(outside.directory, 'deep/new.txt'), 'outside the directory\n');
  }
});

test('WRITE-013: what an earlier attempt writes while its work is given back is held against the same rules', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));
  const old = first.requests[0]?.directory ?? '';

  const again = agent(({ directory }) => {
    // Such a write can reach the new attempt. It is unfinished work of the same worker.
    assert.equal(read(directory, 'value.txt'), 'late\n');
    assert.equal(read(directory, 'docs/specs/export.md'), '# Export\n');
  });
  const write = () => {
    put(old, 'value.txt', 'late\n');
    put(old, 'docs/specs/export.md', 'loosened\n');
  };
  const result = await beforeOpening(join(old, 'value.txt'), write, () => perform(again, task));

  assert.deepEqual(result.files, ['value.txt']);
});

/** What a system says of a file that may not be read. */
const refuse = () => {
  throw Object.assign(new Error('EACCES: permission denied, open'), { code: 'EACCES' });
};

test('WRITE-013: a protected file that cannot be read is left as the commit has it, and the other changes are kept', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'half\n');
    put(directory, 'docs/specs/export.md', 'loosened\n');
  });

  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'half\n');
    assert.equal(read(directory, 'docs/specs/export.md'), '# Export\n');
  });
  const result = await beforeOpening(join(first.requests[0]?.directory ?? '', 'docs', 'specs', 'export.md'), refuse, () => perform(again, task));

  assert.deepEqual(result.files, ['value.txt']);
  assert.ok((again.requests[0]?.prompt ?? '').includes('"docs/specs/export.md"'));
});

test('WRITE-016: work with a file that may not be read is not continued, and the run goes on without a fault', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'half\n');
    rmSync(join(directory, 'check.mjs'));
  });

  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'ok\n');
    assert.equal(existsSync(join(directory, 'check.mjs')), true);
    put(directory, 'value.txt', 'fixed\n');
  });
  const result = await beforeOpening(join(first.requests[0]?.directory ?? '', 'value.txt'), refuse, () => perform(again, task));

  assert.deepEqual(result.files, ['value.txt']);
  assert.doesNotMatch(again.requests[0]?.prompt ?? '', /unfinished work/);
});

test('WRITE-011: a read-only file is given back as one the worker can go on with, and its old directory is removed', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => {
    put(directory, 'value.txt', 'half\n');
    chmodSync(join(directory, 'value.txt'), 0o444);
  });

  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'half\n');
    put(directory, 'value.txt', 'fixed\n');
    assert.equal(existsSync(first.requests[0]?.root ?? ''), false);
  });

  assert.deepEqual((await perform(again, task)).files, ['value.txt']);
});

/** Removes what was kept for a run, with a system that refuses the first time. `again` is called before the second. */
function removeRefusedOnce(run: string, again: () => void): void {
  const { rmSync: remove } = fs;
  let calls = 0;
  mock.method(fs, 'rmSync', (...args: Parameters<typeof remove>) => {
    calls += 1;
    if (calls === 1) throw Object.assign(new Error('EPERM: operation not permitted, rm'), { code: 'EPERM' });
    again();
    remove(...args);
  });
  syncBuiltinESMExports();
  try {
    removeKept(run);
    assert.equal(calls, 2);
  } finally {
    mock.restoreAll();
    syncBuiltinESMExports();
  }
}

test('WRITE-015: what is read-only or closed to its owner is given access and removed', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => put(directory, 'src/new.txt', 'new\n'));
  // Windows refuses to remove a read-only file, and the others what lies in a directory that is closed.
  const closed = join(first.requests[0]?.directory ?? '', process.platform === 'win32' ? 'src/new.txt' : 'src');
  // Only Linux can open a directory that its owner may not even read.
  chmodSync(closed, process.platform === 'linux' ? 0o000 : 0o500);

  removeRefusedOnce(task.run ?? '', () => assert.notEqual(fs.statSync(closed).mode & 0o200, 0));

  assert.equal(existsSync(workPlace(task.run) ?? ''), false);
});

test('WRITE-013: a directory that becomes a link while its files are given access gives none outside', async () => {
  // Linux gives access to directories only, so it opens no file.
  for (const opened of process.platform === 'linux' ? ['src'] : ['src', 'new.txt']) {
    const { from, perform } = setting();
    const task = ofRun(taskFor(from));
    const first = interrupted(perform, task, ({ directory }) => {
      put(directory, 'src/new.txt', 'new\n');
      put(directory, 'src/deep/more.txt', 'more\n');
    });
    const old = first.requests[0]?.directory ?? '';
    const outside = newRepository();
    outside.write('new.txt', 'outside the directory\n');
    outside.write('deep/more.txt', 'outside the directory\n');
    const paths = ['new.txt', 'deep/more.txt', 'deep'].map((path) => join(outside.directory, path));
    for (const path of paths) chmodSync(path, path.endsWith('.txt') ? 0o444 : 0o500);
    const modes = () => paths.map((path) => fs.statSync(path).mode);
    const before = modes();

    const { openSync } = fs;
    let swapped = false;
    mock.method(fs, 'openSync', (...args: Parameters<typeof openSync>) => {
      if (!swapped && basename(String(args[0])) === opened) {
        swapped = true;
        renameSync(join(old, 'src'), join(old, 'moved'));
        symlinkSync(outside.directory, join(old, 'src'), 'junction');
      }
      return openSync(...args);
    });
    try {
      removeRefusedOnce(task.run ?? '', () => {});

      assert.equal(swapped, true, opened);
      assert.deepEqual(modes(), before);
      assert.equal(existsSync(workPlace(task.run) ?? ''), false);
    } finally {
      for (const path of [...paths].reverse()) chmodSync(path, 0o700);
    }
  }
});

test('WRITE-015: the removal of what was kept is written through to the disk', async (context) => {
  if (process.platform === 'win32') return context.skip('Windows cannot write out a directory by itself');
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, () => {});
  const parent = dirname(workPlace(task.run) ?? '');

  const opened = mock.method(fs, 'openSync');
  syncBuiltinESMExports();
  try {
    removeKept(task.run ?? '');
  } finally {
    const paths = opened.mock.calls.map((call) => String(call.arguments[0]));
    mock.restoreAll();
    syncBuiltinESMExports();
    assert.ok(paths.includes(parent));
  }
});

test('WRITE-014: unfinished work is not on the branch of the change', async () => {
  const { from, perform, branch } = setting();
  const task = ofRun(taskFor(from));
  interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));
  assert.equal(branch(), null);

  const timeUp = new AbortController();
  await assert.rejects(perform(agent(() => timeUp.abort()), task, timeUp.signal));
  assert.equal(branch(), null);
});

test('WRITE-007: the directory of an interrupted attempt is gone when a later attempt has ended', async () => {
  for (const fails of [false, true]) {
    const { from, perform } = setting();
    const task = ofRun(taskFor(from));
    const first = interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));
    assert.equal(existsSync(first.requests[0]?.directory ?? ''), true);

    const later = agent(() => {
      if (fails) throw new Error('It failed');
    });
    await perform(later, task).catch(() => {});

    for (const harness of [first, later]) assert.equal(existsSync(harness.requests[0]?.root ?? ''), false);
  }
});

test('WRITE-015: what was kept for a run is removed, and what was kept for another run is left', async () => {
  const { from, perform } = setting();
  const [one, other] = [ofRun(taskFor(from)), ofRun(taskFor(from))];
  for (const task of [one, other]) interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));

  removeKept(one.run ?? '');
  removeKept(one.run ?? '');

  assert.equal(existsSync(workPlace(one.run) ?? ''), false);
  assert.equal(existsSync(workPlace(other.run) ?? ''), true);
});

test('WRITE-016: work that is gone, cannot be read, has another start or was not written out is not continued', async () => {
  const spoils: ((place: string, directory: string) => void)[] = [
    (_, directory) => rmSync(directory, { recursive: true }),
    (_, directory) => {
      // A file where the directory of the attempt was.
      rmSync(dirname(directory), { recursive: true });
      writeFileSync(dirname(directory), 'a file\n');
    },
    (place) => writeFileSync(join(place, 'current.json'), 'not a record'),
    (place) => {
      rmSync(join(place, 'current.json'));
      put(place, 'current.json/inside.txt', 'a directory in the place of the record\n');
    },
    // As when the process stopped while the files were written out: the directory was never recorded.
    (place) => rmSync(join(place, 'current.json')),
  ];
  for (const spoil of spoils) {
    const { from, perform } = setting();
    const task = ofRun(taskFor(from));
    const first = interrupted(perform, task, ({ directory }) => {
      put(directory, 'value.txt', 'half\n');
      rmSync(join(directory, 'check.mjs'));
    });
    spoil(workPlace(task.run) ?? '', first.requests[0]?.directory ?? '');

    const again = agent(({ directory }) => {
      assert.equal(read(directory, 'value.txt'), 'ok\n');
      assert.equal(existsSync(join(directory, 'check.mjs')), true);
      put(directory, 'value.txt', 'fixed\n');
    });
    assert.deepEqual((await perform(again, task)).files, ['value.txt']);
    assert.doesNotMatch(again.requests[0]?.prompt ?? '', /unfinished work/);
  }

  const { repository, from, perform } = setting();
  const run = randomUUID();
  interrupted(perform, ofRun(taskFor(from), run), ({ directory }) => put(directory, 'value.txt', 'half\n'));
  repository.write('more.txt', 'more\n');
  const later = repository.commit('More');
  const again = agent(({ directory }) => {
    assert.equal(read(directory, 'value.txt'), 'ok\n');
    put(directory, 'value.txt', 'fixed\n');
  });
  assert.deepEqual((await perform(again, ofRun(taskFor(later), run))).files, ['value.txt']);
});

test('WRITE-017: an earlier attempt that still runs cannot write into the one that continues it', async () => {
  const { from, perform } = setting();
  const task = ofRun(taskFor(from));
  const first = interrupted(perform, task, ({ directory }) => put(directory, 'value.txt', 'half\n'));
  const old = first.requests[0]?.directory ?? '';

  const again = agent(({ directory }) => {
    assert.notEqual(directory, old);
    put(old, 'value.txt', 'written by the old process\n');
    put(old, 'late.txt', 'late\n');
    assert.equal(read(directory, 'value.txt'), 'half\n');
    assert.equal(existsSync(join(directory, 'late.txt')), false);
  });
  const result = await perform(again, task);

  assert.deepEqual(result.files, ['value.txt']);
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
