/**
 * The library: the person's own material, next to the news. Two ways in:
 *
 * - Files in the pack's library/ folder: PDF, Word (.docx), Markdown, text or HTML. On GitHub,
 *   attach them to a "Set me up" or "Change my setup" issue (they are saved here), or upload
 *   them to library/ in the repo. Locally: `deployer library --add <file>`.
 * - Links in topic/library.yaml: public pages and PDFs, fetched and read like a file.
 *   `deployer library --add <url>` adds one.
 *
 * `deployer library` reads everything, splits each document into passages that Ask can cite
 * ("[Title, p. 4]"), tags them with the pack's themes, and (when an AI is available) writes a
 * short summary and key points for each new document. Unchanged documents are not read
 * again. The result is data/library.json, which the site, the learning path and Ask use.
 */
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parse, stringify } from "yaml";
import { z } from "zod/v4";
import { compileRule, loadTopic, loadYaml } from "./topic.ts";
import { slug } from "./store.ts";

export const LIBRARY_DIR = "library";
const LIBRARY_FILE = "data/library.json";
const LINKS_FILE = "topic/library.yaml";
export const FILE_TYPES = [".pdf", ".docx", ".md", ".markdown", ".txt", ".html", ".htm"];
const MAX_CHARS = 400_000; // per document: about 150 pages of text
const PASSAGE = 1200; // characters per passage, roughly a long paragraph

const Links = z.object({
  links: z.array(z.object({ url: z.url(), title: z.string().optional(), note: z.string().optional() })).default([]),
});
export const loadLinks = async () => (existsSync(LINKS_FILE) ? (await loadYaml(LINKS_FILE, Links)).links : []);

export interface Passage { id: string; text: string; page?: number }
export interface LibraryDoc {
  id: string;
  title: string;
  kind: "file" | "link";
  /** The file's path in the pack (library/…) or the link's URL. */
  source: string;
  hash: string;
  addedAt: string;
  words: number;
  pages?: number;
  themes: string[];
  summary?: string;
  points?: string[];
  passages: Passage[];
  error?: string;
}

// ---- reading ----

const decode = (s: string) => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)));

/** Readable text from an HTML page: drops scripts, styles, navigation and footers, keeps paragraphs. */
export function htmlToText(html: string): { title?: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  const main = /<(article|main)\b[\s\S]*?<\/\1>/i.exec(html)?.[0] ?? html;
  const text = decode(
    main
      .replace(/<(script|style|noscript|svg|nav|footer|header|aside|form)\b[\s\S]*?<\/\1>/gi, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)\s*\/?>/gi, "\n")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: title ? decode(title).replace(/\s+/g, " ").trim() : undefined, text };
}

async function readPdf(data: Uint8Array): Promise<{ title?: string; pages: string[] }> {
  const { extractText, getDocumentProxy, getMeta } = await import("unpdf");
  const pdf = await getDocumentProxy(data);
  const { text } = await extractText(pdf, { mergePages: false });
  // The PDF's own title, when it has a real one (not "Microsoft Word - draft3.docx" or "untitled").
  const meta = await getMeta(pdf).catch(() => null);
  const t = String((meta?.info as Record<string, unknown> | undefined)?.Title ?? "").replace(/\s+/g, " ").trim();
  const title = t.length > 4 && t.length < 200 && !/^(untitled|microsoft|document\d*|slide\s*\d*)\b|\.(docx?|pdf|pptx?|indd)$/i.test(t) ? t : undefined;
  const pages = (text as string[]).map((x) => x.replace(/[ \t]+/g, " ").trim());
  return { title: title ?? coverTitle(pages[0] ?? ""), pages };
}

/** A title from a short cover page: its first lines, up to about 80 characters ("Global Trade Outlook and Statistics April 2024"). */
export function coverTitle(cover: string): string | undefined {
  if (!cover || cover.length > 600) return undefined;
  const lines = cover.split("\n").map((l) => l.trim()).filter((l) => /\p{L}{2}/u.test(l) && !/^(\p{Lu} ){3,}/u.test(l));
  let out = "";
  for (const l of lines) {
    if (out && (out + " " + l).length > 80) break;
    out = out ? `${out} ${l}` : l;
  }
  return out.length >= 6 ? out : undefined;
}

