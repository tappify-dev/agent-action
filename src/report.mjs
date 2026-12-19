import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { callTappify, isMain, step } from './api.mjs';

const RESULTS = ['changed', 'no_change', 'agent_failed', 'credential_refused', 'unsupported_file', 'too_large'];
const FAILED = { result: 'agent_failed', summary: null, files: [] };

/** What the fix job left behind. A job that was cancelled, timed out or crashed left nothing, and that is reported as a failure. */
export function reportOf(outDir) {
  const file = join(outDir, 'result.json');
  if (!existsSync(file)) return FAILED;
  try {
    const { result, summary, files } = JSON.parse(readFileSync(file, 'utf8'));
    if (!RESULTS.includes(result) || !Array.isArray(files)) return FAILED;
    return { result, summary: typeof summary === 'string' ? summary : null, files };
  } catch {
    return FAILED;
  }
}

export async function report(env, outDir, request = fetch) {
  const body = reportOf(outDir);
  const answer = await callTappify(env, 'report', body, request);
  if (!answer.ok) throw new Error(`Tappify did not take the result (${answer.status}).`);
  return body.result;
}

if (isMain(import.meta)) await step(async () => console.log(`Reported: ${await report(process.env, process.env.OUT_DIR)}.`));
