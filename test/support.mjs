import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const tempDir = () => realpathSync(mkdtempSync(join(tmpdir(), 'agent-action-')));

export function write(root, path, content, mode) {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), content, mode ? { mode } : undefined);
}

export const run = (repo, ...args) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' });

/** A repository with one commit holding these files. */
export function repoWith(files) {
  const repo = tempDir();
  run(repo, 'init', '-q', '-b', 'main');
  for (const [path, content] of Object.entries(files)) write(repo, path, content);
  run(repo, 'add', '-A');
  run(repo, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '-m', 'start');
  return repo;
}

export function executionFile(dir, result, extra = {}) {
  const path = join(dir, `execution-${Math.random().toString(36).slice(2)}.json`);
  writeFileSync(path, JSON.stringify([{ type: 'system' }, { type: 'result', subtype: 'success', is_error: false, result, ...extra }]));
  return path;
}

/** A work folder as the claim job leaves it. */
export function workDir({ purpose = 'change', screenshot = null } = {}) {
  const dir = tempDir();
  write(dir, 'instruction.md', 'Make the button blue.');
  if (screenshot) write(dir, screenshot, 'picture');
  write(dir, 'work.json', JSON.stringify({ purpose, screenshot }));
  return dir;
}