/** The text of one document, as pages (PDFs) or one block, plus a title when the file has one. */
export async function readDocument(name: string, data: Uint8Array, contentType = ""): Promise<{ title?: string; pages: string[] }> {
  const ext = path.extname(name.split("?")[0]).toLowerCase();
  const head = new TextDecoder().decode(data.slice(0, 5));
  if (ext === ".pdf" || contentType.includes("pdf") || head === "%PDF-") return readPdf(data);
  if (ext === ".docx" || contentType.includes("officedocument.wordprocessingml")) {
    const mammoth = (await import("mammoth")).default;
    return { pages: [(await mammoth.extractRawText({ buffer: Buffer.from(data) })).value] };
  }
  const text = new TextDecoder().decode(data);
  if (ext === ".html" || ext === ".htm" || contentType.includes("html") || /^\s*<(!doctype|html)/i.test(text)) {
    const page = htmlToText(text);
    return { title: page.title, pages: [page.text] };
  }
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  return { title: heading, pages: [text] };
}

/** Splits pages into passages of about PASSAGE characters, on paragraph and sentence boundaries. */
export function toPassages(docId: string, pages: string[], paged: boolean): Passage[] {
  const out: Passage[] = [];
  let budget = MAX_CHARS;
  pages.forEach((pageText, p) => {
    const paras = pageText.split(/\n\s*\n|(?<=[.!?])\s{2,}/).map((x) => x.replace(/\s+/g, " ").trim()).filter((x) => x.length > 1);
    let cur = "";
    const flush = () => {
      if (cur.trim().length > 40 && budget > 0) {
        out.push({ id: `${docId}#${out.length + 1}`, text: cur.trim(), ...(paged ? { page: p + 1 } : {}) });
        budget -= cur.length;
      }
      cur = "";
    };
    for (const para of paras) {
      // A paragraph longer than a passage is cut at sentence ends.
      const pieces = para.length > PASSAGE ? para.match(new RegExp(`.{1,${PASSAGE}}(?:[.!?](?=\\s)|$)|.{1,${PASSAGE}}`, "g")) ?? [para] : [para];
      for (const piece of pieces) {
        if (cur && cur.length + piece.length > PASSAGE) flush();
        cur += (cur ? "\n\n" : "") + piece.trim();
      }
    }
    flush();
  });
  return out;
}

const hashOf = (data: Uint8Array | string) => createHash("sha1").update(data).digest("hex").slice(0, 16);
// "WTO-Global-Trade-Outlook-2024.pdf" → "WTO Global Trade Outlook 2024".
const prettyName = (file: string) => path.basename(file, path.extname(file)).replace(/[-_]+/g, " ").replace(/\s+/g, " ").trim().replace(/^[a-z]/, (c) => c.toUpperCase());

async function fetchLink(url: string): Promise<{ data: Uint8Array; type: string }> {
  const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 (compatible; TheDeployer/0.1; +https://github.com/Johnnyohay/the-deployer)" }, redirect: "follow", signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { data: new Uint8Array(await res.arrayBuffer()), type: res.headers.get("content-type") ?? "" };
}

// ---- adding material ----

/** Files a GitHub issue had attached (github.com/user-attachments/…), downloaded into library/. */
const ATTACHMENT = /https:\/\/github\.com\/user-attachments\/(?:files|assets)\/[^\s)\]"'>]+/g;
// Issue-form answers come as "### Label\n\nanswer"; links are read only from the documents question.
const DOC_SECTION = /^###\s*(?:Documents|Files|Your own|Material|Sources to learn)[^\n]*\n([\s\S]*?)(?=^###\s|$(?![\s\S]))/im;

