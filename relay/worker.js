/**
 * The hub's relay: lets anyone with the hub's link add a subject without a GitHub account.
 * The page sends a request here; the relay keeps it in a queue (a Durable Object), and the hub's
 * inbox workflow on GitHub collects it every few seconds (GET /queue). No GitHub key anywhere.
 *
 *   POST /learn  {hub, what, who, goal, name, sources, youtube, documents}  → {rid, key}
 * One relay serves every hub in the repository (hubs/<hub>/); each request names its hub.
 *   POST /build  {rid, key, keep: ["n0", "y1", …]}                       → {ok}
 *   POST /daily  {rid, key, credential}  (a Google sign-in ID token)      → {ok}
 *
 *   GET  /queue  the waiting requests, for the hub's inbox workflow
 *   POST /draft  {rid, key}  Grok drafts the subject here at once: the first page's data
 *   GET  /draft?rid=…        that draft ({pending} while it is made), for the page and for GitHub
 *
 * Each request gets a random key that only the requester's browser keeps; the repository stores
 * only its hash (requests/<rid>.json), and /build and /daily check it here.
 * Settings (wrangler.toml): REPO, ALLOWED_ORIGIN, GOOGLE_CLIENT_ID, and the INBOX Durable Object.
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

// The queue lives in one Durable Object: every read sees every write at once (KV took
// minutes to show a new request to GitHub's servers). Items expire after an hour.
import { makeDraft } from "./draft.js";
import { answer } from "./ask.js";

export class Inbox {
  constructor(state) { this.state = state; }
  async fetch(request) {
    const now = Date.now(), url = new URL(request.url), store = this.state.storage;
    if (url.pathname === "/request") {
      // Each request's key hash and state, so Build is checked here at once (GitHub's raw
      // files are cached for minutes).
      const rid = url.searchParams.get("rid");
      if (request.method === "POST") await store.put(`r:${rid}`, { ...((await store.get(`r:${rid}`)) || {}), ...(await request.json()) });
      return new Response(JSON.stringify((await store.get(`r:${rid}`)) || null));
    }
    if (url.pathname === "/draft") {
      const rid = url.searchParams.get("rid");
      if (request.method === "POST") { await store.put(`d:${rid}`, await request.json()); return new Response("{}"); }
      return new Response(JSON.stringify((await store.get(`d:${rid}`)) || null));
    }
    if (url.pathname === "/count") {
      // Drafts made today: a cap on the Grok spend, whoever calls.
      const k = `${url.searchParams.get("k") || "n"}:${new Date().toISOString().slice(0, 10)}`, n = ((await store.get(k)) || 0) + 1;
      await store.put(k, n);
      return new Response(JSON.stringify(n));
    }
    let q = ((await store.get("queue")) || []).filter((x) => now - x.at < 36e5);
    if (request.method === "POST") {
      q.push({ id: crypto.randomUUID(), at: now, ...(await request.json()) });
      q = q.slice(-200);
      await store.put("queue", q);
    }
    return new Response(JSON.stringify(q), { headers: { "content-type": "application/json" } });
  }
}
const inbox = (env) => env.INBOX.get(env.INBOX.idFromName("queue"));
const getReq = async (env, rid) => (await inbox(env).fetch(`https://inbox/request?rid=${rid}`)).json();
const getDraft = async (env, rid) => (await inbox(env).fetch(`https://inbox/draft?rid=${rid}`)).json();
const setDraft = (env, rid, data) => inbox(env).fetch(`https://inbox/draft?rid=${rid}`, { method: "POST", body: JSON.stringify(data) });
const DAILY_DRAFTS = 80;
const DAILY_ASKS = 300; // answers a day on the page (the free AI allowance runs out before this anyway)
const setReq = (env, rid, data) => inbox(env).fetch(`https://inbox/request?rid=${rid}`, { method: "POST", body: JSON.stringify(data) });
async function enqueue(env, event_type, client_payload) {
  await inbox(env).fetch("https://inbox/", { method: "POST", body: JSON.stringify({ event_type, client_payload }) });
  return { ok: true };
}

/** The request, if the key matches the hash kept when it was sent. */
async function ownRequest(env, rid, key) {
  if (!/^[a-f0-9]{16}$/.test(rid || "") || !/^[a-f0-9]{48}$/.test(key || "")) return null;
  const r = await getReq(env, rid);
  return r && r.keyHash === (await sha256(key)) ? r : null;
}

