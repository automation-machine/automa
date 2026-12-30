// Reads JavaScript and TypeScript as far as controlled faults need it: where
// the tests of a file are, and which places of a file can be given a fault.
// Everything here works on text. It is a small scanner and not a parser: it
// skips strings, comments and regular expressions and matches brackets. JSX is
// not read. docs/change-flow.md says what this does not cover.
import { stripTypeScriptTypes } from 'node:module';

/** The files that can be read: JavaScript and TypeScript, without JSX and without declarations of types. */
export const isCode = (path: string) => /\.[cm]?[jt]s$/i.test(path) && !/\.d\.[cm]?ts$/i.test(path);

/**
 * The text of a file with its types replaced by spaces, so that every place keeps its position and nothing in a type
 * is taken for code. Null when the types cannot be replaced so.
 */
export function withoutTypes(path: string, text: string): string | null {
  if (!/ts$/i.test(path)) return text;
  try {
    const stripped = stripTypeScriptTypes(text);
    return stripped.length === text.length ? stripped : null;
  } catch {
    return null;
  }
}

type Token = {
  type: 'word' | 'number' | 'string' | 'template' | 'regex' | 'punct';
  text: string;
  start: number;
  end: number;
  /** Whether a line break stands between this token and the one before. */
  newline: boolean;
};

const PUNCTUATORS = [
  '>>>=', '...', '===', '!==', '>>>', '<<=', '>>=', '**=', '&&=', '||=', '??=',
  '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**',
];

/** The words after which an expression starts, so that a `/` there opens a regular expression. */
const BEFORE_EXPRESSION = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

const WORD = /[\p{ID_Start}$_\\][\p{ID_Continue}$\\\u200c\u200d]*/uy;
const NUMBER = /\.?\d[\w.]*/y;
const STRING = /"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'/y;
const REGEX = /\/(?![*/])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\[\n])+\/[a-z]*/y;
const SPACE = /(?:\s|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))+/y;

const matchAt = (pattern: RegExp, text: string, at: number): string | null => {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? null;
};

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  let at = source.startsWith('#!') ? source.indexOf('\n') + 1 || source.length : 0;
  let newline = false;
  const push = (type: Token['type'], end: number) => {
    tokens.push({ type, text: source.slice(at, end), start: at, end, newline });
    newline = false;
    at = end;
  };
  /** A piece of a template, from a backtick or the end of an expression in it to the next expression or the end. */
  const chunk = () => {
    let end = at + 1;
    while (end < source.length && source[end] !== '`' && !source.startsWith('${', end)) end += source[end] === '\\' ? 2 : 1;
    const open = source.startsWith('${', end);
    push('template', Math.min(source.length, end + (open ? 2 : 1)));
    return open;
  };
  const expressionAllowed = () => {
    const last = tokens.at(-1);
    if (last === undefined) return true;
    if (last.type === 'punct') return ![')', ']', '++', '--'].includes(last.text);
    if (last.type === 'template') return last.text.endsWith('${');
    return last.type === 'word' && BEFORE_EXPRESSION.has(last.text);
  };
  /** Reads tokens up to the end, or, inside a template, up to the brace that closes the expression. */
  const read = (inTemplate: boolean) => {
    let depth = 0;
    while (at < source.length) {
      const space = matchAt(SPACE, source, at);
      if (space !== null) {
        newline ||= space.includes('\n');
        at += space.length;
        continue;
      }
      const first = source[at]!;
      if (inTemplate && first === '}' && depth === 0) return;
      if (first === '`') {
        template();
        continue;
      }
      const string = matchAt(STRING, source, at);
      if (string !== null) push('string', at + string.length);
      else {
        const regex = first === '/' && expressionAllowed() ? matchAt(REGEX, source, at) : null;
        const number = matchAt(NUMBER, source, at);
        const word = matchAt(WORD, source, at);
        if (regex !== null) push('regex', at + regex.length);
        else if (number !== null) push('number', at + number.length);
        else if (word !== null) push('word', at + word.length);
        else {
          if (first === '{') depth += 1;
          if (first === '}') depth -= 1;
          push('punct', at + (PUNCTUATORS.find((each) => source.startsWith(each, at))?.length ?? 1));
        }
      }
    }
  };
  const template = () => {
    let open = chunk();
    while (open) {
      read(true);
      if (at >= source.length) return;
      open = chunk();
    }
  };
  read(false);
  return tokens;
}

type Scanned = { tokens: Token[]; match: Map<number, number> };

/** The tokens of a text, with the place of the other bracket for each bracket that has one. */
function scan(source: string): Scanned {
  const tokens = tokenize(source);
  const match = new Map<number, number>();
  const open: number[] = [];
  tokens.forEach((token, index) => {
    if (token.type !== 'punct') return;
    if (['(', '[', '{'].includes(token.text)) open.push(index);
    else if ([')', ']', '}'].includes(token.text)) {
      const other = open.pop();
      if (other !== undefined) {
        match.set(other, index);
        match.set(index, other);
      }
    }
  });
  return { tokens, match };
}

