/**
 * `deployer hub <command>`: one site, many subjects. A hub is a folder (a user's repo) with
 * hub.yaml and subjects/<id>/, where each subject is a full pack (topic/, data/, library/) with
 * its own brief, themes, data, lessons and Ask, published at /<id>/ under the hub's home page.
 *
 *   deployer hub list                      subject ids as JSON (the daily workflow's matrix)
 *   deployer hub propose --from-file req.md [--issue N] [--owner X]
 *                                          phases 1-2 for a new subject: drafts it, proposes
 *                                          sources; writes subject-id.txt and proposal.md
 *   deployer hub build-subject <id> [--choose file]
 *                                          phase 3: writes the subject from the ticked sources
 *   deployer hub remove <id>               deletes a subject
 *   deployer hub resolve <id or name>      prints the subject's id (the only one when there is one);
 *                                          --from-file reads a request's "Which subject" answer
 *   deployer hub site                      builds the whole site into public/: the home page and
 *                                          every subject's pages, API and Ask app
 *
 * Every other phase runs on one subject with --pack subjects/<id> (collect, videos, series,
 * library, curate, learn, build-api, change, answer-issue…), so each can run on its own.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import { slug } from "./store.ts";

const CORE = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(CORE, "src", "cli.ts");
const TSX = import.meta.resolve("tsx");
const HUB_FILE = "hub.yaml";
const SUBJECTS = "subjects";

const args = process.argv.slice(2);
const command = args.shift();
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

export interface HubInfo { id: string; dir: string; name: string; owner: string; tagline: string; repo: string; relay: string; googleClientId: string }

/** This hub's folder inside its repository (e.g. hubs/learning-hub), "" when it is the whole repo. */
function hubDir(): string {
  if (process.env.HUB_DIR !== undefined) return process.env.HUB_DIR;
  let d = process.cwd();
  while (!existsSync(path.join(d, ".git")) && path.dirname(d) !== d) d = path.dirname(d);
  return existsSync(path.join(d, ".git")) ? path.relative(d, process.cwd()).split(path.sep).join("/") : "";
}

export async function loadHub(): Promise<HubInfo> {
  const file = existsSync(HUB_FILE) ? (parse(await readFile(HUB_FILE, "utf8")) ?? {}) : {};
  const repo = process.env.GITHUB_REPOSITORY ?? String(file.repo ?? "");
  const dir = hubDir();
  return {
    id: path.basename(dir || process.cwd()),
    dir,
    name: String(file.name ?? "My learning hub"),
    owner: String(file.owner ?? repo.split("/")[0] ?? ""),
    tagline: String(file.tagline ?? "Everything I'm learning, refreshed every morning"),
    repo,
    // The relay (relay/worker.js) lets visitors without GitHub add subjects; Google sign-in turns on their daily run.
    relay: String(file.relay ?? ""),
    googleClientId: String(file.googleClientId ?? ""),
  };
}

/** Subjects that are set up (have topic/topic.yaml), by folder name. */
export async function subjectIds(): Promise<string[]> {
  if (!existsSync(SUBJECTS)) return [];
  const dirs = await readdir(SUBJECTS, { withFileTypes: true });
  return dirs.filter((d) => d.isDirectory() && !d.name.startsWith(".") && existsSync(path.join(SUBJECTS, d.name, "topic", "topic.yaml"))).map((d) => d.name).sort();
}

/** Runs a deployer command on one subject (or any folder), as its own process. */
function deployer(cmd: string, pack: string, extra: string[] = [], env: Record<string, string> = {}): boolean {
  const { status } = spawnSync(process.execPath, ["--import", TSX, CLI, cmd, "--pack", pack, ...extra], { stdio: "inherit", env: { ...process.env, ...env } });
  return status === 0;
}

const fail = (msg: string): never => {
  console.error(msg);
  process.exit(1);
};

async function propose() {
  const from = opt("from-file") ?? fail("Give the request: deployer hub propose --from-file request.md");
  const work = path.join(SUBJECTS, `.new-${opt("issue") ?? Date.now()}`);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const owner = opt("owner") ? ["--owner", opt("owner")!] : [];
  const abs = path.resolve(from!);
  const ready = opt("draft-file") && existsSync(opt("draft-file")!) ? ["--draft-file", path.resolve(opt("draft-file")!)] : [];
  if (!deployer("init", work, ["--phase", "draft", "--from-file", abs, ...owner, ...ready])) fail("Drafting the subject failed.");
  // The subject's folder is named after it ("Grid Notes" → grid-notes), unique in this hub.
  const state = JSON.parse(await readFile(path.join(work, "topic", "setup.json"), "utf8"));
  const base = slug(String(state.name)).slice(0, 40) || "subject";
  let id = base;
  for (let i = 2; existsSync(path.join(SUBJECTS, id)); i++) id = `${base}-${i}`;
  await rename(work, path.join(SUBJECTS, id));
  const dir = path.join(SUBJECTS, id);
  // Which request this came from, so the home page can link to its checklist while it waits.
  await writeFile(path.join(dir, "topic", "pending.json"), JSON.stringify({ issue: opt("issue") ?? null, name: state.name }) + "\n");
  if (!deployer("init", dir, ["--phase", "sources"])) fail(`Proposing sources for ${id} failed.`);
  await writeFile("subject-id.txt", id);
  await cp(path.join(dir, "proposal.md"), "proposal.md");
  console.log(`\nProposed ${id}. Next: deployer hub build-subject ${id} [--choose proposal.md]`);
}

