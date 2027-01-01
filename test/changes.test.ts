// What a reviewer and a judge are shown of a candidate: the real changes,
// whatever the candidate or the setup of the computer would like to show.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers/clock.ts';
import { changedFiles, commitsOf, diffOf } from '../src/runtime/runs.ts';
import { newRepository } from './helpers/repository.ts';

test('a candidate cannot hide its changes with attributes', () => {
  const repository = newRepository();
  repository.git('switch', '--quiet', '--create', 'change');
  repository.write('.gitattributes', '*.txt -diff\n');
  repository.write('value.txt', 'changed\n');
  repository.commit('Change');

  assert.match(diffOf(repository.directory, 'main', 'change'), /\n-ok\n\+changed\n/);
});

test('the setup of Git on the computer does not change what is shown', () => {
  const repository = newRepository();
  repository.git('switch', '--quiet', '--create', 'change');
  repository.git('mv', 'value.txt', 'moved.txt');
  const commit = repository.commit('Ændring');
  const plain = [diffOf(repository.directory, 'main', 'change'), changedFiles(repository.directory, 'main', 'change'), commitsOf(repository.directory, 'main', 'change')];
  const settings = { 'diff.external': 'automa-no-such-program', 'color.ui': 'always', 'diff.renames': 'false', 'log.showSignature': 'true', 'i18n.logOutputEncoding': 'ISO-8859-1' };
  for (const [name, value] of Object.entries(settings)) repository.git('config', name, value);

  assert.deepEqual([diffOf(repository.directory, 'main', 'change'), changedFiles(repository.directory, 'main', 'change'), commitsOf(repository.directory, 'main', 'change')], plain);
  // A file that is moved away is among the changed files, so moving a check out of the test basis is seen.
  assert.deepEqual(plain[1], ['moved.txt', 'value.txt']);
  assert.deepEqual(plain[2], [{ commit, title: 'Ændring' }]);
});

test('changes of several megabytes can be read', () => {
  const repository = newRepository();
  repository.git('switch', '--quiet', '--create', 'change');
  repository.write('large.txt', 'a line of text\n'.repeat(200_000));
  repository.commit('Change');

  assert.equal(diffOf(repository.directory, 'main', 'change').length > 3_000_000, true);
});
