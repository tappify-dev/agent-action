import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { callTappify, isMain, step } from './api.mjs';

const PURPOSES = ['change', 'test'];
const MAX_SCREENSHOT_BYTES = 10_000_000;
const MAX_RETRIES = 2;

/** The picture's file extension from its first bytes; null when it is not a picture an agent can read. */
export function pictureKind(bytes) {
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpg';
  if (bytes.length >= 12 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** What Tappify answered, checked before any of it is used in a later step. */
export function workOf(answer, agent) {
  const { purpose, ref, instruction, maxRetries, screenshotUrl } = answer ?? {};
  if (!PURPOSES.includes(purpose)) throw new Error('Tappify answered with an unknown purpose.');
  if (typeof ref !== 'string' || !/^[0-9a-f]{40}$/.test(ref)) throw new Error('Tappify answered without a commit to check out.');
  if (typeof instruction !== 'string' || instruction === '') throw new Error('Tappify answered without an instruction.');
  if (answer.agent !== agent) throw new Error(`This workflow runs ${agent}, and the fix asks for ${String(answer.agent)}.`);
  const retries = Number.isInteger(maxRetries) ? Math.max(0, Math.min(maxRetries, MAX_RETRIES)) : MAX_RETRIES;
  return { purpose, ref, instruction, retries, screenshotUrl: typeof screenshotUrl === 'string' ? screenshotUrl : null };
}

async function screenshotOf(url, request) {
  if (url === null || !/^https:\/\//.test(url)) return null;
  try {
    const answer = await request(url);
    if (!answer.ok) return null;
    const bytes = Buffer.from(await answer.arrayBuffer());
    const kind = bytes.length <= MAX_SCREENSHOT_BYTES ? pictureKind(bytes) : null;
    return kind && { name: `screenshot.${kind}`, bytes };
  } catch {
    return null;
  }
}

/** Claims the fix and saves what the agent needs as files. The instruction goes to a file only: never to an output, a variable or the log. */
export async function claim(env, workDir, request = fetch) {
  const answer = await callTappify(env, 'claim', {}, request);
  if (!answer.ok) throw new Error(`Tappify refused this run (${answer.status}).`);
  const work = workOf(await answer.json(), env.AGENT);
  const screenshot = await screenshotOf(work.screenshotUrl, request);
  mkdirSync(workDir, { recursive: true });
  writeFileSync(join(workDir, 'instruction.md'), work.instruction);
  if (screenshot) writeFileSync(join(workDir, screenshot.name), screenshot.bytes);
  writeFileSync(join(workDir, 'work.json'), JSON.stringify({ purpose: work.purpose, retries: work.retries, screenshot: screenshot?.name ?? null }));
  return { ref: work.ref, purpose: work.purpose, screenshot: screenshot !== null, screenshotMissing: work.screenshotUrl !== null && screenshot === null };
}

if (isMain(import.meta))
  await step(async () => {
    const claimed = await claim(process.env, process.env.WORK_DIR);
    appendFileSync(process.env.GITHUB_OUTPUT, `ref=${claimed.ref}\npurpose=${claimed.purpose}\n`);
    if (claimed.screenshotMissing) console.log('::warning::The screenshot could not be downloaded; the agent works from the text alone.');
    console.log(`Claimed a ${claimed.purpose} at ${claimed.ref}${claimed.screenshot ? ', with a screenshot' : ''}.`);
  });
