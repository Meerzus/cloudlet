/** One token of the code: its text and the Shiki theme variable it is coloured with. */
export interface CodeToken {
  readonly content: string;
  readonly color: string;
}

/** The plain text of a line of tokens, as Copy gives it. */
export const codeText = (tokens: readonly CodeToken[]) => tokens.map((token) => token.content).join('');

/** Code longer than this many lines starts folded under Show code: in a demo block, a live example and a Preview. */
export const DEMO_FOLD_LINES = 8;

/** Several codes that share most of their lines: each line once, and every code as the places of its lines. */
export interface CodeTable {
  readonly lines: readonly (readonly CodeToken[])[];
  readonly codes: Readonly<Record<string, readonly number[]>>;
}

/** The lines of one code of a table. */
export function tableCode(table: CodeTable, key: string): readonly (readonly CodeToken[])[] {
  const code = table.codes[key];
  if (!code) throw new Error(`No code "${key}" in the table`);
  return code.map((place) => table.lines[place] ?? []);
}
