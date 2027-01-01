// The command line of Automa. It reads the arguments, calls the command and
// exits with the code the command returns.
import { answer, check, inbox, milestones, next, resume, runs, show, start, UsageError } from './commands.ts';
import type { Context, Options } from './commands.ts';
import { EventRefused } from './kernel/run.ts';
import { printable } from './render.ts';

const usage = `Usage: automa <command> [--repository <directory>]

  start <flow> --<input> <value> ...   Start a run. For pr-review: --candidate <name> --base <name>.
                                       For inbox: --item <name> --base <branch>.
                                       For change: --base <branch>, with --request <text>,
                                       --item <name> of an item that was taken up, or both.
                                       For intake: --kind <idea|task|issue|learning> --text <text>
                                       [--reference <where it came from>]
                                       [--repeats <names>] [--by <name>].
                                       For place: --item <name> --base <branch>, with
                                       --milestone <name> [--before <item>], or without both
                                       to take the item out of its milestone.
  inbox [--decided]                    List what waits for a decision on whether it becomes work,
                                       or what was taken up or dropped.
  milestones --base <branch>           Show the milestones with their items and state, and what
                                       is taken up without a milestone.
  next --base <branch>                 Name the item that comes next.
  runs                                 List the runs and where each one stands.
  show [<run>]                         Show the decision request a run waits on.
  answer [<run>] --option <id> --reason <text> [--by <name>]
                                       Answer the decision request, and go on.
  resume [<run>]                       Take up a run that was interrupted.
  check --base <name> [--candidate <name>]
                                       Check that a candidate may be integrated into the base.

A run is named by its identifier or the start of it. The name may be left out
when one run has not ended, not counting a review that a later run has
decided. The repository is the current directory unless --repository names
another.`;

async function main(args: string[]): Promise<number> {
  // Every option is `--name value` or `--name=value`. What a flow takes as input is not known here.
  const positionals: string[] = [];
  const options: Options = {};
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index] ?? '';
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const [name = '', inline] = arg.slice(2).split(/=(.*)/s, 2);
    // `--decided` says by itself what it means and takes no value.
    const value = inline ?? (name === 'decided' ? '' : args[(index += 1)]);
    if (name === '' || value === undefined) {
      console.error(`${arg} needs a value.\n\n${usage}`);
      return 2;
    }
    options[name] = value;
  }
  const { repository, ...rest } = options;
  const context: Context = { repository: repository ?? process.cwd(), print: (text) => {
      // A message can have lines of its own, and each is made safe to print by itself.
      for (const line of text.split('\n')) console.log(printable(line));
    },
  };
  const [command, name] = positionals;
  try {
    switch (command) {
      case 'start':
        return await start(context, name, rest);
      case 'runs':
        return runs(context);
      case 'show':
        return show(context, name);
      case 'answer':
        return await answer(context, name, rest);
      case 'resume':
        return await resume(context, name);
      case 'inbox':
        return inbox(context, rest);
      case 'milestones':
        return milestones(context, rest);
      case 'next':
        return next(context, rest);
      case 'check':
        return check(context, rest);
      default:
        console.error(usage);
        return 2;
    }
  } catch (error) {
    if (error instanceof UsageError) {
      complain(`${error.message}\n\n${usage}`);
      return 2;
    }
    // A refusal is an answer, not a crash: nothing was recorded.
    if (error instanceof EventRefused) {
      complain(`Refused: ${error.message}`);
      return 1;
    }
    complain(error instanceof Error ? error.message : String(error));
    return 1;
  }
}

process.exitCode = await main(process.argv.slice(2));

function complain(text: string): void {
  for (const line of text.split('\n')) console.error(printable(line));
}
