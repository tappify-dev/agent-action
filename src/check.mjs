import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { tail } from './state.mjs';

export const CHECK_SCRIPT = '.tappify/check.sh';
const TIMEOUT_MS = 15 * 60_000;
const MAX_OUTPUT = 100_000;

const withoutRunnerTokens = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !/^(ACTIONS_|INPUT_)/.test(name)));

/** Runs the project's own check. The workflow runs it, not the agent, so the agent cannot claim a pass. */
export function runCheck(repo, env = process.env, timeout = TIMEOUT_MS) {
  if (!existsSync(join(repo, CHECK_SCRIPT))) return { passed: false, output: `${CHECK_SCRIPT} is missing from this commit.` };
  const dir = mkdtempSync(join(tmpdir(), 'tappify-check-'));
  const log = join(dir, 'output.txt');
  const fd = openSync(log, 'w');
  const done = spawnSync('bash', [CHECK_SCRIPT], { cwd: repo, stdio: ['ignore', fd, fd], timeout, env: withoutRunnerTokens(env) });
  closeSync(fd);
  const output = tail(readFileSync(log).toString('utf8'), MAX_OUTPUT);
  rmSync(dir, { recursive: true, force: true });
  if (done.error?.code === 'ETIMEDOUT') return { passed: false, output: `${output}\nThe check did not finish in ${timeout / 60_000} minutes.` };
  return { passed: done.status === 0, output };
}
