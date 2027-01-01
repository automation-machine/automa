// The environment of a command that runs on the code of a candidate. The
// runtime's own environment can hold the key of a model or the token of a
// provider, so such a command is given only the common variables and those the
// policy of its flow names. This hands no key out. It does not isolate the
// command, which runs as the same user as the runtime.
import { z } from 'zod';

/** The variables every command is given, beside those whose name begins with LC_. */
const COMMON = [
  'PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'TZ', 'LANG', 'LANGUAGE',
  'TMPDIR', 'TEMP', 'TMP',
  'PATHEXT', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'OS',
  'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME', 'USERDOMAIN', 'LOGONSERVER',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'ALLUSERSPROFILE',
  'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMW6432',
  'COMMONPROGRAMFILES', 'COMMONPROGRAMFILES(X86)', 'COMMONPROGRAMW6432',
  'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS',
];

/**
 * The setting of a policy. It holds names and never values, because a policy is committed and recorded in the log.
 * No default: the integration check compares the recorded policy with the file as it is.
 */
export const environment = z
  .array(z.string().regex(/^[^=\u0000]+$/, 'expected the name of a variable, without a value'))
  .describe(
    'The names of the environment variables a command on a candidate is given beside the common ones, such as PATH and HOME. Names and never values. The candidate can read what is named, and what a check prints is kept in the log.',
  )
  .optional();

/**
 * What a command is given of the runtime's environment: the common variables and the named ones, each with the value
 * the runtime has. A named one the runtime does not have is left out. Windows does not tell names apart by their case.
 */
export function environmentFor(own: NodeJS.ProcessEnv, names: string[] = [], platform: NodeJS.Platform = process.platform): NodeJS.ProcessEnv {
  const fold = platform === 'win32' ? (name: string) => name.toUpperCase() : (name: string) => name;
  const given = new Set([...COMMON, ...names].map(fold));
  return Object.fromEntries(Object.entries(own).filter(([name]) => given.has(fold(name)) || fold(name).startsWith('LC_')));
}