async function buildSubject() {
  const id = args.find((a) => !a.startsWith("--")) ?? fail("Which subject? deployer hub build-subject <id>");
  const dir = path.join(SUBJECTS, id!);
  if (!existsSync(path.join(dir, "topic", "setup.json"))) fail(`${id} has no proposal waiting (subjects/${id}/topic/setup.json).`);
  const choose = opt("choose") ? ["--choose", path.resolve(opt("choose")!)] : [];
  if (!deployer("init", dir, ["--phase", "build", "--no-run", ...choose])) fail(`Building ${id} failed.`);
  await rm(path.join(dir, "topic", "pending.json"), { force: true });
  await rename(path.join(dir, "setup-report.md"), "setup-report.md").catch(() => {});
}

/**
 * Writes the checklist a web request's choices stand for: the subject's proposal with only the
 * sources in --keep ticked (their src markers, e.g. n0,y1,d2) and Build ticked, for build-subject --choose.
 */
async function choose() {
  const id = args.find((a) => !a.startsWith("--") && a !== opt("keep") && a !== opt("out")) ?? fail("Which subject? deployer hub choose <id> --keep n0,y1 --out choices.md");
  const keep = new Set((opt("keep") ?? "").split(",").map((k) => k.trim()).filter(Boolean));
  const file = path.join(SUBJECTS, id!, "proposal.md");
  if (!existsSync(file)) fail(`${id} has no proposal (subjects/${id}/proposal.md).`);
  const out = (await readFile(file, "utf8")).split("\n").map((line) => {
    const src = /<!-- src:([a-z]\d+) -->/.exec(line)?.[1];
    if (src) return line.replace(/^- \[[ x]\]/, keep.has(src) ? "- [x]" : "- [ ]");
    if (line.includes("<!-- build -->")) return line.replace(/^- \[[ x]\]/, "- [x]");
    return line;
  }).join("\n");
  await writeFile(opt("out") ?? "choices.md", out);
}

/**
 * Changes a built subject's sources: keeps only the checked sources in --keep (f0,y1,d2: their
 * checklist ids) and rewrites sources.yaml, videos.yaml and series.yaml from topic/candidates.json.
 */
async function sources() {
  const id = args.find((a) => !a.startsWith("--") && a !== opt("keep")) ?? fail("Which subject? deployer hub sources <id> --keep f0,y1,d2");
  const dir = path.join(SUBJECTS, slug(id!));
  const file = path.join(dir, "topic", "candidates.json");
  if (!existsSync(file)) fail(`${id} has no list of checked sources (topic/candidates.json): it was built before sources could be changed.`);
  const keep = new Set((opt("keep") ?? "").split(",").map((k) => k.trim()).filter(Boolean));
  const cand = JSON.parse(await readFile(file, "utf8")) as { feeds: { feed: unknown; kind: string }[]; channels: { name: string; id: string; topic: string }[]; series: { name: string; code: string; unit: string; theme?: string; why: string; better: string }[] };
  let feeds = cand.feeds.filter((_, i) => keep.has(`f${i}`)).map((c) => c.feed);
  if (!feeds.length) feeds = cand.feeds.filter((c) => c.kind === "theme search").map((c) => c.feed);
  const channels = cand.channels.filter((_, i) => keep.has(`y${i}`));
  const series = cand.series.filter((_, i) => keep.has(`d${i}`));
  const header = (what: string) => `# ${what}\n# Chosen on the hub page; change them there.\n\n`;
  const topic = path.join(dir, "topic");
  await writeFile(path.join(topic, "sources.yaml"), header("Where the news comes from (RSS/Atom feeds and Google News searches)") + stringify({ feeds }, { lineWidth: 0 }));
  const vfile = path.join(topic, "videos.yaml");
  if (channels.length) {
    const old = existsSync(vfile) ? parse(await readFile(vfile, "utf8")) ?? {} : {};
    await writeFile(vfile, header("YouTube channels for the Watch tab (topic = a theme id)") + stringify({ keepDays: 60, maxVideos: 400, match: {}, ...old, channels }, { lineWidth: 0 }));
  } else await rm(vfile, { force: true });
  const sfile = path.join(topic, "series.yaml");
  if (series.length)
    await writeFile(sfile, header("The numbers on the Data tab: public data series, refreshed daily") + stringify({
      series: series.map((x) => ({ id: slug(x.name).slice(0, 40) || x.code.toLowerCase(), name: x.name, unit: x.unit, ...(x.theme ? { theme: x.theme } : {}), why: x.why, better: x.better, source: { kind: "fred", code: x.code } })),
    }, { lineWidth: 0 }));
  else await rm(sfile, { force: true });
  // The Watch tab follows whether there are channels.
  const sitef = path.join(topic, "site.yaml");
  const site = parse(await readFile(sitef, "utf8")) ?? {};
  const desks = ((site.desks ?? []) as { id: string }[]).filter((d) => d.id !== "videos");
  if (channels.length) desks.splice(1, 0, { id: "videos", label: "Watch", page: "videos.html", enabled: true } as never);
  await writeFile(sitef, stringify({ ...site, desks }, { lineWidth: 0 }));
  console.log(`${id}: ${feeds.length} news sources, ${channels.length} YouTube channels, ${series.length} data series.`);
}

