import { copyFileSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './api.mjs';
import { RUN_DIR, changedPaths } from './git.mjs';
import { writeState } from './state.mjs';

const SCREENSHOTS = ['screenshot.png', 'screenshot.jpg', 'screenshot.webp'];

/** Puts the instruction and screenshot where the agent can read them, as files and nothing else. */
export function prepare(workDir, repo, stateDir) {
  const work = JSON.parse(readFileSync(join(workDir, 'work.json'), 'utf8'));
  const runDir = join(repo, RUN_DIR);
  rmSync(runDir, { recursive: true, force: true });
  const preexisting = changedPaths(repo);
  mkdirSync(runDir);
  copyFileSync(join(workDir, 'instruction.md'), join(runDir, 'instruction.md'));
  if (SCREENSHOTS.includes(work.screenshot)) copyFileSync(join(workDir, work.screenshot), join(runDir, work.screenshot));
  writeState(stateDir, {
    purpose: work.purpose === 'test' ? 'test' : 'change',
    retries: work.retries === 0 || work.retries === 1 ? work.retries : 2,
    preexisting,
    failed: null,
    summary: null,
    files: null,
    problem: null,
    check: null,
  });
}

if (isMain(import.meta)) prepare(process.env.WORK_DIR, process.env.GITHUB_WORKSPACE, process.env.STATE_DIR);
