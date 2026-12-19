import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { afterAttempt, agentAnswer } from '../src/attempt.mjs';
import { prepare } from '../src/prepare.mjs';
import { report, reportOf } from '../src/report.mjs';
import { resultOf } from '../src/result.mjs';
import { readState } from '../src/state.mjs';
import { NEEDS_FIXED, PASSING, executionFile, repoWith, tempDir, workDir, write } from './support.mjs';

const FAILED = { result: 'agent_failed', summary: null, checkOutput: null, files: [] };

/** A prepared run in a repository whose check is the given script. */
function prepared(check, work = {}) {
  const repo = repoWith({ 'src/a.ts': 'a\n', ...(check === null ? {} : { '.tappify/check.sh': check }) });
  const stateDir = tempDir();
  prepare(workDir(work), repo, stateDir);
  const attempt = (number, said = 'Done.', over = {}) =>
    afterAttempt({ repo, stateDir, attempt: number, outcome: 'success', executionFile: executionFile(stateDir, said), hasToken: true, ...over });
  return { repo, stateDir, attempt, result: () => resultOf(readState(stateDir), repo) };
}

test('a missing fix result is reported as agent_failed', () => {
  assert.deepEqual(reportOf(tempDir()), FAILED);
  const broken = tempDir();
  write(broken, 'result.json', '{"result":"changed"');
  assert.deepEqual(reportOf(broken), FAILED);
  const unknown = tempDir();
  write(unknown, 'result.json', JSON.stringify({ result: 'merged', files: [] }));
  assert.deepEqual(reportOf(unknown), FAILED);
});

test('report sends the result with a fresh token and fails loudly when it is not taken', async () => {
  const dir = tempDir();
  write(dir, 'event.json', JSON.stringify({ client_payload: { fixId: '0f8fad5b-d9cb-469f-a165-70867728950e' } }));
  write(dir, 'result.json', JSON.stringify({ result: 'no_change', summary: 'Which button?', checkOutput: null, files: [] }));
  const env = { GITHUB_EVENT_PATH: join(dir, 'event.json'), ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.test/t?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 's' };
  const sent = [];
  const request = (status) => async (url, init) => {
    if (url.startsWith('https://github.test')) return { ok: true, json: async () => ({ value: 'identity' }) };
    sent.push({ url, body: JSON.parse(init.body), authorization: init.headers.authorization });
    return { ok: status < 300, status };
  };

  assert.equal(await report(env, dir, request(204)), 'no_change');
  assert.deepEqual(sent[0], {
    url: 'https://api.tappify.ai/api/v1/code-fix-runs/0f8fad5b-d9cb-469f-a165-70867728950e/report',
    body: { result: 'no_change', summary: 'Which button?', checkOutput: null, files: [] },
    authorization: 'Bearer identity',
  });
  await assert.rejects(report(env, dir, request(500)), /did not take the result \(500\)/);
});

test('a change that passes the check is reported with its files and the agent’s words', () => {
  const run = prepared(PASSING);
  write(run.repo, 'src/a.ts', 'blue\n');

  assert.equal(run.attempt(1, 'The button is blue now.'), false);
  assert.deepEqual(run.result(), { result: 'changed', summary: 'The button is blue now.', checkOutput: null, files: [{ path: 'src/a.ts', content: 'blue\n' }] });
});

test('no change is the agent’s own answer, and the check is not run', () => {
  const run = prepared('#!/usr/bin/env bash\nexit 1\n');

  assert.equal(run.attempt(1, 'Which button do you mean?'), false);
  assert.deepEqual(run.result(), { result: 'no_change', summary: 'Which button do you mean?', checkOutput: null, files: [] });
});

test('a failed check goes back to the agent, and a later pass is reported as changed', () => {
  const run = prepared(NEEDS_FIXED);
  write(run.repo, 'src/a.ts', 'blue\n');
  assert.equal(run.attempt(1), true);
  assert.match(readState(run.stateDir).check.output, /must say fixed/);

  write(run.repo, 'src/a.ts', 'blue fixed\n');
  assert.equal(run.attempt(2, 'Blue, and the check passes.'), false);
  assert.deepEqual(run.result(), { result: 'changed', summary: 'Blue, and the check passes.', checkOutput: null, files: [{ path: 'src/a.ts', content: 'blue fixed\n' }] });
});

test('the agent gets the check output in a file, and at most two more tries', async () => {
  const { readFileSync } = await import('node:fs');
  const run = prepared(NEEDS_FIXED);
  write(run.repo, 'src/a.ts', 'blue\n');

  assert.equal(run.attempt(1), true);
  assert.match(readFileSync(join(run.repo, '.tappify-run/check-output.txt'), 'utf8'), /must say fixed/);
  assert.equal(run.attempt(2), true);
  assert.equal(run.attempt(3), false);
  const result = run.result();
  assert.equal(result.result, 'check_failed');
  assert.match(result.checkOutput, /must say fixed/);
  assert.deepEqual(result.files, []);
});