function endsValue(token: Token): boolean {
  if (token.type === 'punct') return [')', ']', '}', '++', '--'].includes(token.text);
  if (token.type === 'template') return !token.text.endsWith('${');
  return token.type !== 'word' || !BEFORE_EXPRESSION.has(token.text);
}

const continues = (token: Token) =>
  (token.type === 'punct' && !['{', '}', '!', '~', '++', '--'].includes(token.text)) || (token.type === 'word' && (token.text === 'in' || token.text === 'instanceof'));

/** The last token of the expression that starts at `from`, or `from - 1` when there is none. */
function expressionEnd({ tokens }: Scanned, from: number, stopAtComma: boolean): number {
  let depth = 0;
  let index = from;
  for (; index < tokens.length; index += 1) {
    const token = tokens[index]!;
    if (depth === 0) {
      if (token.type === 'punct' && [';', ')', ']', '}'].includes(token.text)) break;
      if (stopAtComma && token.text === ',') break;
      if (index > from && token.newline && endsValue(tokens[index - 1]!) && !continues(token)) break;
    }
    if (token.type === 'punct' && ['(', '[', '{'].includes(token.text)) depth += 1;
    else if (token.type === 'punct' && [')', ']', '}'].includes(token.text)) depth -= 1;
    else if (token.type === 'template') depth += (token.text.endsWith('${') ? 1 : 0) - (token.text.startsWith('}') ? 1 : 0);
  }
  return index - 1;
}

/** The parts of a text that are the body of a function. */
function functionBodies(scanned: Scanned): { start: number; end: number }[] {
  const { tokens, match } = scanned;
  const bodies: { start: number; end: number }[] = [];
  tokens.forEach((token, index) => {
    const before = tokens[index - 1];
    if (token.text === '=>' && tokens[index + 1] !== undefined && tokens[index + 1]!.text !== '{') {
      const last = expressionEnd(scanned, index + 1, true);
      if (last > index) bodies.push({ start: tokens[index + 1]!.start, end: tokens[last]!.end });
      return;
    }
    if (token.text !== '{' || token.type !== 'punct' || before === undefined) return;
    let isBody = before.text === '=>';
    if (before.text === ')') {
      const open = match.get(index - 1) ?? 0;
      const name = tokens[open - 1];
      // A function, or a method by its name: not the block of a statement, and not what a class extends.
      isBody =
        name !== undefined &&
        (name.text === '*' || name.text === ']' || name.type === 'string' || name.type === 'number' || (name.type === 'word' && !['if', 'for', 'while', 'switch', 'catch', 'with', 'await'].includes(name.text))) &&
        tokens[open - 2]?.text !== 'extends';
    }
    const close = match.get(index);
    if (isBody && close !== undefined) bodies.push({ start: token.start, end: tokens[close]!.end });
  });
  return bodies;
}

/** A place that can be given a fault: what stands from `start` to `end` becomes `replacement`. */
export type Place = { start: number; end: number; replacement: string };

const OPPOSITE: Record<string, string> = { '==': '!=', '!=': '==', '===': '!==', '!==': '===', '<': '>=', '>=': '<', '>': '<=', '<=': '>', '&&': '||', '||': '&&' };

/**
 * Where a value ends in the text as it is. A type behind it, as in `x as T`, `x satisfies T` or `x!`, is blank in the
 * text without types: what was blanked from `end` up to the next token belongs to the value. Such a type starts on the
 * line the value ends on, so a declaration of a type on a later line is not taken with it.
 */
function endWithTypes(code: string, text: string, end: number, next: number): number {
  let first = end;
  while (first < next && text[first] === code[first]) first += 1;
  if (first === next || code.slice(end, first).includes('\n')) return end;
  let last = next;
  while (text[last - 1] === code[last - 1]) last -= 1;
  return last;
}

/**
 * The places of a text without types that can be given a fault, inside a function, in the order of the text. `text` is
 * the text as it is, with the same positions: the places are meant to be replaced in it.
 */
