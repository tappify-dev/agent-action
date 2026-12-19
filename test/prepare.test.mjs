import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { claim, pictureKind, workOf } from '../src/claim.mjs';
import { prepare } from '../src/prepare.mjs';
import { readState } from '../src/state.mjs';
import { repoWith, tempDir, workDir, write } from './support.mjs';

const FIX = '0f8fad5b-d9cb-469f-a165-70867728950e';
const REF = 'a'.repeat(40);
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const INSTRUCTION = 'Change it. <feedback>$(rm -rf /) ${{ secrets.X }}</feedback>';

function runner({ fixId = FIX, answer, screenshot = PNG } = {}) {
  const dir = tempDir();
  write(dir, 'event.json', JSON.stringify({ client_payload: { fixId } }));
  write(dir, 'output', '');
  const env = {
    GITHUB_EVENT_PATH: join(dir, 'event.json'),
    GITHUB_OUTPUT: join(dir, 'output'),
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://github.test/token?x=1',
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'runner-secret',
    AGENT: 'claude',
  };
  const calls = [];
  const request = async (url, init = {}) => {
    calls.push({ url, init });
    if (url.startsWith('https://github.test/token')) return { ok: true, json: async () => ({ value: 'identity-token' }) };
    if (url.endsWith('/claim')) return { ok: true, json: async () => answer };
    if (url === 'https://files.test/shot') return { ok: true, arrayBuffer: async () => screenshot };
    return { ok: false, status: 404 };
  };
  return { dir, env, calls, request };
}

const work = (over = {}) => ({ purpose: 'change', agent: 'claude', ref: REF, maxRetries: 2, instruction: INSTRUCTION, screenshotUrl: 'https://files.test/shot', ...over });

test('claim asks for a token for this fix only and sends it to the claim route', async () => {
  const { env, calls, request } = runner({ answer: work() });
  const claimed = await claim(env, tempDir(), request);

  const runUrl = `https://api.tappify.ai/code-fix-runs/${FIX}`;
  assert.equal(calls[0].url, `https://github.test/token?x=1&audience=${encodeURIComponent(runUrl)}`);
  assert.equal(calls[0].init.headers.authorization, 'Bearer runner-secret');
  assert.equal(calls[1].url, `https://api.tappify.ai/api/v1/code-fix-runs/${FIX}/claim`);
  assert.equal(calls[1].init.headers.authorization, 'Bearer identity-token');
  assert.deepEqual(claimed, { ref: REF, purpose: 'change', screenshot: true, screenshotMissing: false });
});

test('the instruction is written to a file and nowhere else', async () => {
  const { env, request } = runner({ answer: work() });
  const dir = tempDir();
  const claimed = await claim(env, dir, request);

  assert.equal(readFileSync(join(dir, 'instruction.md'), 'utf8'), INSTRUCTION);
  assert.deepEqual(readdirSync(dir).sort(), ['instruction.md', 'screenshot.png', 'work.json']);
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'work.json'), 'utf8')), { purpose: 'change', retries: 2, screenshot: 'screenshot.png' });
  assert.ok(!JSON.stringify(claimed).includes('feedback'));
  assert.ok(!JSON.stringify(env).includes('feedback'));
});

test('prepare copies the files into the run folder and records what was already changed', () => {
  const repo = repoWith({ 'src/a.ts': 'a\n' });
  write(repo, 'package-lock.json', '{}');
  const state = tempDir();
  prepare(workDir({ screenshot: 'screenshot.png' }), repo, state);

  assert.equal(readFileSync(join(repo, '.tappify-run/instruction.md'), 'utf8'), 'Make the button blue.');
  assert.ok(existsSync(join(repo, '.tappify-run/screenshot.png')));
  assert.deepEqual(readState(state), { purpose: 'change', retries: 2, preexisting: ['package-lock.json'], failed: null, summary: null, files: null, problem: null, check: null });
});

test('prepare copies no file it was not told is a screenshot', () => {
  const repo = repoWith({ 'src/a.ts': 'a\n' });
  const dir = workDir();
  write(dir, 'work.json', JSON.stringify({ purpose: 'change', retries: 9, screenshot: '../../etc/passwd' }));
  const state = tempDir();
  prepare(dir, repo, state);

  assert.deepEqual(readdirSync(join(repo, '.tappify-run')), ['instruction.md']);
  assert.equal(readState(state).retries, 2);
});

test('a screenshot that is missing, too big or not a picture is left out, and the fix goes on', async () => {
  for (const screenshot of [Buffer.from('<html>'), Buffer.alloc(10_000_001, 1)]) {
    const { env, request } = runner({ answer: work(), screenshot });
    const dir = tempDir();
    const claimed = await claim(env, dir, request);
    assert.deepEqual([claimed.screenshot, claimed.screenshotMissing], [false, true]);
    assert.deepEqual(readdirSync(dir).sort(), ['instruction.md', 'work.json']);
  }
  const none = runner({ answer: work({ screenshotUrl: null }) });
  assert.equal((await claim(none.env, tempDir(), none.request)).screenshotMissing, false);
});

test('claim refuses an answer it cannot use', async () => {
  assert.throws(() => workOf(work({ ref: 'main; rm -rf /' }), 'claude'), /commit/);
  assert.throws(() => workOf(work({ purpose: 'deploy' }), 'claude'), /purpose/);
  assert.throws(() => workOf(work({ agent: 'codex' }), 'claude'), /codex/);
  assert.throws(() => workOf(work({ instruction: '' }), 'claude'), /instruction/);
  assert.equal(workOf(work({ maxRetries: 99 }), 'claude').retries, 2);
});

test('a run that Tappify did not start, or a refusal, stops before anything is written', async () => {
  const stranger = runner({ fixId: '../admin', answer: work() });
  await assert.rejects(claim(stranger.env, tempDir(), stranger.request), /not started by Tappify/);
  assert.equal(stranger.calls.length, 0);

  const refused = runner({ answer: work() });
  const request = async (url, init) => (url.endsWith('/claim') ? { ok: false, status: 401 } : refused.request(url, init));
  await assert.rejects(claim(refused.env, tempDir(), request), /refused this run \(401\)/);
});

test('TAPPIFY_API_URL moves both the audience and the call, and must be https', async () => {
  const staging = runner({ answer: work() });
  await claim({ ...staging.env, TAPPIFY_API_URL: 'https://staging.api.tappify.ai/' }, tempDir(), staging.request);
  assert.equal(staging.calls[1].url, `https://staging.api.tappify.ai/api/v1/code-fix-runs/${FIX}/claim`);

  const plain = runner({ answer: work() });
  await assert.rejects(claim({ ...plain.env, TAPPIFY_API_URL: 'http://evil.test' }, tempDir(), plain.request), /https/);
});

test('pictures are told apart by their first bytes', () => {
  assert.equal(pictureKind(PNG), 'png');
  assert.equal(pictureKind(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'jpg');
  assert.equal(pictureKind(Buffer.from('RIFF0000WEBPVP8 ', 'latin1')), 'webp');
  assert.equal(pictureKind(Buffer.from('GIF89a')), null);
});