async function remove() {
  const id = args.find((a) => !a.startsWith("--")) ?? fail("Which subject? deployer hub remove <id>");
  const dir = path.join(SUBJECTS, slug(id!));
  if (!existsSync(dir)) fail(`No subject ${id} in this hub. Subjects: ${(await subjectIds()).join(", ") || "none"}.`);
  await rm(dir, { recursive: true, force: true });
  console.log(`Removed ${id}.`);
}

/** The home page's summary of each subject: name, tagline, latest headline, when it last ran. */
async function summary(id: string, signIn: boolean) {
  const dir = path.join(SUBJECTS, id);
  const read = async (f: string) => JSON.parse(await readFile(path.join(dir, f), "utf8").catch(() => "null"));
  const site = parse(await readFile(path.join(dir, "topic", "site.yaml"), "utf8").catch(() => "")) ?? {};
  const topic = parse(await readFile(path.join(dir, "topic", "topic.yaml"), "utf8")) ?? {};
  const meta = (await read("data/meta.json")) ?? {};
  const learn = await read("data/learn.json");
  const library = ((await read("data/library.json")) ?? []) as { error?: string }[];
  const updates = ((await read("data/updates.json")) ?? []) as { d: string }[];
  const modules = (learn?.modules ?? []) as { lesson?: string }[];
  return {
    id,
    name: String(site.site?.name ?? id),
    tagline: String(site.site?.tagline ?? ""),
    domain: String(topic.domain ?? ""),
    headline: String(meta.headline ?? ""),
    updatedAt: String(meta.collectedAt ?? meta.curatedAt ?? meta.createdAt ?? ""),
    stories: updates.length,
    themes: (topic.sectors ?? []).length,
    lessons: { written: modules.filter((m) => m.lesson).length, total: modules.length },
    documents: library.filter((d) => !d.error).length,
    goal: String(topic.learn?.goal ?? ""),
    // Added from the web: waits for its owner to sign in with Google, but only on a hub where sign-in is set up.
    ...(await (async () => { const o = await read("topic/owner.json"); return { web: o?.web === true, daily: !signIn || o?.daily !== false }; })()),
  };
}

