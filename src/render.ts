// Writes data as lines a person can read: one field on each line, a list as
// dashes, and what is nested indented under its name. It is used for the
// evidence of a decision request, whatever a flow puts there.
const INDENT = '  ';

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
  const [first = '', ...rest] = text.trimEnd().split('\n');
  return [`${label}${first}`.trimEnd(), ...rest.map((line) => `${continuation}${line}`.trimEnd())];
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
