// Protection against strangers driving up cost or using up the FIRMS quota (release review W1).
//
// 1. REQ_LIMIT (Workers rate-limiting binding, wrangler.toml [[ratelimits]]): at most REQ_PER_MIN /v1/hazards requests
//    per client per minute, counted per mode. A car needs about 1-2 per minute (hazardd refreshes every 5 min, plus
//    window refreshes and retries), so the limit leaves ample room for real cars and the demo scripts.
//    The client key is a SHA-256 of the connecting IP address (never the address itself); Cloudflare keeps the counter
//    only for the 60 s period, and the Worker stores and logs nothing. Over the limit: HTTP 429, Retry-After: 60.
//    hazardd treats that like any failed refresh: it keeps its cache, and the screen shows the data age, then grey.
// 2. FIRMS_GUARD (second binding): at most FIRMS_PER_MIN upstream FIRMS calls per minute (per Cloudflare location),
//    whoever causes them. FIRMS allows 5000 transactions per 10 minutes per key; 300 calls a minute is at most 3000 per
//    10 minutes, so even an attack across many IPs cannot empty the key. A call over the guard is not made: the adapter
//    serves its cached copy while it is still usable, otherwise FIRMS reports an error for that tile (degraded on the
//    screen, never "safe").
// Without the bindings (local dev, tests without them) nothing is limited.
export const REQ_PER_MIN = 20;
export const FIRMS_PER_MIN = 300;
export const FIRMS_HOST = 'firms.modaps.eosdis.nasa.gov';

export async function clientKey(request) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`kahuola-rl:${ip}`));
  return [...new Uint8Array(d)].slice(0, 12).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// true when the request may proceed
export async function allowRequest(env, request, mode) {
  if (!env.REQ_LIMIT) return true;
  const { success } = await env.REQ_LIMIT.limit({ key: `${mode}:${await clientKey(request)}` });
  return success;
}

// true when one more upstream FIRMS call may be made
export async function allowFirmsCall(guard) {
  if (!guard) return true;
  const { success } = await guard.limit({ key: 'firms' });
  return success;
}

// Short error text for the bundle: no full upstream URLs (host only), no stack details, at most 80 characters.
export function shortError(msg) {
  return String(msg).replace(/https?:\/\/[^\s)]+/g, (u) => { try { return new URL(u).host; } catch { return 'upstream'; } }).slice(0, 80);
}