test('a check that fails without the change too is reported as already failing', () => {
  const run = prepared('#!/usr/bin/env bash\necho "broken before"; exit 1\n', { retries: 0 });
  write(run.repo, 'src/a.ts', 'blue\n');

  assert.equal(run.attempt(1), false);
  const result = run.result();
  assert.equal(result.result, 'check_already_failing');
  assert.match(result.checkOutput, /broken before/);
});

test('a missing check script fails the check and says so', () => {
  const run = prepared(null, { retries: 0 });
  write(run.repo, 'src/a.ts', 'blue\n');
  run.attempt(1);

  const result = run.result();
  assert.equal(result.result, 'check_already_failing');
  assert.match(result.checkOutput, /check\.sh is missing/);
});

test('a change to the check script is undone before the check runs', () => {
  const run = prepared(NEEDS_FIXED, { retries: 0 });
  write(run.repo, 'src/a.ts', 'blue\n');
  write(run.repo, '.tappify/check.sh', PASSING);
  run.attempt(1);

  assert.equal(run.result().result, 'check_failed');
});

test('a connection test runs the check on the untouched commit', () => {
  const passing = prepared(PASSING, { purpose: 'test' });
  assert.equal(passing.attempt(1, 'ready'), false);
  assert.deepEqual(passing.result(), { result: 'no_change', summary: 'ready', checkOutput: null, files: [] });

  const failing = prepared('#!/usr/bin/env bash\necho nope; exit 1\n', { purpose: 'test' });
  assert.equal(failing.attempt(1, 'ready'), false);
  assert.equal(failing.result().result, 'check_already_failing');
});

test('an agent that failed is told apart from a refused credential', () => {
  const crashed = prepared(PASSING);
  write(crashed.repo, 'src/a.ts', 'half done\n');
  assert.equal(crashed.attempt(1, 'x', { outcome: 'failure', executionFile: '' }), false);
  assert.deepEqual(crashed.result(), FAILED);

  const turns = prepared(PASSING);
  turns.attempt(1, 'x', { executionFile: executionFile(turns.stateDir, '', { subtype: 'error_max_turns', is_error: true }) });
  assert.equal(turns.result().result, 'agent_failed');

  const refused = prepared(PASSING);
  refused.attempt(1, 'x', { outcome: 'failure', executionFile: executionFile(refused.stateDir, 'API Error: 401 authentication_error: OAuth token has expired', { is_error: true }) });
  assert.equal(refused.result().result, 'credential_refused');

  const unset = prepared(PASSING);
  unset.attempt(1, 'x', { outcome: 'skipped', executionFile: '', hasToken: false });
  assert.equal(unset.result().result, 'credential_refused');
});

test('a binary change is reported as unsupported once the check passes', async () => {
  const { writeFileSync } = await import('node:fs');
  const run = prepared(PASSING);
  writeFileSync(join(run.repo, 'icon.png'), Buffer.from([0x89, 0x00, 0x01]));
  run.attempt(1);

  assert.deepEqual(run.result(), { result: 'unsupported_file', summary: 'Done.', checkOutput: null, files: [] });
});

test('the check never sees the runner’s own tokens', async () => {
  const { runCheck } = await import('../src/check.mjs');
  const repo = repoWith({ '.tappify/check.sh': '#!/usr/bin/env bash\necho "[$ACTIONS_RUNTIME_TOKEN][$INPUT_AGENT_TOKEN][$KEPT]"\n' });

  assert.equal(runCheck(repo, { ...process.env, ACTIONS_RUNTIME_TOKEN: 'a', INPUT_AGENT_TOKEN: 'b', KEPT: 'c' }).output.trim(), '[][][c]');
});

test('a check that hangs is stopped and counts as failed', async () => {
  const { runCheck } = await import('../src/check.mjs');
  const repo = repoWith({ '.tappify/check.sh': '#!/usr/bin/env bash\nsleep 30\n' });
  const check = runCheck(repo, process.env, 300);

  assert.equal(check.passed, false);
  assert.match(check.output, /did not finish/);
});

test('the agent’s last answer is read from its run log', () => {
  const dir = tempDir();
  assert.deepEqual(agentAnswer(executionFile(dir, '  The title is bigger.  ')).summary, 'The title is bigger.');
  assert.equal(agentAnswer(join(dir, 'none.json')).failed, true);
  write(dir, 'bad.json', 'not json');
  assert.equal(agentAnswer(join(dir, 'bad.json')).failed, true);
});
