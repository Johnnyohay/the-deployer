/**
 * `deployer start`: the whole Deployer on your own computer, in one command.
 *
 *   npx -y github:Johnnyohay/the-deployer start
 *
 * Makes a hub in ~/the-deployer-hub (or --dir), serves it at http://localhost:4567 and opens it.
 * The server plays the relay's part locally: "Learn something new" drafts the subject at once
 * (the relay's own code, relay/draft.js) and opens its first page, then builds the full subject
 * here, the same steps GitHub runs. Each subject refreshes itself while the server runs (every
 * morning, or at start when it's more than 20 hours old). The Ask panel answers here too.
 *
 * AI: a free Groq key (asked for once, kept in the hub's .env), or xAI/Gemini keys already set,
 * or Ollama running on the computer with no key at all.
 */
import http from "node:http";
import { existsSync } from "node:fs";
import { appendFile, chmod, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";

const argv = process.argv.slice(2);
const opt = (name: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined; };
const HOME = path.resolve(opt("dir") ?? process.env.DEPLOYER_HOME ?? path.join(os.homedir(), "the-deployer-hub"));
const PORT = Number(opt("port") ?? process.env.PORT ?? 4567);
const URL_ = `http://localhost:${PORT}`;
const PUBLIC = path.join(HOME, "public");
const REQS = path.join(HOME, "requests");
const LOGS = path.join(HOME, "logs");

const tsx = createRequire(import.meta.url).resolve("tsx/cli");
const CLI = fileURLToPath(new URL("./cli.ts", import.meta.url));
const say = (s: string) => console.log(`  ${s}`);

/** Runs a deployer command in the hub folder; its output goes to a log file. Resolves true on success. */
function deployer(args: string[], log: string, env: Record<string, string> = {}): Promise<boolean> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [tsx, CLI, ...args], { cwd: HOME, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
    const out = (b: Buffer) => appendFile(log, b).catch(() => {});
    p.stdout.on("data", out); p.stderr.on("data", out);
    p.on("close", (code) => done(code === 0));
    p.on("error", () => done(false));
  });
}

