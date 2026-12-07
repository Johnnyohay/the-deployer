/**
 * The learning path (data/learn.json): an ordered course on the pack's subject, built from the
 * person's own library first and the news second. `deployer curate` keeps it current, and
 * `deployer learn` runs it on its own (`--rebuild` starts the outline over).
 *
 * - Outline (AI, rarely): 5-10 modules from first principles to what is happening now, each
 *   with a goal, its themes, the terms it teaches and searches that find its material. It is
 *   drawn again only when the library or the themes change, or on --rebuild; modules that keep
 *   their title keep their lesson.
 * - Lessons (AI): for each module, a short lesson written from the best passages of the
 *   library and the latest stories, citing them, plus questions to check yourself and
 *   questions to take to Ask. Missing lessons are written first; after that the oldest lesson
 *   is refreshed once a week so "what is happening now" stays true.
 * - Readings (no AI, every run): the passages, stories and videos that fit each module.
 */
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { z } from "zod/v4";
import type { Desk } from "./store.ts";
import { loadLibrary, searchLibrary, type LibraryDoc } from "./library.ts";
import { searchUpdates } from "./kb.ts";
import { loadTopic, type Topic } from "./topic.ts";
import { AI_PARALLEL, pool } from "./pool.ts";

const LEARN_FILE = "data/learn.json";
const LEVELS = ["basics", "core", "deeper", "now"] as const;

export interface Reading { kind: "doc" | "story" | "video"; title: string; url?: string; cite?: string; page?: number; quote?: string; date?: string; source?: string }
export interface Module {
  id: string;
  title: string;
  level: (typeof LEVELS)[number];
  goal: string;
  themes: string[];
  terms: string[];
  searches: string[];
  lesson?: string;
  check?: { q: string; a: string }[];
  ask?: string[];
  readings: Reading[];
  writtenAt?: string;
  by?: string;
}
export interface LearnPath { builtAt: string; basis: string; goal: string; level: string; intro?: string; modules: Module[] }

export async function loadLearn(): Promise<LearnPath | null> {
  try {
    return JSON.parse(await readFile(LEARN_FILE, "utf8")) as LearnPath;
  } catch {
    return null;
  }
}

/** What the outline depends on: the themes and which documents are in the library. */
const basisOf = (topic: Topic, docs: LibraryDoc[]) =>
  createHash("sha1").update(JSON.stringify([topic.domain, topic.learn, topic.sectors.map((s) => s.id), docs.filter((d) => !d.error).map((d) => d.id).sort()])).digest("hex").slice(0, 12);

const idOf = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "module";

/** The readings for a module: library passages first, then recent stories and videos. */
function readingsFor(m: Pick<Module, "title" | "terms" | "searches" | "themes">, desk: Desk, docs: LibraryDoc[]): Reading[] {
  const seenDoc = new Map<string, number>();
  const passages: Reading[] = [];
  for (const q of [m.title, ...m.searches, ...m.terms]) {
    for (const p of searchLibrary(docs, { query: q, limit: 4 }).passages) {
      if (passages.some((x) => x.cite === p.cite) || (seenDoc.get(p.doc) ?? 0) >= 2) continue;
      seenDoc.set(p.doc, (seenDoc.get(p.doc) ?? 0) + 1);
      const d = docs.find((x) => x.title === p.doc)!;
      passages.push({ kind: "doc", title: p.doc, cite: p.cite, page: p.page, quote: p.text.slice(0, 280), url: d.source });
    }
  }
  const stories: Reading[] = [];
  const since = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
  for (const q of [...m.searches, ...m.terms, m.title]) {
    for (const u of searchUpdates(desk, { query: q, sectors: m.themes.length ? m.themes : undefined, since, limit: 3 }).updates) {
      if (stories.some((x) => x.title === u.title)) continue;
      stories.push({ kind: "story", title: u.title, date: u.date, source: u.source?.split(" [")[0] ?? undefined, url: u.source?.match(/https?:\/\/\S+/)?.[0] });
    }
  }
  const vq = [...m.terms, ...m.searches].map((x) => x.toLowerCase()).filter((x) => x.length > 3);
  const videos: Reading[] = (desk.videos ?? [])
    .filter((v) => vq.some((q) => v.title.toLowerCase().includes(q)))
    .slice(0, 2)
    .map((v) => ({ kind: "video", title: v.title, url: `https://www.youtube.com/watch?v=${v.id}`, source: v.channel }));
  return [...passages.slice(0, 5), ...stories.slice(0, 4), ...videos];
}

/**
 * Small models often write a lesson as one block and cite the definitions they were given as a
 * source. Drops those labels and splits a block into paragraphs of about three sentences.
 */