/**
 * An issue body without its documents section and attachments, so the AI that drafts or changes
 * the settings never mistakes a document for a news source; the documents go to the library.
 */
export function withoutDocuments(text: string): string {
  return text.replace(DOC_SECTION, "").replace(/!?\[[^\]]*\]\(https:\/\/github\.com\/user-attachments\/[^)\s]+\)/g, "").replace(ATTACHMENT, "").replace(/\n{3,}/g, "\n\n").trim();
}

/** One issue-form answer ("### Label" then the answer), or "" when it is missing or left empty. */
export function formAnswer(text: string, label: RegExp): string {
  const m = new RegExp(`^###\\s*${label.source}[^\\n]*\\n([\\s\\S]*?)(?=^###\\s|$(?![\\s\\S]))`, "im").exec(text);
  const a = m?.[1].trim() ?? "";
  return a === "_No response_" ? "" : a;
}

export interface Added { files: string[]; links: string[]; failed: string[] }

/** Saves what a request brings: attached files into library/, other links into topic/library.yaml. */
export async function addFromRequest(text: string): Promise<Added> {
  const added: Added = { files: [], links: [], failed: [] };
  const attachments = [...new Set(text.match(ATTACHMENT) ?? [])];
  // Markdown attachment links look like [report.pdf](https://github.com/user-attachments/files/123/report.pdf).
  const named = new Map([...text.matchAll(/\[([^\]]+)\]\((https:\/\/github\.com\/user-attachments\/[^)\s]+)\)/g)].map((m) => [m[2], m[1]]));
  for (const url of attachments) {
    try {
      await addFile(url, named.get(url));
      added.files.push(named.get(url) ?? path.basename(new URL(url).pathname));
    } catch (err) {
      added.failed.push(`${named.get(url) ?? url} (${(err as Error).message})`);
    }
  }
  const section = DOC_SECTION.exec(text)?.[1] ?? "";
  const links = [...new Set((section.match(/https?:\/\/[^\s)\]"'>]+/g) ?? []).filter((u) => !u.startsWith("https://github.com/user-attachments/")))];
  for (const url of links) if (await addLink(url)) added.links.push(url);
  return added;
}

/** Copies a local file, or downloads a URL, into library/. Returns the saved path. */
export async function addFile(from: string, name?: string): Promise<string> {
  await mkdir(LIBRARY_DIR, { recursive: true });
  if (/^https?:\/\//.test(from)) {
    const headers: Record<string, string> = {};
    // Attachments on a private repo need the job's token.
    if (process.env.GH_TOKEN && from.startsWith("https://github.com/")) headers.authorization = `token ${process.env.GH_TOKEN}`;
    const res = await fetch(from, { headers, redirect: "follow", signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = new Uint8Array(await res.arrayBuffer());
    let file = name ?? path.basename(new URL(from).pathname);
    if (!FILE_TYPES.includes(path.extname(file).toLowerCase())) {
      const type = res.headers.get("content-type") ?? "";
      file += type.includes("pdf") || new TextDecoder().decode(data.slice(0, 5)) === "%PDF-" ? ".pdf" : type.includes("wordprocessingml") ? ".docx" : type.includes("html") ? ".html" : ".txt";
    }
    const dest = path.join(LIBRARY_DIR, safeName(file));
    await writeFile(dest, data);
    return dest;
  }
  if (!FILE_TYPES.includes(path.extname(from).toLowerCase())) throw new Error(`can't read ${path.extname(from) || "files without an extension"} yet (use ${FILE_TYPES.join(", ")})`);
  const dest = path.join(LIBRARY_DIR, safeName(path.basename(from)));
  await copyFile(from, dest);
  return dest;
}

const safeName = (file: string) => {
  const ext = path.extname(file).toLowerCase();
  // Safe for a URL, but keeps the name's capitals, so "WTO_Trade_Outlook.pdf" reads back as "WTO Trade Outlook".
  const base = path.basename(file, path.extname(file)).normalize("NFKD").replace(/[^\w-]+/g, "-").replace(/_+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 80);
  return `${base || "document"}${ext}`;
};

/** Adds a public page or PDF to topic/library.yaml. Returns false when it is already there. */
export async function addLink(url: string, title?: string): Promise<boolean> {
  const doc = existsSync(LINKS_FILE) ? (parse(await readFile(LINKS_FILE, "utf8")) ?? {}) : {};
  const links: { url: string; title?: string }[] = doc.links ?? [];
  if (links.some((l) => l.url === url)) return false;
  links.push(title ? { url, title } : { url });
  await mkdir("topic", { recursive: true });
  await writeFile(LINKS_FILE, "# Public pages and PDFs to learn from. Each is read like a file in library/.\n# Add one with a \"Change my setup\" issue (paste the link) or `deployer library --add <url>`.\n\n" + stringify({ ...doc, links }, { lineWidth: 0 }));
  return true;
}

/** Removes a document by its title, file name or URL. Returns what was removed. */
export async function removeDocument(name: string): Promise<string | null> {
  const want = name.toLowerCase().trim();
  const lib = await loadLibrary();
  const doc = lib.find((d) => [d.title, d.source, path.basename(d.source)].some((x) => x.toLowerCase() === want || x.toLowerCase().includes(want)));
  if (!doc) return null;
  if (doc.kind === "link") {
    const file = parse(await readFile(LINKS_FILE, "utf8")) ?? {};
    file.links = (file.links ?? []).filter((l: { url: string }) => l.url !== doc.source);
    await writeFile(LINKS_FILE, stringify(file, { lineWidth: 0 }));
  } else {
    const { rm } = await import("node:fs/promises");
    await rm(doc.source, { force: true });
  }
  await saveLibrary(lib.filter((d) => d.id !== doc.id));
  return doc.title;
}

// ---- the library file ----

export async function loadLibrary(): Promise<LibraryDoc[]> {
  try {
    return JSON.parse(await readFile(LIBRARY_FILE, "utf8")) as LibraryDoc[];
  } catch {
    return [];
  }
}
const saveLibrary = async (docs: LibraryDoc[]) => {
  await mkdir("data", { recursive: true });
  await writeFile(LIBRARY_FILE, JSON.stringify(docs, null, 1) + "\n");
};

/** Every document the pack has: files in library/ and links in topic/library.yaml. */
async function sources(): Promise<{ kind: "file" | "link"; source: string; title?: string }[]> {
  const files = existsSync(LIBRARY_DIR)
    ? (await readdir(LIBRARY_DIR, { recursive: true })).map(String).filter((f) => FILE_TYPES.includes(path.extname(f).toLowerCase()) && !path.basename(f).startsWith(".") && path.basename(f).toLowerCase() !== "readme.md")
    : [];
  const links = await loadLinks();
  return [
    ...files.sort().map((f) => ({ kind: "file" as const, source: path.join(LIBRARY_DIR, f).split(path.sep).join("/") })),
    ...links.map((l) => ({ kind: "link" as const, source: l.url, title: l.title })),
  ];
}

/** Reads new and changed documents, drops removed ones, tags themes, and summarizes when it can. */
export async function refreshLibrary(log: (msg: string) => void = console.log): Promise<{ docs: LibraryDoc[]; changed: number }> {
  const topic = await loadTopic();
  const rules = topic.sectors.map((s) => ({ id: s.id, re: new RegExp(compileRule(s, s.id).source, "gi") }));
  const before = new Map((await loadLibrary()).map((d) => [d.source, d]));
  const docs: LibraryDoc[] = [];
  let changed = 0;
  for (const src of await sources()) {
    const old = before.get(src.source);
    try {
      let data: Uint8Array, type = "";
      if (src.kind === "file") {
        // A file is read again only when its contents change.
        data = new Uint8Array(await readFile(src.source));
        if (old && !old.error && old.hash === hashOf(data)) { docs.push(old); continue; }
      } else {
        // A link is read once; it is fetched again only after an error, or with --refresh-links.
        // (Also when the stored title is only the address: a newer reader may find a real one.)
        if (old && !old.error && !process.argv.includes("--refresh-links") && !/^[^\s]*\/[^\s]*$/.test(old.title)) { docs.push({ ...old, title: src.title ?? old.title }); continue; }
        ({ data, type } = await fetchLink(src.source));
      }
      // Hash first: the PDF reader takes over (empties) the buffer it is given, so it gets a copy.
      const hash = hashOf(data);
      const read = await readDocument(src.source, data.slice(), type);
      const id = old?.id ?? `doc-${slug(src.title ?? read.title ?? prettyName(src.kind === "file" ? src.source : new URL(src.source).pathname || src.source)).slice(0, 40)}-${hashOf(src.source).slice(0, 6)}`;
      const paged = read.pages.length > 1;
      const passages = toPassages(id, read.pages, paged);
      if (!passages.length) throw new Error(paged ? "no text found (a scanned PDF needs OCR first)" : "no readable text found");
      const all = passages.map((p) => p.text).join(" ");
      // Themes: the ones whose keywords appear most often, at least twice.
      const themes = rules.map((r) => ({ id: r.id, n: all.match(r.re)?.length ?? 0 })).filter((x) => x.n >= 2).sort((a, b) => b.n - a.n).slice(0, 4).map((x) => x.id);
      const title = src.title ?? read.title ?? (src.kind === "file" ? prettyName(src.source) : new URL(src.source).hostname.replace(/^www\./, "") + new URL(src.source).pathname.replace(/\/$/, ""));
      docs.push({
        id, title: title.slice(0, 160), kind: src.kind, source: src.source, hash, addedAt: old?.addedAt ?? new Date().toISOString(),
        words: all.split(/\s+/).length, ...(paged ? { pages: read.pages.length } : {}), themes, passages,
        // A changed document gets a new summary.
        ...(old?.hash === hash && old.summary ? { summary: old.summary, points: old.points } : {}),
      });
      changed++;
      log(`  read ${title} (${passages.length} passages${paged ? `, ${read.pages.length} pages` : ""})`);
    } catch (err) {
      const message = (err as Error).message.split("\n")[0];
      log(`  couldn't read ${src.source}: ${message}`);
      docs.push(old ? { ...old, error: message } : { id: `doc-${hashOf(src.source)}`, title: src.title ?? path.basename(src.source), kind: src.kind, source: src.source, hash: "", addedAt: new Date().toISOString(), words: 0, themes: [], passages: [], error: message });
    }
  }
  const removed = [...before.keys()].filter((k) => !docs.some((d) => d.source === k)).length;
  await summarize(docs, topic, log);
  await saveLibrary(docs);
  return { docs, changed: changed + removed };
}

/** A summary and key points for documents that have none yet (a few per run; needs an AI). */
async function summarize(docs: LibraryDoc[], topic: Awaited<ReturnType<typeof loadTopic>>, log: (msg: string) => void) {
  const todo = docs.filter((d) => !d.summary && !d.error && d.passages.length).slice(0, Number(process.env.LIBRARY_SUMMARIES ?? 6));
  if (!todo.length) return;
  const { aiAvailable, askJson } = await import("./ai.ts");
  if (!(await aiAvailable())) return log("  no AI right now: summaries wait for the next run.");
  const Out = z.object({
    summary: z.string().min(40).max(900).describe("2-4 plain sentences: what this document is and what it says"),
    points: z.array(z.string().min(10).max(300)).min(2).max(6).describe("The key points a learner should take from it, each one sentence"),
  });
  const { AI_PARALLEL, pool } = await import("./pool.ts");
  await pool(todo, AI_PARALLEL, async (d) => {
    // The opening and a sample from further in, so a long report isn't judged by its cover page.
    const p = d.passages;
    const sample = [...p.slice(0, 5), ...p.slice(5).filter((_, i, a) => i % Math.max(1, Math.floor(a.length / 4)) === 0).slice(0, 4)].map((x) => x.text).join("\n\n").slice(0, 9000);
    try {
      Object.assign(d, await askJson(Out, {
        system: `You summarize documents for ${topic.audience}, who is learning ${topic.domain}. Use only what the document says; plain words, no hype.`,
        user: `Title: ${d.title}\n\n${sample}`,
      }));
      log(`  summarized ${d.title}`);
    } catch (err) {
      log(`  summary of ${d.title} skipped: ${(err as Error).message.split("\n")[0]}`);
    }
  });
}

// ---- search lives in kb.ts (it also runs in the browser); re-exported here ----

export { searchLibrary, cite } from "./kb.ts";

/** The library without its passages, for listings. */
export const libraryIndex = (docs: LibraryDoc[]) => docs.map(({ passages, hash, ...d }) => ({ ...d, passages: passages.length }));

// ---- command line ----

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const args = process.argv.slice(2);
  const add = args.indexOf("--add");
  const remove = args.indexOf("--remove");
  if (add >= 0) {
    for (const x of args.slice(add + 1).filter((a) => !a.startsWith("--"))) {
      if (/^https?:\/\//.test(x) && !x.startsWith("https://github.com/user-attachments/")) console.log((await addLink(x)) ? `Added the link ${x}` : `Already in the library: ${x}`);
      else if (existsSync(x) && (await stat(x)).isDirectory()) {
        for (const f of (await readdir(x)).filter((f) => FILE_TYPES.includes(path.extname(f).toLowerCase()))) console.log(`Added ${await addFile(path.join(x, f))}`);
      } else console.log(`Added ${await addFile(x)}`);
    }
  } else if (remove >= 0) {
    const name = args.slice(remove + 1).join(" ");
    console.log((await removeDocument(name)) ? `Removed ${name}` : `Nothing in the library matches "${name}"`);
    process.exit(0);
  } else if (args.includes("--from-file")) {
    // A GitHub issue: saves what it brings and writes library-report.md for the reply.
    const r = await addFromRequest(await readFile(args[args.indexOf("--from-file") + 1], "utf8"));
    const got = [...r.files, ...r.links];
    console.log(`Saved ${r.files.length} files and ${r.links.length} links${r.failed.length ? `; couldn't get ${r.failed.join(", ")}` : ""}.`);
    if (!got.length && !r.failed.length) process.exit(0);
    const { docs } = await refreshLibrary();
    const ok = docs.filter((d) => !d.error);
    const bad = docs.filter((d) => d.error);
    await writeFile("library-report.md", `### Your library\n\n${got.length ? `Added ${got.map((x) => `\`${x}\``).join(", ")}. ` : ""}It now holds ${ok.length} document${ok.length === 1 ? "" : "s"} (${ok.reduce((n, d) => n + d.passages.length, 0)} passages Ask can cite); the learning path uses them from the next daily run.${bad.length ? `\n\nCouldn't read: ${bad.map((d) => `${d.title} (${d.error})`).join("; ")}.` : ""}${r.failed.length ? `\n\nCouldn't download: ${r.failed.join("; ")}.` : ""}\n`);
    process.exit(0);
  }
  if (!(await sources()).length) {
    console.log(`The library is empty. Add files with \`deployer library --add <file or folder>\`, links with \`deployer library --add <url>\`, or put files in ${LIBRARY_DIR}/.`);
    process.exit(0);
  }
  console.log("Reading the library…");
  const { docs, changed } = await refreshLibrary();
  const ok = docs.filter((d) => !d.error);
  console.log(`Library: ${ok.length} documents, ${ok.reduce((n, d) => n + d.passages.length, 0)} passages${changed ? ` (${changed} new or changed)` : ""}${docs.length > ok.length ? `; ${docs.length - ok.length} couldn't be read` : ""}.`);
  if (args.includes("--add") || args.includes("--remove")) {
    const { buildApi } = await import("./build-api.ts");
    const { loadDesk } = await import("./store.ts");
    await buildApi(await loadDesk());
  }
}
