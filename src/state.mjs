import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const file = (dir) => join(dir, 'state.json');

export const readState = (dir) => JSON.parse(readFileSync(file(dir), 'utf8'));

export function writeState(dir, state) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(file(dir), JSON.stringify(state));
}

/** The end of a text, which is where a failing command says what went wrong. */
export const tail = (text, max) => (text.length > max ? `…${text.slice(text.length - max + 1)}` : text);
