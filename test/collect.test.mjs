import assert from 'node:assert/strict';
import { rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { collect } from '../src/collect.mjs';
import { restoreProtected } from '../src/git.mjs';
import { repoWith, run, write } from './support.mjs';

const start = () => repoWith({ 'src/a.ts': 'a\n', 'src/gone.ts': 'gone\n', 'src/old name.ts': 'moved\n', '.gitignore': 'node_modules\n', '.github/workflows/ci.yml': 'on: push\n' });

test('reports a changed, a new, a deleted and a renamed file', () => {
  const repo = start();
  write(repo, 'src/a.ts', 'a changed\n');
  write(repo, 'src/new.ts', 'new\n');
  rmSync(join(repo, 'src/gone.ts'));
  run(repo, 'mv', 'src/old name.ts', 'src/new name.ts');

  assert.deepEqual(collect(repo), {
    problem: null,
    files: [
      { path: 'src/a.ts', content: 'a changed\n' },
      { path: 'src/gone.ts', content: null },
      { path: 'src/new name.ts', content: 'moved\n' },
      { path: 'src/new.ts', content: 'new\n' },
      { path: 'src/old name.ts', content: null },
    ],
  });
});

test('ignores git-ignored files, the run folder and what was already changed before the agent ran', () => {
  const repo = start();
  write(repo, 'node_modules/x/index.js', 'x');
  write(repo, '.tappify-run/instruction.md', 'text');
  write(repo, 'package-lock.json', '{}');
  write(repo, 'src/a.ts', 'a changed\n');

  assert.deepEqual(collect(repo, ['package-lock.json']), { problem: null, files: [{ path: 'src/a.ts', content: 'a changed\n' }] });
});

test('nothing changed gives no files', () => {
  assert.deepEqual(collect(start()), { problem: null, files: [] });
});

test('marks a binary file, text that is not UTF-8, and a link', () => {
  const binary = start();
  writeFileSync(join(binary, 'icon.png'), Buffer.from([0x89, 0x50, 0x00, 0x01]));
  assert.deepEqual(collect(binary), { problem: 'unsupported_file', files: [] });

  const latin = start();
  writeFileSync(join(latin, 'src/a.ts'), Buffer.from([0x63, 0x61, 0x66, 0xe9]));
  assert.deepEqual(collect(latin), { problem: 'unsupported_file', files: [] });

  const linked = start();
  symlinkSync('/etc/hosts', join(linked, 'hosts'));
  assert.deepEqual(collect(linked), { problem: 'unsupported_file', files: [] });
});

test('refuses more than 50 files or more than 700,000 bytes', () => {
  const many = start();
  for (let index = 0; index < 51; index += 1) write(many, `src/f${index}.ts`, 'x');
  assert.deepEqual(collect(many), { problem: 'too_large', files: [] });

  const big = start();
  write(big, 'src/a.ts', 'x'.repeat(700_001));
  assert.deepEqual(collect(big), { problem: 'too_large', files: [] });
});

test('protected paths are put back and new files in them removed', () => {
  const repo = start();
  write(repo, '.github/workflows/ci.yml', 'on: pull_request_target\n');
  write(repo, '.github/workflows/evil.yml', 'on: push');
  write(repo, '.github/actions/own/action.yml', 'x');
  write(repo, '.tappify/project.json', '{}');
  write(repo, 'src/a.ts', 'kept\n');
  restoreProtected(repo);

  assert.deepEqual(collect(repo), { problem: null, files: [{ path: 'src/a.ts', content: 'kept\n' }] });
});
