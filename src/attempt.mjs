import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './api.mjs';
import { runCheck } from './check.mjs';
import { collect } from './collect.mjs';
import { RUN_DIR, restoreProtected } from './git.mjs';
import { readState, tail, writeState } from './state.mjs';

const MAX_SUMMARY = 20_000;
const MAX_OUTPUT_FOR_AGENT = 30_000;
const CREDENTIAL = /authentication_error|invalid (api key|bearer token|x-api-key)|oauth token|unauthorized|\b401\b|\/login/i;

/** What the agent said last, and whether its run ended in an error. */
export function agentAnswer(executionFile) {
  if (!executionFile || !existsSync(executionFile)) return { summary: null, failed: true, text: '' };
  const text = readFileSync(executionFile, 'utf8');
  try {
    const turns = JSON.parse(text);
    const last = Array.isArray(turns) ? turns.findLast((turn) => turn?.type === 'result') : null;
    if (!last) return { summary: null, failed: true, text };
    const summary = typeof last.result === 'string' && last.result.trim() !== '' ? tail(last.result.trim(), MAX_SUMMARY) : null;
    return { summary, failed: last.is_error === true || (typeof last.subtype === 'string' && last.subtype !== 'success'), text };
  } catch {
    return { summary: null, failed: true, text };
  }
}

/** Runs after each time the agent ran: keeps its answer, undoes protected paths, runs the check. True when the agent should try again. */
export function afterAttempt({ repo, stateDir, attempt, outcome, executionFile, hasToken, env = process.env }) {
  const state = readState(stateDir);
  const answer = agentAnswer(executionFile);
  restoreProtected(repo);

  if (!hasToken || outcome !== 'success' || answer.failed) {
    const refused = !hasToken || CREDENTIAL.test(answer.text.slice(-20_000));
    writeState(stateDir, { ...state, failed: refused ? 'credential_refused' : 'agent_failed', summary: answer.summary ?? state.summary });
    return false;
  }

  const { files, problem } = collect(repo, state.preexisting);
  const next = { ...state, summary: answer.summary ?? state.summary, files, problem };
  if (state.purpose === 'change' && files.length === 0 && problem === null) {
    writeState(stateDir, { ...next, check: null });
    return false;
  }

  const check = runCheck(repo, env);
  writeState(stateDir, { ...next, check });
  const retry = !check.passed && state.purpose === 'change' && attempt <= state.retries;
  if (retry) writeFileSync(join(repo, RUN_DIR, 'check-output.txt'), tail(check.output, MAX_OUTPUT_FOR_AGENT));
  return retry;
}

if (isMain(import.meta)) {
  const { env } = process;
  const retry = afterAttempt({
    repo: env.GITHUB_WORKSPACE,
    stateDir: env.STATE_DIR,
    attempt: Number(env.ATTEMPT),
    outcome: env.AGENT_OUTCOME,
    executionFile: env.EXECUTION_FILE,
    hasToken: env.HAS_TOKEN === 'true',
  });
  appendFileSync(env.GITHUB_OUTPUT, `retry=${retry}\n`);
  console.log(retry ? 'The check failed; the agent gets its output and tries again.' : 'No further attempt.');
}
