import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changedPaths } from './git.mjs';

const MAX_FILES = 50;
const MAX_BYTES = 700_000;

function textOf(bytes) {
  if (bytes.includes(0)) return null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

/** The files the agent changed, each as its whole new text, or the reason they cannot be sent. */
export function collect(repo, preexisting = []) {
  const paths = [...new Set(changedPaths(repo))].filter((path) => !preexisting.includes(path)).sort();
  const files = [];
  let bytes = 0;
  for (const path of paths) {
    const entry = lstatSync(join(repo, path), { throwIfNoEntry: false });
    if (entry === undefined) {
      files.push({ path, content: null });
      continue;
    }
    if (!entry.isFile()) return { files: [], problem: 'unsupported_file' };
    const content = textOf(readFileSync(join(repo, path)));
    if (content === null) return { files: [], problem: 'unsupported_file' };
    bytes += Buffer.byteLength(content, 'utf8');
    files.push({ path, content });
  }
  if (files.length > MAX_FILES || bytes > MAX_BYTES) return { files: [], problem: 'too_large' };
  return { files, problem: null };
}
