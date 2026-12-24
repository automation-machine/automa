// A host that publishes nowhere but on this computer. Automa has no adapter
// for a real host yet, so a decision is kept as a file in the repository's Git
// directory: outside the working tree, never committed and never pushed. It
// answers for a key like any host, so an interrupted run publishes once.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { git } from './git.ts';
import type { Host } from './host.ts';

export function localHost(repository: string): Host {
  const fileOf = (key: string) => {
    const gitDirectory = git(repository, ['rev-parse', '--git-dir']).trim();
    const directory = join(isAbsolute(gitDirectory) ? gitDirectory : join(repository, gitDirectory), 'automa', 'publications');
    mkdirSync(directory, { recursive: true });
    return join(directory, `${key.replaceAll(/[^A-Za-z0-9-]/g, '-')}.json`);
  };
  return {
    find: async (key) => (existsSync(fileOf(key)) ? { reference: JSON.parse(readFileSync(fileOf(key), 'utf8')).reference } : null),
    async publish(key, publication) {
      const file = fileOf(key);
      const reference = `local:${file}`;
      writeFileSync(file, `${JSON.stringify({ key, reference, publication }, null, 2)}\n`);
      return { reference };
    },
  };
}
