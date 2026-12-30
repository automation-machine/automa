// What the reviews of the change flow say is wrong, and whether it is what they
// said before. Only what the log records is used, so no worker is asked and a
// replay gives the same answer.

/**
 * A fault a review reports in a file. `answered` is there when a review of a correction answered that an earlier
 * fault is not corrected: the fault keeps its file, line and text, and this is the reason of the answer.
 */
export type Finding = { file: string; line?: number | undefined; text: string; answered?: string | undefined; repeats?: string[] | undefined };

/** A fault a review reports: a finding, or the verdict "not shown" for a criterion. */
export type Fault = Finding | { criterion: string; reason: string };

/** A review, as far as its faults go. */
type Reported = {
  findings: { severity: string; file: string; line?: number | undefined; text: string; repeats?: string[] | undefined }[];
  verdicts?: { id: string; verdict: string; reason: string }[] | undefined;
  earlier?: { fault: string; answer: string; reason: string }[] | undefined;
};

/** The name by which a review of a correction is asked about an earlier fault: its place among them. */
export const faultName = (index: number) => `F${index + 1}`;

/**
 * The faults of one review: each finding that is a fault, each earlier fault that is not corrected, and each
 * criterion that is not shown. `earlier` is the faults the review was asked about.
 */
export function faultsOf({ findings, verdicts = [], earlier: answers = [] }: Reported, earlier: readonly Finding[] = []): Fault[] {
  // What a fault was said to repeat stays with it, also when a later review answers that it is not corrected.
  const place = ({ file, line, text, repeats }: Finding): Finding => ({ file, ...(line === undefined ? {} : { line }), text, ...(repeats === undefined ? {} : { repeats }) });
  return [
    ...findings.filter((finding) => finding.severity === 'fault').map(place),
    ...earlier.flatMap((fault, index) => {
      const answer = answers.find((each) => each.fault === faultName(index));
      return answer?.answer === 'not corrected' ? [{ ...place(fault), answered: answer.reason }] : [];
    }),
    ...verdicts.filter((each) => each.verdict === 'not shown').map(({ id, reason }) => ({ criterion: id, reason })),
  ];
}

/** A fault in one line, as the implementer and a judge read it. */
export const writtenFault = (fault: Fault) =>
  'criterion' in fault
    ? `${fault.criterion} is not shown: ${fault.reason}`
    : `${fault.file}${fault.line === undefined ? '' : `:${fault.line}`}: ${fault.text}${fault.answered === undefined ? '' : ` (not corrected: ${fault.answered})`}`;

/** A file as Git names it, however the reviewer wrote the path. */
export const fileOf = (path: string) => path.replaceAll('\\', '/').replace(/^(\.\/)+/, '');

const wording = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Says whether a fault is one that was reported before. `changed` is the files that have changed between the
 * candidate the earlier report was about and the one this report is about. After a moved base the flow holds no
 * earlier fault, so these are the files that rounds of work changed.
 */
export function sameFault(earlier: Fault, now: Fault, changed: readonly string[]): boolean {
  if ('criterion' in earlier || 'criterion' in now) return 'criterion' in earlier && 'criterion' in now && earlier.criterion === now.criterion;
  const file = fileOf(now.file);
  if (fileOf(earlier.file) !== file) return false;
  // A fault that was answered as not corrected is reported in the words of that answer.
  if (wording(earlier.answered ?? earlier.text) === wording(now.answered ?? now.text)) return true;
  // In a file nobody changed, the lines of the two reports can be compared.
  const otherLines = earlier.line !== undefined && now.line !== undefined && earlier.line !== now.line;
  return !otherLines && !changed.some((path) => fileOf(path) === file);
}
