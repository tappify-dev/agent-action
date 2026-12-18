import { readFileSync } from 'node:fs';

const DEFAULT_API = 'https://api.tappify.ai';
const FIX_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The fix this run was started for, from the event that started it. */
export function fixIdOf(env, read = readFileSync) {
  const event = JSON.parse(read(env.GITHUB_EVENT_PATH, 'utf8'));
  const fixId = event?.client_payload?.fixId;
  if (typeof fixId !== 'string' || !FIX_ID.test(fixId)) throw new Error('This run was not started by Tappify: the event names no fix.');
  return fixId;
}

export function runUrlOf(env, fixId) {
  const base = (env.TAPPIFY_API_URL || DEFAULT_API).replace(/\/+$/, '');
  if (!/^https:\/\//.test(base)) throw new Error('TAPPIFY_API_URL must start with https://');
  return `${base}/code-fix-runs/${fixId}`;
}

/** A fresh identity token from GitHub, good only for this fix. It is never printed. */
async function identityToken(env, audience, request) {
  const url = env.ACTIONS_ID_TOKEN_REQUEST_URL;
  const bearer = env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  if (!url || !bearer) throw new Error('This job needs the "id-token: write" permission.');
  const answer = await request(`${url}&audience=${encodeURIComponent(audience)}`, { headers: { authorization: `Bearer ${bearer}` } });
  if (!answer.ok) throw new Error(`GitHub did not issue an identity token (${answer.status}).`);
  const { value } = await answer.json();
  if (typeof value !== 'string' || value === '') throw new Error('GitHub answered without an identity token.');
  return value;
}

/** Calls one of Tappify's two routes for this fix. */
export async function callTappify(env, action, body, request = fetch) {
  const runUrl = runUrlOf(env, fixIdOf(env));
  const token = await identityToken(env, runUrl, request);
  return request(`${runUrl}/${action}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
}

export const isMain = (meta) => process.argv[1] !== undefined && meta.filename === process.argv[1];

/** Runs a script's work and ends the step with one plain line when it fails. */
export async function step(work) {
  try {
    await work();
  } catch (error) {
    const cause = error instanceof Error && error.cause instanceof Error ? ` (${error.cause.message})` : '';
    console.log(`::error::${error instanceof Error ? error.message : String(error)}${cause}`);
    process.exitCode = 1;
  }
}
