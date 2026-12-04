// Push notifications through ntfy, for critical alerts only (D90, stated by Fitz, retiring D46's run pushes): today the
// nightly model refresh's news of models added or removed (D89). A run sends none. A push is one POST with a short
// limit, never retried, and a failure is only reported back to the caller.
import { env as fleetEnv } from './env.mjs';

export const PUSH_LIMIT_MS = 5000;
const BODY_LIMIT = 400;
const TITLE_LIMIT = 200;

// Where pushes go: FLEET_NTFY or SWARM_NTFY (D146), where an empty value turns them off, else the config's ntfy.url. Absent is off.
export function ntfyUrl(config, env = process.env) {
  const set = fleetEnv('NTFY', env);
  if (set !== undefined) return set.trim() || null;
  const url = config.ntfy?.url;
  return typeof url === 'string' && url.trim() ? url.trim() : null;
}

const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);
// A header value is bytes. ntfy reads UTF-8 sent as RFC 2047 (docs.ntfy.sh/publish), which every client
// library can send.
const headerText = (text) => (/^[\x20-\x7e]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text).toString('base64')}?=`);

// One POST. Null once ntfy took it, else why not. Never throws.
export async function push(url, { title, tags, priority = null, body }) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { Title: headerText(clip(oneLine(title), TITLE_LIMIT)), Tags: tags, ...(priority ? { Priority: priority } : {}), 'Content-Type': 'text/plain; charset=utf-8' },
      body: clip(String(body).trim(), BODY_LIMIT),
      signal: AbortSignal.timeout(PUSH_LIMIT_MS),
    });
    await res.arrayBuffer();
    return res.ok ? null : `ntfy answered ${res.status}`;
  } catch (e) {
    if (e.name === 'TimeoutError') return `no answer within ${PUSH_LIMIT_MS / 1000} s`;
    return e.cause?.code ?? e.cause?.message ?? e.message;
  }
}