export function placesOf(source: string, text: string = source): Place[] {
  const scanned = scan(source);
  const { tokens, match } = scanned;
  const found: Place[] = [];
  const replace = (from: Token, to: Token, replacement: string) => found.push({ start: from.start, end: to.end, replacement });
  tokens.forEach((token, index) => {
    const before = tokens[index - 1];
    const after = tokens[index + 1];
    const isMember = before?.text === '.' || before?.text === '?.';
    if (token.type === 'punct') {
      const opposite = OPPOSITE[token.text];
      if (opposite !== undefined) replace(token, token, opposite);
      return;
    }
    if (token.type !== 'word' || isMember) return;
    if (token.text === 'true' || token.text === 'false') {
      // A name of a property is no value.
      if (!(after?.text === ':' && (before?.text === '{' || before?.text === ','))) replace(token, token, token.text === 'true' ? 'false' : 'true');
    } else if (token.text === 'if' && after?.text === '(') {
      const close = match.get(index + 1);
      if (close !== undefined && close > index + 2) {
        const [from, to] = [tokens[index + 2]!, tokens[close - 1]!];
        replace(from, to, `!(${source.slice(from.start, to.end)})`);
      }
    } else if (token.text === 'return' && after !== undefined && !after.newline && ![';', '}', ':'].includes(after.text)) {
      // A method that is named return has parameters and a body after its name.
      if (after.text === '(' && tokens[(match.get(index + 1) ?? tokens.length) + 1]?.text === '{') return;
      const last = expressionEnd(scanned, index + 1, false);
      if (last > index && !(last === index + 1 && after.text === 'undefined')) {
        const end = endWithTypes(source, text, tokens[last]!.end, tokens[last + 1]?.start ?? source.length);
        found.push({ start: token.start, end, replacement: 'return' });
      }
    }
  });
  const bodies = functionBodies(scanned);
  return found.filter((place) => bodies.some((body) => place.start >= body.start && place.end <= body.end)).sort((one, other) => one.start - other.start || one.end - other.end);
}

/** A test of a file of tests. */
export type TestCase = {
  /** The names of the groups around the test and its own, the outermost first. A computed name stands as it is written. */
  names: string[];
  /** Whether one of the names is computed. */
  computed: boolean;
  /** The call of the test as it is written. */
  text: string;
  /** The same without the name. */
  rest: string;
  line: number;
};

const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', 0: '\0', '\n': '' };

const unescaped = (text: string) =>
  text.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|\r\n|[\s\S])/g, (_, escape: string) => {
    if (escape.length > 2 && escape !== '\r\n') return String.fromCodePoint(Math.min(0x10ffff, parseInt(escape.replace(/[ux{}]/g, ''), 16)));
    return escape === '\r\n' ? '' : (ESCAPES[escape] ?? escape);
  });

/** The line of a position, counted from 1. */
export const lineAt = (text: string, position: number) => text.slice(0, position).split('\n').length;

/**
 * The tests of a file: each call of `test` or `it`, with the groups around it. A test inside another test belongs to
 * the outer one. `code` is the text without its types, and `text` the text as it is, with the same positions.
 */
export function testsOf(code: string, text: string): TestCase[] {
  const scanned = scan(code);
  const { tokens, match } = scanned;
  type Call = { group: boolean; start: number; end: number; name: string; computed: boolean; nameStart: number; nameEnd: number };
  const calls: Call[] = [];
  tokens.forEach((token, index) => {
    if (token.type !== 'word' || !['test', 'it', 'describe', 'suite'].includes(token.text)) return;
    if (['.', '?.', 'function'].includes(tokens[index - 1]?.text ?? '')) return;
    let open = index + 1;
    if (tokens[open]?.text === '.' && ['skip', 'only', 'todo'].includes(tokens[open + 1]?.text ?? '')) open += 2;
    const close = tokens[open]?.text === '(' ? match.get(open) : undefined;
    // What has a body after its parameters is a method of that name, and no call.
    if (close === undefined || close === open + 1 || tokens[close + 1]?.text === '{') return;
    const first = tokens[open + 1]!;
    const alone = tokens[open + 2]?.text === ',' || tokens[open + 2]?.text === ')';
    const literal = alone && (first.type === 'string' || (first.type === 'template' && first.text.startsWith('`') && first.text.endsWith('`')));
    const last = tokens[Math.max(open + 1, expressionEnd(scanned, open + 1, true))]!;
    calls.push({
      group: token.text === 'describe' || token.text === 'suite',
      start: token.start,
      end: tokens[close]!.end,
      name: literal ? unescaped(first.text.slice(1, -1)) : text.slice(first.start, last.end).slice(0, 200),
      computed: !literal,
      nameStart: first.start,
      nameEnd: last.end,
    });
  });
  const around = (call: Call, others: Call[]) => others.filter((other) => other !== call && other.start <= call.start && other.end >= call.end);
  const groups = calls.filter((call) => call.group);
  const tests = calls.filter((call) => !call.group);
  return tests
    .filter((call) => around(call, tests).length === 0)
    .map((call) => {
      const path = [...around(call, groups), call];
      return {
        names: path.map(({ name }) => name),
        computed: path.some(({ computed }) => computed),
        text: text.slice(call.start, call.end).replace(/\r\n/g, '\n'),
        rest: (text.slice(call.start, call.nameStart) + text.slice(call.nameEnd, call.end)).replace(/\r\n/g, '\n'),
        line: lineAt(text, call.start),
      };
    });
}
