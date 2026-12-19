import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepare } from '../src/prepare.mjs';
import { report, reportOf } from '../src/report.mjs';
import { agentAnswer, resultOf } from '../src/result.mjs';
import { executionFile, repoWith, tempDir, workDir, write } from './support.mjs';

const FAILED = { result: 'agent_failed', summary: null, files: [] };

/** A prepared run, and the result once the agent has answered. */
function prepared(work = {}) {
  const repo = repoWith({ 'src/a.ts': 'a\n' });
  const stateDir = tempDir();
  prepare(workDir(work), repo, stateDir);
  const result = (said = 'Done.', over = {}) => resultOf({ repo, stateDir, outcome: 'success', executionFile: executionFile(stateDir, said), hasToken: true, ...over });
  return { repo, stateDir, result };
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
  write(dir, 'result.json', JSON.stringify({ result: 'no_change', summary: 'Which button?', files: [] }));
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
    body: { result: 'no_change', summary: 'Which button?', files: [] },
    authorization: 'Bearer identity',
  });
  await assert.rejects(report(env, dir, request(500)), /did not take the result \(500\)/);
});

test('a change is reported with its files and the agent’s words', () => {
  const run = prepared();
  write(run.repo, 'src/a.ts', 'blue\n');

  assert.deepEqual(run.result('The button is blue now.'), { result: 'changed', summary: 'The button is blue now.', files: [{ path: 'src/a.ts', content: 'blue\n' }] });
});

test('no change is the agent’s own answer', () => {
  assert.deepEqual(prepared().result('Which button do you mean?'), { result: 'no_change', summary: 'Which button do you mean?', files: [] });
});

test('a change to a workflow is undone before the files are collected', () => {
  const run = prepared();
  write(run.repo, '.github/workflows/evil.yml', 'on: push');

  assert.deepEqual(run.result(), { result: 'no_change', summary: 'Done.', files: [] });
});

test('a connection test reports the agent’s answer and never a file', () => {
  const run = prepared({ purpose: 'test' });
  write(run.repo, 'src/a.ts', 'touched\n');

  assert.deepEqual(run.result('ready'), { result: 'no_change', summary: 'ready', files: [] });
});

test('an agent that failed is told apart from a refused credential', () => {
  const crashed = prepared();
  write(crashed.repo, 'src/a.ts', 'half done\n');
  assert.deepEqual(crashed.result('x', { outcome: 'failure', executionFile: '' }), FAILED);

  const turns = prepared();
  assert.equal(turns.result('x', { executionFile: executionFile(turns.stateDir, '', { subtype: 'error_max_turns', is_error: true }) }).result, 'agent_failed');

  const refused = prepared();
  const expired = executionFile(refused.stateDir, 'API Error: 401 authentication_error: OAuth token has expired', { is_error: true });
  assert.equal(refused.result('x', { outcome: 'failure', executionFile: expired }).result, 'credential_refused');

  assert.equal(prepared().result('x', { outcome: 'skipped', executionFile: '', hasToken: false }).result, 'credential_refused');
});

test('a binary change is reported as unsupported', async () => {
  const { writeFileSync } = await import('node:fs');
  const run = prepared();
  writeFileSync(join(run.repo, 'icon.png'), Buffer.from([0x89, 0x00, 0x01]));

  assert.deepEqual(run.result(), { result: 'unsupported_file', summary: 'Done.', files: [] });
});

test('the agent’s last answer is read from its run log', () => {
  const dir = tempDir();
  assert.deepEqual(agentAnswer(executionFile(dir, '  The title is bigger.  ')).summary, 'The title is bigger.');
  assert.equal(agentAnswer(join(dir, 'none.json')).failed, true);
  write(dir, 'bad.json', 'not json');
  assert.equal(agentAnswer(join(dir, 'bad.json')).failed, true);
});