export default {
  async fetch(request, env, ctx) {
    const headers = cors(env, request.headers.get("origin") || "");
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    const { pathname } = new URL(request.url);
    if (request.method === "GET" && pathname === "/") return reply(headers, 200, { ok: true, repo: env.REPO });
    if (request.method === "GET" && pathname === "/queue") {
      return reply(headers, 200, await (await inbox(env).fetch("https://inbox/")).json());
    }
    if (request.method === "GET" && pathname === "/draft") {
      const rid = new URL(request.url).searchParams.get("rid") || "";
      if (!/^[a-f0-9]{16}$/.test(rid)) return reply(headers, 400, { error: "Which request?" });
      return reply(headers, 200, (await getDraft(env, rid)) || { none: true });
    }
    if (request.method !== "POST") return reply(headers, 405, { error: "POST only" });

    // A few requests a minute per visitor is plenty; more is someone hammering the relay.
    if (env.LIMITER) {
      const { success } = await env.LIMITER.limit({ key: request.headers.get("cf-connecting-ip") || "anon" });
      if (!success) return reply(headers, 429, { error: "Too many requests. Try again in a minute." });
    }
    let body;
    try { body = await request.json(); } catch { return reply(headers, 400, { error: "Send JSON." }); }

    // A subject page's question, answered on the page (relay/ask.js).
    if (pathname === "/ask") {
      if (!env.XAI_API_KEY && !env.AI) return reply(headers, 200, { off: true });
      if (Number(await (await inbox(env).fetch("https://inbox/count?k=a")).json()) > DAILY_ASKS) return reply(headers, 200, { off: true, reason: "The free answers for today are used up. Try again tomorrow, or open it in Grok." });
      try { return reply(headers, 200, await answer(env, body)); }
      catch (err) { return reply(headers, 200, { failed: String(err.message || err).slice(0, 200) }); }
    }

    if (pathname === "/learn") {
      const fields = {};
      for (const [k, max] of Object.entries(LIMITS)) fields[k] = String(body[k] ?? "").trim().slice(0, max);
      if (fields.what.length < 3) return reply(headers, 400, { error: "Say what you want to follow." });
      const hub = String(body.hub || "");
      if (!/^[a-z0-9][a-z0-9-]{0,59}$/.test(hub)) return reply(headers, 400, { error: "Which hub? (the page sends it)" });
      const rid = random(8), key = random(24), keyHash = await sha256(key);
      await setReq(env, rid, { keyHash, hub, at: Date.now(), fields });
      const res = await enqueue(env, "web-learn", { rid, hub, keyHash, fields });
      return reply(headers, 200, { rid, key });
    }

    if (pathname === "/draft") {
      if (!env.XAI_API_KEY && !env.AI) return reply(headers, 200, { off: true }); // GitHub drafts it, as before
      const status = await ownRequest(env, body.rid, body.key);
      if (!status || !status.fields) return reply(headers, 403, { error: "This request isn't yours, or it doesn't exist." });
      const have = await getDraft(env, body.rid);
      if (have && (have.frame || have.failed || Date.now() - (have.pending || 0) < 90000)) return reply(headers, 200, have);
      if (Number(await (await inbox(env).fetch("https://inbox/count")).json()) > DAILY_DRAFTS) return reply(headers, 200, { off: true, reason: "daily cap" });
      await setDraft(env, body.rid, { pending: Date.now() });
      // Kept running if the page closes; GitHub reads the result (or drafts itself if it failed).
      const work = makeDraft(env, status.fields)
        .then(async (d) => (await setDraft(env, body.rid, d), d))
        .catch(async (err) => { const f = { failed: String(err.message || err).slice(0, 200) }; await setDraft(env, body.rid, f); return f; });
      ctx.waitUntil(work);
      return reply(headers, 200, await work);
    }

    if (pathname === "/build") {
      const status = await ownRequest(env, body.rid, body.key);
      if (!status) return reply(headers, 403, { error: "This request isn't yours, or it doesn't exist." });
      // A subject is built straight after its draft; this changes its sources afterwards.
      // One change at a time: a second click within a minute is the same change.
      if (status.built && Date.now() - status.built < 60000) return reply(headers, 200, { ok: true, already: true });
      await setReq(env, body.rid, { built: Date.now() });
      const keep = (Array.isArray(body.keep) ? body.keep : []).filter((k) => /^[a-z]\d{1,3}$/.test(k)).slice(0, 200);
      const res = await enqueue(env, "web-build", { rid: body.rid, hub: status.hub, keep: keep.join(",") });
      return res.ok ? reply(headers, 200, { ok: true }) : reply(headers, 502, { error: `GitHub refused the request (${res.status}).` });
    }

    if (pathname === "/daily") {
      if (!env.GOOGLE_CLIENT_ID) return reply(headers, 503, { error: "Google sign-in isn't set up on this hub yet." });
      const status = await ownRequest(env, body.rid, body.key);
      if (!status || !/^[a-z0-9-]{1,60}$/.test(body.subject || "")) return reply(headers, 403, { error: "This subject isn't yours, or it isn't built yet." });
      // Google checks the sign-in token; we only accept tokens issued for this hub.
      const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(body.credential || "")}`);
      const info = res.ok ? await res.json() : null;
      if (!info || info.aud !== env.GOOGLE_CLIENT_ID || String(info.email_verified) !== "true") return reply(headers, 401, { error: "Google sign-in didn't go through. Try again." });
      // Only a hash of the email is stored (the repository is public).
      const owner = await sha256(String(info.email).toLowerCase());
      const out = await enqueue(env, "web-daily", { rid: body.rid, hub: status.hub, subject: body.subject, owner });
      return out.ok ? reply(headers, 200, { ok: true }) : reply(headers, 502, { error: `GitHub refused the request (${out.status}).` });
    }
    return reply(headers, 404, { error: "Unknown path." });
  },
};
