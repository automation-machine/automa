// What the reviews of the change flow say is wrong, and whether it is what they
// said before. Only what the log records is used, so no worker is asked and a
// replay gives the same answer.

/** A fault a review reports: a finding, or the verdict "not shown" for a criterion. */
export type Fault =
  | { file: string; line?: number | undefined; text: string }
  | { criterion: string; reason: string };

/** A review, as far as its faults go. */
type Reported = {
  findings: { severity: string; file: string; line?: number | undefined; text: string }[];
  verdicts?: { id: string; verdict: string; reason: string }[] | undefined;
};

/** The faults of one review: each finding that is a fault, and each criterion that is not shown. */
export function faultsOf({ findings, verdicts = [] }: Reported): Fault[] {
  return [
    ...findings.filter((finding) => finding.severity === 'fault').map(({ file, line, text }) => ({ file, line, text })),
    ...verdicts.filter((each) => each.verdict === 'not shown').map(({ id, reason }) => ({ criterion: id, reason })),
  ];
}

/** A fault in one line, as the implementer and a judge read it. */
export const writtenFault = (fault: Fault) =>
  'criterion' in fault ? `${fault.criterion} is not shown: ${fault.reason}` : `${fault.file}${fault.line === undefined ? '' : `:${fault.line}`}: ${fault.text}`;

/** A file as Git names it, however the reviewer wrote the path. */
const fileOf = (path: string) => path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');

const wording = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Says whether a fault is one that was reported before. `changed` is the files that rounds of work and moved bases
 * have changed between the candidate the earlier report was about and the one this report is about.
 */
export function sameFault(earlier: Fault, now: Fault, changed: readonly string[]): boolean {
  if ('criterion' in earlier || 'criterion' in now) return 'criterion' in earlier && 'criterion' in now && earlier.criterion === now.criterion;
  const file = fileOf(now.file);
  if (fileOf(earlier.file) !== file) return false;
  if (wording(earlier.text) === wording(now.text)) return true;
  // In a file nobody changed, the lines of the two reports can be compared.
  const otherLines = earlier.line !== undefined && now.line !== undefined && earlier.line !== now.line;
  return !otherLines && !changed.some((path) => fileOf(path) === file);
}