/* ---------- 1. Settings: the hub's .env, and an AI ---------- */
async function loadEnv() {
  const f = path.join(HOME, ".env");
  if (!existsSync(f)) return;
  for (const line of (await readFile(f, "utf8")).split("\n")) {
    const m = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
async function ensureAi() {
  const { aiAvailable } = await import("./ai.ts");
  let label = await aiAvailable();
  if (label) return say(`AI: ${label}`);
  console.log(`
  The Deployer needs an AI to write your subjects. The easiest is free:
    1. Open https://console.groq.com/keys and sign in (Google works; no card).
    2. Create a key and paste it below. It's saved only on this computer, in ${path.join(HOME, ".env")}.
  Or press Enter to skip, and run Ollama (https://ollama.com) with: ollama pull qwen3.5:9b
`);
  if (!process.stdin.isTTY) return say("No AI yet: set GROQ_API_KEY, or start Ollama, then run this again.");
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const key = (await rl.question("  Groq key: ")).trim();
  rl.close();
  if (key) {
    const f = path.join(HOME, ".env");
    await appendFile(f, `GROQ_API_KEY=${key}\n`);
    await chmod(f, 0o600).catch(() => {});
    process.env.GROQ_API_KEY = key;
  }
  label = await aiAvailable();
  say(label ? `AI: ${label}` : "Still no AI answers. Subjects will fail to build until one does (a Groq key or Ollama).");
}

/* ---------- 2. The hub folder ---------- */
async function ensureHub() {
  await mkdir(HOME, { recursive: true });
  await mkdir(REQS, { recursive: true });
  await mkdir(LOGS, { recursive: true });
  const yaml = path.join(HOME, "hub.yaml");
  if (!existsSync(yaml)) await deployer(["hub", "init", "--name", "My learning hub"], path.join(LOGS, "setup.log"));
  // The hub's pages talk to this server the way they talk to the relay online. "/" means "this same
  // address", so it works at localhost and behind a forwarded address (GitHub Codespaces) alike.
  let y = await readFile(yaml, "utf8");
  y = /^relay:/m.test(y) ? y.replace(/^relay:.*$/m, "relay: /") : `${y.trimEnd()}\nrelay: /\n`;
  await writeFile(yaml, y);
}
let siteBusy: Promise<boolean> = Promise.resolve(true);
const buildSite = () => (siteBusy = siteBusy.then(() => deployer(["hub", "site"], path.join(LOGS, "site.log"))));

/* ---------- 3. The relay's part, run here ---------- */
// Cloudflare's AI binding, played by whichever AI this computer has (Grok, Groq, Gemini, Ollama).
const env: Record<string, unknown> = {
  AI_LABEL: "",
  AI: {
    async run(_model: string, o: { messages: { role: string; content: string }[]; temperature?: number; response_format?: unknown }) {
      const { providers } = await import("./ai.ts");
      const { chat } = await import("./llm.ts");
      let last: unknown;
      for (const p of providers("fast")) {
        try {
          const r = await chat(p, { messages: o.messages as never, json: !!o.response_format, temperature: o.temperature ?? 0.3 }, { maxWait: 4 });
          env.AI_LABEL = p.label;
          return { response: r.content };
        } catch (err) { last = err; }
      }
      throw last ?? new Error("No AI answered.");
    },
  },
};
const LIMITS: Record<string, number> = { what: 600, who: 400, goal: 400, name: 80, sources: 1200, youtube: 600, documents: 1200 };
const drafts = new Map<string, Record<string, unknown>>();
const reqFile = (rid: string, ext: string) => path.join(REQS, `${rid}.${ext}`);
const readJson = async (f: string) => JSON.parse(await readFile(f, "utf8").catch(() => "null"));
async function setStage(rid: string, patch: Record<string, unknown>) {
  const r = (await readJson(reqFile(rid, "json"))) ?? {};
  await writeFile(reqFile(rid, "json"), JSON.stringify({ ...r, ...patch, changed: new Date().toISOString() }, null, 2));
}

/* ---------- 4. Building a subject: the steps GitHub runs, one request at a time ---------- */
let queue: Promise<void> = Promise.resolve();
const enqueue = (job: () => Promise<void>) => (queue = queue.then(job).catch((err) => console.error(err)));

async function buildRequest(rid: string) {
  const log = path.join(LOGS, `${rid}.log`);
  say(`Building a new subject (log: ${log})`);
  // The draft started with the first page; wait up to 40 s for it, else the build drafts itself.
  for (let i = 0; i < 40 && drafts.get(rid)?.pending; i++) await new Promise((r) => setTimeout(r, 1000));
  const draft = drafts.get(rid);
  const args = ["hub", "propose", "--from-file", reqFile(rid, "md"), "--issue", `web-${rid}`];
  if (draft?.frame) { await writeFile(reqFile(rid, "draft.json"), JSON.stringify(draft)); args.push("--draft-file", reqFile(rid, "draft.json")); }
  if (!(await deployer(args, log))) return fail(rid, "Drafting the subject failed");
  const id = (await readFile(path.join(HOME, "subject-id.txt"), "utf8")).trim();
  await setStage(rid, { stage: "build", subject: id });
  if (!(await deployer(["hub", "build-subject", id], log))) return fail(rid, "Building the subject failed");
  const pack = path.join("subjects", id);
  await Promise.all([
    existsSync(path.join(HOME, pack, "topic", "videos.yaml")) ? deployer(["videos", "--pack", pack], log) : true,
    existsSync(path.join(HOME, pack, "topic", "series.yaml")) ? deployer(["series", "--pack", pack], log) : true,
    deployer(["collect", "--pack", pack], log, { FAST_FIRST_BUILD: "1", LOOKBACK_DAYS: "7" }),
  ]);
  const proposal = await readFile(path.join(HOME, "proposal.md"), "utf8").catch(() => "");
  await setStage(rid, { stage: "live", subject: id, proposal });
  await buildSite();
  say(`Ready: ${URL_}/${id}/`);
  // Then the AI's writing (theme briefs, lessons), and the site again.
  await deployer(["curate", "--pack", pack], log);
  await deployer(["learn", "--pack", pack], log);
  await buildSite();
}
async function fail(rid: string, why: string) {
  await setStage(rid, { stage: "failed", error: `${why}. See ${path.join(LOGS, `${rid}.log`)}` });
  say(`${why} (request ${rid}). Log: ${path.join(LOGS, `${rid}.log`)}`);
}

/* ---------- 5. The morning refresh, while the server runs ---------- */
async function refreshDue() {
  const dir = path.join(HOME, "subjects");
  const ids = existsSync(dir) ? (await readdir(dir)).filter((d) => existsSync(path.join(dir, d, "topic", "topic.yaml"))) : [];
  let did = false;
  for (const id of ids) {
    const f = path.join(dir, id, "data", "updates.json");
    const age = existsSync(f) ? Date.now() - (await stat(f)).mtimeMs : Infinity;
    if (age < 20 * 36e5) continue;
    say(`Refreshing ${id}…`);
    await deployer(["daily", "--pack", path.join("subjects", id)], path.join(LOGS, `daily-${id}.log`));
    did = true;
  }
  if (did) await buildSite();
}

/* ---------- 6. The server ---------- */
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".ico": "image/x-icon", ".md": "text/markdown; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml", ".woff2": "font/woff2" };
const send = (res: http.ServerResponse, status: number, body: unknown) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
const body = (req: http.IncomingMessage) => new Promise<Record<string, unknown>>((ok) => { let s = ""; req.on("data", (c) => { if (s.length < 200_000) s += c; }); req.on("end", () => { try { ok(JSON.parse(s || "{}")); } catch { ok({}); } }); });

async function hubJson() {
  const base = (await readJson(path.join(PUBLIC, "hub.json"))) ?? { hub: {}, subjects: [], requests: {} };
  // Requests in progress show at once, without waiting for the next site build.
  for (const f of (await readdir(REQS).catch(() => [] as string[])).filter((f) => /^[a-f0-9]{16}\.json$/.test(f))) {
    const r = await readJson(path.join(REQS, f));
    if (r) base.requests[f.slice(0, 16)] = { stage: r.stage, subject: r.subject, changed: r.changed, error: r.error };
  }
  base.generatedAt = base.generatedAt || new Date().toISOString();
  return base;
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url ?? "/", URL_);
    const p = decodeURIComponent(u.pathname);
    if (req.method === "POST" && p === "/learn") {
      const b = await body(req), fields: Record<string, string> = {};
      for (const [k, max] of Object.entries(LIMITS)) fields[k] = String(b[k] ?? "").trim().slice(0, max);
      if (fields.what.length < 3) return send(res, 400, { error: "Say what you want to follow." });
      const rid = randomBytes(8).toString("hex"), key = randomBytes(24).toString("hex");
      const { requestText } = await import("../relay/draft.js");
      await writeFile(reqFile(rid, "md"), requestText(fields));
      await writeFile(reqFile(rid, "json"), JSON.stringify({ stage: "draft", what: fields.what, fields, key, at: new Date().toISOString() }, null, 2));
      enqueue(() => buildRequest(rid));
      return send(res, 200, { rid, key });
    }
    if (p === "/draft") {
      const rid = req.method === "POST" ? String((await body(req)).rid ?? "") : u.searchParams.get("rid") ?? "";
      if (!/^[a-f0-9]{16}$/.test(rid)) return send(res, 400, { error: "Which request?" });
      const have = drafts.get(rid);
      if (have && !have.pending) return send(res, 200, have);
      if (req.method !== "POST") return send(res, 200, have ?? { none: true });
      const r = await readJson(reqFile(rid, "json"));
      if (!r?.fields) return send(res, 403, { error: "No such request." });
      if (!have) {
        drafts.set(rid, { pending: Date.now() });
        const { makeDraft } = await import("../relay/draft.js");
        makeDraft(env, r.fields).then((d: Record<string, unknown>) => drafts.set(rid, d)).catch((err: Error) => drafts.set(rid, { failed: String(err.message || err).slice(0, 200) }));
      }
      for (let i = 0; i < 90 && drafts.get(rid)?.pending; i++) await new Promise((ok) => setTimeout(ok, 1000));
      return send(res, 200, drafts.get(rid));
    }
    if (req.method === "POST" && p === "/ask") {
      const { answer } = await import("../relay/ask.js");
      try { return send(res, 200, await answer(env, await body(req))); }
      catch (err) { return send(res, 200, { failed: String((err as Error).message || err).slice(0, 200) }); }
    }
    if (req.method === "POST") return send(res, 200, { ok: true, local: true }); // /build, /daily: not needed here
    if (p === "/hub.json") return send(res, 200, await hubJson());
    // Files of the site.
    let f = path.normalize(path.join(PUBLIC, p));
    if (!f.startsWith(PUBLIC)) return send(res, 403, { error: "No." });
    if (existsSync(f) && (await stat(f)).isDirectory()) f = path.join(f, "index.html");
    if (!existsSync(f)) {
      if (!path.extname(f) && existsSync(`${f}/index.html`)) { res.writeHead(301, { location: `${p}/` }); return res.end(); }
      res.writeHead(404, { "content-type": "text/plain" }); return res.end("Not found");
    }
    res.writeHead(200, { "content-type": TYPES[path.extname(f).toLowerCase()] ?? "application/octet-stream", "cache-control": "no-cache" });
    res.end(await readFile(f));
  } catch (err) {
    send(res, 500, { error: String((err as Error).message || err) });
  }
});

/* ---------- Start ---------- */
console.log("\n  The Deployer, on this computer\n");
await mkdir(HOME, { recursive: true });
await loadEnv();
say(`Hub folder: ${HOME}`);
await ensureHub();
await ensureAi();
say("Building the hub's pages…");
await buildSite();
server.on("error", (err: NodeJS.ErrnoException) => {
  console.error(err.code === "EADDRINUSE" ? `\n  Port ${PORT} is busy. Is the Deployer already running? Or start it on another: --port 4568\n` : err);
  process.exit(1);
});
server.listen(PORT, process.env.CODESPACES ? "0.0.0.0" : "127.0.0.1", () => {
  console.log(`\n  Open ${URL_}  (press Ctrl+C to stop)\n`);
  if (!argv.includes("--no-open") && !process.env.CODESPACES) {
    const cmd = process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open";
    const a = process.platform === "win32" ? ["/c", "start", "", URL_] : [URL_];
    try { spawn(cmd, a, { stdio: "ignore", detached: true }).unref(); } catch {}
  }
});
// Old subjects refresh at start; then a check every 30 minutes keeps each one fresh daily.
enqueue(refreshDue);
setInterval(() => enqueue(refreshDue), 30 * 60 * 1000).unref?.();
