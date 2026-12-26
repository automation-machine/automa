// Writes data as lines a person can read: one field on each line, a list as
// dashes, and what is nested indented under its name. It is used for the
// evidence of a decision request, whatever a flow puts there.
const INDENT = '  ';

/** Text with more lines than this is shortened. The end is kept longest, because a command says there how it went. */
const MOST_LINES = 12;
const FIRST_LINES = 2;

/** The lines of a value. `indent` is how far in they start. */
export function render(value: unknown, indent = ''): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      if (isScalar(item)) return scalar(item, `${indent}- `, `${indent}${INDENT}`);
      const [first = '', ...rest] = render(item, `${indent}${INDENT}`);
      return [`${indent}- ${first.trimStart()}`, ...rest];
    });
  }
  if (isRecord(value)) {
    return Object.entries(value).flatMap(([name, field]) => {
      if (isScalar(field)) return scalar(field, `${indent}${name}: `, `${indent}${INDENT}`);
      if (isEmpty(field)) return [`${indent}${name}: none`];
      // A list of plain values that fits on the line stays on it.
      if (Array.isArray(field) && field.every(isScalar) && field.join(' ').length <= 80 && !field.join('').includes('\n')) {
        return [`${indent}${name}: ${field.join(' ')}`];
      }
      return [`${indent}${name}:`, ...render(field, `${indent}${INDENT}`)];
    });
  }
  return scalar(value, indent, indent);
}

/** A plain value after a label. Text of several lines continues under it. */
function scalar(value: unknown, label: string, continuation: string): string[] {
  const text = value === null ? 'none' : String(value);
  const [first = '', ...rest] = shorten(text.trimEnd().split('\n'));
  return [`${label}${first}`.trimEnd(), ...rest.map((line) => `${continuation}${line}`.trimEnd())];
}

function shorten(lines: string[]): string[] {
  if (lines.length <= MOST_LINES) return lines;
  const last = MOST_LINES - FIRST_LINES - 1;
  const left = lines.length - FIRST_LINES - last;
  return [...lines.slice(0, FIRST_LINES), `[${left} lines left out; the log of the run has them]`, ...lines.slice(-last)];
}

function isScalar(value: unknown): boolean {
  return value === null || typeof value !== 'object';
}

function isEmpty(value: unknown): boolean {
  return Array.isArray(value) ? value.length === 0 : isRecord(value) && Object.keys(value).length === 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A line as it is safe to print. Text from a candidate or an agent can hold
 * characters that make a terminal erase, hide or reorder what a person reads.
 * They are written as codes instead.
 */
export function printable(line: string): string {
  return line.replace(/[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, (character) => {
    return `<U+${character.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}>`;
  });
}

/** A text another wrote, such as a title or a name, on one line. */
export function oneLine(text: string): string {
  return text.replace(/\s*[\r\n]+\s*/g, ' ').trim();
}

/**
 * The lines of a text another wrote, each with a mark in front. The runtime
 * writes no line that starts so, and therefore nothing a worker or a judge
 * wrote can pass for a line of the runtime.
 */
export function quoted(text: string, indent = ''): string[] {
  return text.split(/\r?\n/).map((line) => `${indent}> ${line}`.trimEnd());
}
