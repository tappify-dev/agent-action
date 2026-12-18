import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './api.mjs';
import { runCheck } from './check.mjs';
import { RUN_DIR, git } from './git.mjs';
import { readState } from './state.mjs';

const NOTHING = { summary: null, checkOutput: null, files: [] };

/** Whether the check fails on the commit as it was, with the agent's change set aside. */
function failsWithoutTheChange(repo, env) {
  rmSync(join(repo, RUN_DIR), { recursive: true, force: true });
  git(repo, ['-c', 'user.name=Tappify', '-c', 'user.email=tappify@users.noreply.github.com', 'stash', 'push', '--include-untracked', '--quiet']);
  return runCheck(repo, env);
}

/** The one result this run reports. */
export function resultOf(state, repo, env = process.env) {
  const told = { ...NOTHING, summary: state.summary };
  if (state.failed) return { ...told, result: state.failed };
  if (state.check === null) return { ...told, result: 'no_change' };
  if (state.check.passed) {
    if (state.purpose === 'test') return { ...told, result: 'no_change' };
    return state.problem ? { ...told, result: state.problem } : { ...told, result: 'changed', files: state.files };
  }
  if (state.purpose === 'test' || (state.files.length === 0 && state.problem === null))
    return { ...told, result: 'check_already_failing', checkOutput: state.check.output };
  const before = failsWithoutTheChange(repo, env);
  return before.passed
    ? { ...told, result: 'check_failed', checkOutput: state.check.output }
    : { ...told, result: 'check_already_failing', checkOutput: before.output };
}

if (isMain(import.meta)) {
  const { env } = process;
  const result = resultOf(readState(env.STATE_DIR), env.GITHUB_WORKSPACE);
  mkdirSync(env.OUT_DIR, { recursive: true });
  writeFileSync(join(env.OUT_DIR, 'result.json'), JSON.stringify(result));
  console.log(`Result: ${result.result}${result.files.length > 0 ? `, ${result.files.length} file(s)` : ''}.`);
}