export function tidyLesson(text: string): string {
  const t = text.replace(/\s*\[(?:definitions?(?: on the site)?|glossary|site definitions?)\]/gi, "").trim();
  if (/\n\s*\n/.test(t) || t.length < 600) return t;
  // A sentence ends at . ! or ? (and any citations right after it) followed by a capital, so
  // "p. 139" inside a citation never splits.
  const sentences = t.split(/(?<=[.!?](?:\s*\[[^\]]+\][.]?)*)\s+(?=[A-Z“"])/);
  const paras: string[] = [];
  for (let i = 0; i < sentences.length; i += 3) paras.push(sentences.slice(i, i + 3).join(" ").trim());
  return paras.join("\n\n");
}

const Outline = z.object({
  intro: z.string().min(20).max(500).describe("Two sentences to the learner: what this path covers and how it is ordered"),
  modules: z.array(z.object({
    title: z.string().min(3).max(80),
    level: z.enum(LEVELS).describe("basics = first principles and vocabulary; core = how the parts work; deeper = harder ideas, debates and numbers; now = what is happening this month"),
    goal: z.string().min(10).max(240).describe("One sentence: what the learner can do or explain after this module"),
    themes: z.array(z.string()).max(3).describe("Theme ids it belongs to"),
    terms: z.array(z.string().min(2).max(50)).min(2).max(6).describe("The key terms it teaches"),
    searches: z.array(z.string().min(3).max(60)).min(2).max(4).describe("Short search phrases that find this module's material in documents and news"),
  })),
});

const Lesson = z.object({
  lesson: z.string().min(300).max(3200).describe("The lesson, 180-320 words, in short paragraphs separated by blank lines"),
  check: z.array(z.object({ q: z.string().min(10), a: z.string().min(10).max(500) })).min(2).max(4).describe("Questions that check understanding, each with a short model answer"),
  ask: z.array(z.string().min(10).max(160)).min(2).max(3).describe("Follow-up questions worth asking the assistant"),
});

/**
 * Builds or updates the learning path. `ai` is the AI's label, or null when none is available
 * (then only the readings are refreshed). Returns what changed, for the curator's log.
 */
export async function updateLearningPath(desk: Desk, ai: string | null, opts: { rebuild?: boolean; maxLessons?: number; log?: (m: string) => void } = {}): Promise<string[]> {
  const log = opts.log ?? console.log;
  const topic = await loadTopic();
  const docs = (await loadLibrary()).filter((d) => !d.error);
  const glossary = JSON.parse(await readFile("data/glossary.json", "utf8").catch(() => "[]")) as { term: string; short: string }[];
  const basis = basisOf(topic, docs);
  let path = await loadLearn();
  const changes: string[] = [];
  const themeIds = new Set(topic.sectors.map((s) => s.id));
  const { askJson } = await import("./ai.ts");

  // ---- outline ----
  if (ai && (!path || opts.rebuild || path.basis !== basis)) {
    try {
      const o = await askJson(Outline, {
        tier: "smart",
        system: `You design a short self-study course on ${topic.domain} for ${topic.audience}. ${topic.learn.goal ? `Their goal: ${topic.learn.goal}. ` : ""}They start as ${topic.learn.level === "beginner" ? "a beginner, so begin from first principles" : topic.learn.level === "intermediate" ? "someone who knows the basics, so spend little time on them" : "an expert, so skip the basics and go deep"}. Write ${topic.learn.modules} modules in learning order, from basics to what is happening now; each builds on the ones before. ${docs.length ? "The learner's own documents are listed; build the course around what they cover and fill the gaps." : ""} Be accurate and neutral.`,
        user: [
          `Themes (id = name: why it matters): ${topic.sectors.map((s) => `${s.id} = ${s.name}: ${s.soWhat}`).join("; ")}`,
          docs.length ? `The learner's documents:\n${docs.slice(0, 25).map((d) => `- ${d.title}${d.summary ? `: ${d.summary}` : ""}${d.points?.length ? ` Key points: ${d.points.join(" ")}` : ""}`).join("\n")}` : "",
          glossary.length ? `Terms already defined on the site: ${glossary.slice(0, 40).map((g) => g.term).join(", ")}` : "",
        ].filter(Boolean).join("\n\n"),
      });
      const old = new Map((path?.modules ?? []).map((m) => [m.id, m]));
      const modules: Module[] = o.modules.slice(0, 12).map((m) => {
        const id = idOf(m.title);
        const kept = old.get(id);
        return { id, title: m.title, level: m.level, goal: m.goal, themes: m.themes.filter((t) => themeIds.has(t)), terms: m.terms, searches: m.searches, readings: [], ...(kept?.lesson ? { lesson: kept.lesson, check: kept.check, ask: kept.ask, writtenAt: kept.writtenAt, by: kept.by } : {}) };
      });
      // Two modules with the same title would share an id; number the second.
      modules.forEach((m, i) => { if (modules.findIndex((x) => x.id === m.id) !== i) m.id += `-${i + 1}`; });
      path = { builtAt: new Date().toISOString(), basis, goal: topic.learn.goal, level: topic.learn.level, intro: o.intro, modules };
      changes.push(`${opts.rebuild || !old.size ? "drew" : "redrew"} the learning path (${modules.length} modules)`);
      log(`  learning path: ${modules.map((m) => m.title).join(" → ")}`);
    } catch (err) {
      log(`  learning path outline skipped: ${(err as Error).message.split("\n")[0]}`);
    }
  }
  if (!path) return changes;

  // ---- readings (no AI) ----
  for (const m of path.modules) m.readings = readingsFor(m, desk, docs);

  // ---- lessons ----
  if (ai) {
    const missing = path.modules.filter((m) => !m.lesson);
    const stale = [...path.modules].filter((m) => m.lesson && String(m.writtenAt ?? "") < new Date(Date.now() - 7 * 864e5).toISOString()).sort((a, b) => String(a.writtenAt).localeCompare(String(b.writtenAt))).slice(0, 1);
    const todo = [...missing, ...stale].slice(0, Number(process.env.LEARN_LESSONS ?? opts.maxLessons ?? 12));
    let written = 0;
    await pool(todo, AI_PARALLEL, async (m) => {
      const passages = m.readings.filter((r) => r.kind === "doc");
      const full = passages.map((r) => {
        const hit = searchLibrary(docs, { query: [m.title, ...m.terms].join(" "), doc: r.title, limit: 1 }).passages[0];
        return `${r.cite}\n${(hit && hit.cite === r.cite ? hit.text : r.quote) ?? ""}`;
      });
      const stories = m.readings.filter((r) => r.kind === "story").map((r) => `- ${r.date} ${r.title} [${r.source ?? "news"}]`);
      const terms = glossary.filter((g) => m.terms.some((t) => t.toLowerCase() === g.term.toLowerCase())).map((g) => `${g.term}: ${g.short}`);
      try {
        const out = await askJson(Lesson, {
          tier: "smart",
          system: `You teach ${topic.domain} to ${topic.audience}, one module of a course at a time. Write plainly: short sentences, every term explained the first time, one concrete example. Base the lesson on the learner's documents and the stories given, and cite them in brackets exactly as labelled, e.g. ${passages[0]?.cite ?? "[Reuters]"}. Where you add widely accepted background that isn't in the material, keep it brief and uncited; never invent facts, numbers or quotes.${m.level === "now" ? " This module is about what is happening now: lead with the stories." : ""}`,
          user: [
            `Module ${path.modules.indexOf(m) + 1} of ${path.modules.length}: ${m.title} (${m.level})`,
            `Goal: ${m.goal}`,
            `Terms to teach: ${m.terms.join(", ")}`,
            path.modules.indexOf(m) > 0 ? `Earlier modules: ${path.modules.slice(0, path.modules.indexOf(m)).map((x) => x.title).join("; ")}` : "",
            terms.length ? `Definitions on the site:\n${terms.join("\n")}` : "",
            full.length ? `From the learner's documents:\n\n${full.join("\n\n")}` : "",
            stories.length ? `Recent stories:\n${stories.join("\n")}` : "",
          ].filter(Boolean).join("\n\n"),
        });
        Object.assign(m, out, { lesson: tidyLesson(out.lesson), writtenAt: new Date().toISOString(), by: ai });
        written++;
        log(`  wrote the lesson "${m.title}"`);
      } catch (err) {
        log(`  lesson "${m.title}" skipped: ${(err as Error).message.split("\n")[0]}`);
      }
    });
    if (written) changes.push(`wrote ${written} lesson${written === 1 ? "" : "s"}`);
  }
  await writeFile(LEARN_FILE, JSON.stringify(path, null, 1) + "\n");
  return changes;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { loadDesk } = await import("./store.ts");
  const { aiAvailable } = await import("./ai.ts");
  const ai = await aiAvailable();
  if (!ai) console.log("No AI available: refreshing readings only.");
  const changes = await updateLearningPath(await loadDesk(), ai, { rebuild: process.argv.includes("--rebuild") });
  const { buildApi } = await import("./build-api.ts");
  await buildApi(await (await import("./store.ts")).loadDesk());
  console.log(changes.length ? `Learning path: ${changes.join("; ")}.` : "Learning path: readings refreshed.");
}
