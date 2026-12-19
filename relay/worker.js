/**
 * The hub's relay: lets anyone with the hub's link add a subject without a GitHub account.
 * The page sends a request here; the relay keeps it in a queue (Cloudflare KV), and the hub's
 * inbox workflow on GitHub collects it every few seconds (GET /queue). No GitHub key anywhere.
 *
 *   POST /learn  {what, who, goal, name, sources, youtube, documents}  → {rid, key}
 *   POST /build  {rid, key, keep: ["n0", "y1", …]}                       → {ok}
 *   POST /daily  {rid, key, credential}  (a Google sign-in ID token)      → {ok}
 *
 *   GET  /queue  the waiting requests, for the hub's inbox workflow
 *
 * Each request gets a random key that only the requester's browser keeps; the repository stores
 * only its hash (requests/<rid>.json), and /build and /daily check it here.
 * Settings (wrangler.toml): REPO, ALLOWED_ORIGIN, GOOGLE_CLIENT_ID, and the QUEUE KV namespace.
 */
const LIMITS = { what: 600, who: 1500, goal: 1500, name: 60, sources: 1500, youtube: 600, documents: 3000 };

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
const random = (n) => hex(crypto.getRandomValues(new Uint8Array(n)));

function cors(env, origin) {
  const allowed = (env.ALLOWED_ORIGIN || "").split(",").map((s) => s.trim()).filter(Boolean);
  const ok = !allowed.length || allowed.includes(origin);
  return { "access-control-allow-origin": ok ? origin || "*" : allowed[0], "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type", vary: "origin" };
}
const reply = (headers, status, body) => new Response(JSON.stringify(body), { status, headers: { ...headers, "content-type": "application/json" } });

// One KV value holds the whole queue (cheap to read every few seconds); items expire after an hour.
async function enqueue(env, event_type, client_payload) {
  const now = Date.now();
  const q = ((await env.QUEUE.get("queue", "json")) || []).filter((x) => now - x.at < 36e5);
  q.push({ id: crypto.randomUUID(), at: now, event_type, client_payload });
  await env.QUEUE.put("queue", JSON.stringify(q.slice(-200)));
  return { ok: true };
}

/** The request's status file, if the key matches the hash stored with it. */
async function ownRequest(env, rid, key) {
  if (!/^[a-f0-9]{16}$/.test(rid || "") || !/^[a-f0-9]{48}$/.test(key || "")) return null;
  const res = await fetch(`https://raw.githubusercontent.com/${env.REPO}/main/requests/${rid}.json?t=${Date.now()}`, { headers: { "user-agent": "deployer-relay" } });
  if (!res.ok) return null;
  const status = await res.json();
  return status.keyHash === (await sha256(key)) ? status : null;
}

export default {
  async fetch(request, env) {
    const headers = cors(env, request.headers.get("origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/") return reply(headers, 200, { ok: true, repo: env.REPO });
    if (request.method === "GET" && pathname === "/queue") {
      const now = Date.now();
      return reply(headers, 200, ((await env.QUEUE.get("queue", "json")) || []).filter((x) => now - x.at < 36e5));
    }
    if (request.method !== "POST") return reply(headers, 405, { error: "POST only" });

    // A few requests a minute per visitor is plenty; more is someone hammering the relay.
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get("cf-connecting-ip") || "anon" });
      if (!success) return reply(headers, 429, { error: "Too many requests. Try again in a minute." });
    }
    let body;
    try { body = await request.json(); } catch { return reply(headers, 400, { error: "Send JSON." }); }

    if (pathname === "/learn") {
      const fields = {};
      for (const [k, max] of Object.entries(LIMITS)) fields[k] = String(body[k] ?? "").trim().slice(0, max);
      if (fields.what.length < 3) return reply(headers, 400, { error: "Say what you want to follow." });
      const rid = random(8), key = random(24);
      const res = await enqueue(env, "web-learn", { rid, keyHash: await sha256(key), fields });
      return reply(headers, 200, { rid, key });
    }

    if (pathname === "/build") {
      const status = await ownRequest(env, body.rid, body.key);
      if (!status) return reply(headers, 403, { error: "This request isn't yours, or it doesn't exist." });
      if (status.stage !== "choose") return reply(headers, 409, { error: "This request isn't waiting for sources." });
      const keep = (Array.isArray(body.keep) ? body.keep : []).filter((k) => /^[a-z]\d{1,3}$/.test(k)).slice(0, 200);
      const res = await enqueue(env, "web-build", { rid: body.rid, keep: keep.join(",") });
      return res.ok ? reply(headers, 200, { ok: true }) : reply(headers, 502, { error: `GitHub refused the request (${res.status}).` });
    }

    if (pathname === "/daily") {
      if (!env.GOOGLE_CLIENT_ID) return reply(headers, 503, { error: "Google sign-in isn't set up on this hub yet." });
      const status = await ownRequest(env, body.rid, body.key);
      if (!status || !status.subject) return reply(headers, 403, { error: "This subject isn't yours, or it isn't built yet." });
      // Google checks the sign-in token; we only accept tokens issued for this hub.
      const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential || "")}`);
      const info = res.ok ? await res.json() : null;
      if (!info || info.aud !== env.GOOGLE_CLIENT_ID || String(info.email_verified) !== "true") return reply(headers, 401, { error: "Google sign-in didn't go through. Try again." });
      // Only a hash of the email is stored (the repository is public).
      const owner = await sha256(String(info.email).toLowerCase());
      const out = await enqueue(env, "web-daily", { rid: body.rid, subject: status.subject, owner });
      return out.ok ? reply(headers, 200, { ok: true }) : reply(headers, 502, { error: `GitHub refused the request (${out.status}).` });
    }
    return reply(headers, 404, { error: "Unknown path." });
  },
};
