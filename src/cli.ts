// The command line of Automa. It has one command so far:
//
//   automa check --base <name> [--candidate <name>] [--repository <directory>]
//
// which runs the integration check and exits with 1 when the candidate may
// not be integrated.
import { parseArgs } from 'node:util';
import { flows } from './flows/index.ts';
import { checkIntegration } from './runtime/integration.ts';

const usage = `Usage: automa check --base <name> [--candidate <name>] [--repository <directory>]

Checks that the candidate may be integrated into the base: one of the runs
recorded in .automa/runs/ was accepted for exactly this candidate, under the
policy the base holds.

  --base         The branch or commit the candidate is integrated into.
  --candidate    The branch or commit that is integrated. Default: HEAD.
  --repository   The repository. Default: the current directory.`;

function main(args: string[]): number {
  const [command, ...rest] = args;
  if (command !== 'check') {
    console.error(usage);
    return 2;
  }
  let values;
  try {
    ({ values } = parseArgs({
      args: rest,
      options: { base: { type: 'string' }, candidate: { type: 'string' }, repository: { type: 'string' } },
    }));
  } catch (error) {
    console.error(`${error instanceof Error ? error.message : String(error)}\n\n${usage}`);
    return 2;
  }
  if (values.base === undefined) {
    console.error(`--base is required.\n\n${usage}`);
    return 2;
  }
  const check = checkIntegration({
    repository: values.repository ?? process.cwd(),
    flows,
    candidate: values.candidate ?? 'HEAD',
    base: values.base,
  });
  for (const { path, problems } of check.logs) {
    if (path !== check.accepted?.log) for (const problem of problems) console.log(`${path}: ${problem}`);
  }
  if (check.accepted !== null) console.log(`Accepted by run ${check.accepted.run}, recorded in ${check.accepted.log}.`);
  if (check.problems.length === 0) {
    console.log('The candidate may be integrated.');
    return 0;
  }
  for (const problem of check.problems) console.error(problem);
  console.error('The candidate may not be integrated.');
  return 1;
}

process.exitCode = main(process.argv.slice(2));