async function site() {
  const hub = await loadHub();
  const ids = await subjectIds();
  await rm("public", { recursive: true, force: true });
  await mkdir("public", { recursive: true });
  // The Ask app is the same for every subject (it reads ../api/v1 next to it): build it once.
  const app = path.join(".hub-cache", "public", "app");
  const built = spawnSync(process.execPath, ["--import", TSX, path.join(CORE, "src", "build-pages.ts")], { stdio: "inherit", env: { ...process.env, DEPLOYER_PACK: path.resolve(".hub-cache") } }).status === 0;
  const failed: string[] = [];
  for (const id of ids) {
    const dir = path.join(SUBJECTS, id);
    const ok = deployer("build-api", dir, [], { DEPLOYER_HUB: JSON.stringify({ name: hub.name, repo: hub.repo, id: hub.id, subject: id, relay: hub.relay }) });
    if (!ok) { failed.push(id); continue; }
    await cp(path.join(dir, "public"), path.join("public", id), { recursive: true });
    if (built) await cp(app, path.join("public", id, "app"), { recursive: true });
  }
  const subjects = await Promise.all(ids.filter((id) => !failed.includes(id)).map((id) => summary(id, Boolean(hub.googleClientId))));
  const pending = [];
  for (const d of existsSync(SUBJECTS) ? await readdir(SUBJECTS) : []) {
    const f = path.join(SUBJECTS, d, "topic", "pending.json");
    if (!d.startsWith(".") && existsSync(f) && existsSync(path.join(SUBJECTS, d, "topic", "setup.json"))) pending.push({ id: d, ...JSON.parse(await readFile(f, "utf8")) });
  }
  // Where each web request stands, so the hub page follows it from this file (no GitHub API, no
  // hourly limit): its stage, its subject, and when its sources last changed. Never the key hash.
  const requests: Record<string, { stage: string; subject?: string; changed?: string }> = {};
  for (const f of existsSync("requests") ? await readdir("requests") : []) {
    if (!/^[a-f0-9]{16}\.json$/.test(f)) continue;
    const r = JSON.parse(await readFile(path.join("requests", f), "utf8").catch(() => "{}"));
    // Its sources checklist, for the Sources button (no GitHub API from the page).
    if (r.proposal) { await mkdir(path.join("public", "sources"), { recursive: true }); await writeFile(path.join("public", "sources", `${f.slice(0, 16)}.md`), String(r.proposal)); }
    requests[f.slice(0, 16)] = { stage: String(r.stage ?? ""), ...(r.subject ? { subject: String(r.subject) } : {}), ...(r.changed ? { changed: String(r.changed) } : {}) };
  }
  await writeFile(path.join("public", "hub.json"), JSON.stringify({ generatedAt: new Date().toISOString(), hub, subjects, pending, requests }) + "\n");
  const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const page = (await readFile(path.join(CORE, "site", "hub.html"), "utf8")).replace(/\{\{(name|tagline)\}\}/g, (_, k: "name" | "tagline") => esc(hub[k]));
  await writeFile(path.join("public", "index.html"), page);
  await cp(path.join(CORE, "site", "desk.css"), path.join("public", "desk.css"));
  await cp(path.join(CORE, "site", "preview.html"), path.join("public", "preview.html"));
  await cp(path.join(CORE, "site", "grok.js"), path.join("public", "grok.js"));
  console.log(`Hub site: ${subjects.length} subject${subjects.length === 1 ? "" : "s"} in public/${failed.length ? `; couldn't build ${failed.join(", ")}` : ""}.`);
  if (failed.length && !subjects.length) process.exit(1);
}

async function init() {
  if (existsSync(HUB_FILE)) return console.log("This folder is already a hub.");
  await writeFile(HUB_FILE, `# Your learning hub. Each subject lives in subjects/<id>/ and is added from the hub's home page.\n${stringify({ name: opt("name") ?? "My learning hub", tagline: "Everything I'm learning, refreshed every morning" })}`);
  await mkdir(SUBJECTS, { recursive: true });
  await writeFile(path.join(SUBJECTS, ".gitkeep"), "");
  console.log("Hub ready: add a subject with `deployer hub propose --from-file request.md`.");
}

/** Which subject a request means: its id, its name, or the only subject there is. Prints the id. */
async function resolve() {
  const ids = await subjectIds();
  const from = opt("from-file");
  const { formAnswer } = await import("./library.ts");
  const want = (from ? formAnswer(await readFile(from, "utf8"), /Which subject/) : args.filter((a) => !a.startsWith("--")).join(" ")).trim().toLowerCase();
  const names = await Promise.all(ids.map(async (id) => ({ id, name: String((parse(await readFile(path.join(SUBJECTS, id, "topic", "site.yaml"), "utf8").catch(() => "")) ?? {}).site?.name ?? id) })));
  const hit =
    names.find((x) => x.id === slug(want) || x.name.toLowerCase() === want) ??
    names.find((x) => want && (x.name.toLowerCase().includes(want) || want.includes(x.name.toLowerCase()) || want.includes(x.id))) ??
    (ids.length === 1 && (!want || want === "_no response_") ? names[0] : undefined);
  if (!hit) fail(`Couldn't tell which subject "${want}" means. Subjects: ${names.map((x) => `${x.name} (${x.id})`).join(", ") || "none yet"}.`);
  console.log(hit!.id);
}

switch (command) {
  case "resolve":
    await resolve();
    break;
  case "list":
    console.log(JSON.stringify(await subjectIds()));
    break;
  case "propose":
    await propose();
    break;
  case "build-subject":
    await buildSubject();
    break;
  case "choose":
    await choose();
    break;
  case "sources":
    await sources();
    break;
  case "remove":
    await remove();
    break;
  case "site":
    await site();
    break;
  case "init":
    await init();
    break;
  default:
    console.log("Usage: deployer hub list | init | propose --from-file <request> | build-subject <id> [--choose <checklist>] | sources <id> --keep f0,y1 | remove <id> | site");
    process.exit(command ? 1 : 0);
}
