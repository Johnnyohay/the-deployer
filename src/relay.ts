/**
 * deployer relay --repo <owner>/<hub> [--google-client-id <id>] [--origin <url>]
 *
 * Deploys the hub's relay (relay/worker.js) to the free Cloudflare Workers plan, so people
 * without a GitHub account can add subjects from the hub's page. One worker per hub, named
 * after it. Needs a Cloudflare login once on this computer: npx wrangler login.
 * Run inside the hub's folder to also write `relay:` (and `googleClientId:`) into hub.yaml;
 * the hub's next publish turns the page's web flow on.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const fail = (msg: string): never => { console.error(msg); process.exit(1); };

const RELAY_DIR = fileURLToPath(new URL("../relay", import.meta.url));
const repo = opt("repo") ?? process.env.GITHUB_REPOSITORY ?? fail("Which hub? deployer relay --repo <owner>/<hub>");
if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) fail(`Not a repository: ${repo}`);
const [owner, name] = repo.split("/");
const origin = opt("origin") ?? `https://${owner.toLowerCase()}.github.io`;
const clientId = opt("google-client-id") ?? "";
const worker = `relay-${name}`.toLowerCase().replace(/[^a-z0-9-]/g, "-").slice(0, 60);

const run = spawnSync("npx", ["-y", "wrangler@4", "deploy", "--name", worker,
  "--var", `REPO:${repo}`, "--var", `ALLOWED_ORIGIN:${origin}`, "--var", `GOOGLE_CLIENT_ID:${clientId}`],
  { cwd: RELAY_DIR, encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
process.stdout.write(run.stdout ?? "");
if (run.status !== 0) fail("Deploying the relay failed. Logged in to Cloudflare? Run: npx wrangler login");
const url = /https:\/\/[\w.-]+\.workers\.dev/.exec(run.stdout ?? "")?.[0] ?? fail("Deployed, but Cloudflare gave no workers.dev address. Register one at dash.cloudflare.com → Workers.");
console.log(`\nRelay for ${repo}: ${url}`);

// In the hub's folder: point hub.yaml at it.
if (existsSync("hub.yaml")) {
  let y = await readFile("hub.yaml", "utf8");
  const set = (key: string, value: string) => {
    const line = `${key}: ${value}`;
    y = new RegExp(`^${key}:.*$`, "m").test(y) ? y.replace(new RegExp(`^${key}:.*$`, "m"), line) : `${y.trimEnd()}\n${line}\n`;
  };
  set("relay", url);
  if (clientId) set("googleClientId", clientId);
  await writeFile("hub.yaml", y);
  console.log(`Wrote it to ${path.resolve("hub.yaml")}: commit and push, and the hub's page takes requests from anyone.`);
} else {
  console.log(`Add to the hub's hub.yaml:  relay: ${url}`);
}
