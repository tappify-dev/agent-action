import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMain } from './api.mjs';
import { collect } from './collect.mjs';
import { restoreProtected } from './git.mjs';
import { readState, tail } from './state.mjs';

const MAX_SUMMARY = 20_000;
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

/** The one result this run reports: the agent's answer and the files it changed, protected paths put back first. */
export function resultOf({ repo, stateDir, outcome, executionFile, hasToken }) {
  const state = readState(stateDir);
  const answer = agentAnswer(executionFile);
  restoreProtected(repo);

  if (!hasToken || outcome !== 'success' || answer.failed) {
    const refused = !hasToken || CREDENTIAL.test(answer.text.slice(-20_000));
    return { result: refused ? 'credential_refused' : 'agent_failed', summary: answer.summary, files: [] };
  }
  if (state.purpose === 'test') return { result: 'no_change', summary: answer.summary, files: [] };

  const { files, problem } = collect(repo, state.preexisting);
  if (problem) return { result: problem, summary: answer.summary, files: [] };
  return files.length === 0 ? { result: 'no_change', summary: answer.summary, files: [] } : { result: 'changed', summary: answer.summary, files };
}

if (isMain(import.meta)) {
  const { env } = process;
  const result = resultOf({
    repo: env.GITHUB_WORKSPACE,
    stateDir: env.STATE_DIR,
    outcome: env.AGENT_OUTCOME,
    executionFile: env.EXECUTION_FILE,
    hasToken: env.HAS_TOKEN === 'true',
  });
  mkdirSync(env.OUT_DIR, { recursive: true });
  writeFileSync(join(env.OUT_DIR, 'result.json'), JSON.stringify(result));
  console.log(`Result: ${result.result}${result.files.length > 0 ? `, ${result.files.length} file(s)` : ''}.`);
}
