/**
 * `deployer init`: plain-English interests in, a working pack out. No code, no YAML by hand.
 *
 *   deployer init --pack my-desk --describe "Trends in retail, supply chain and geopolitics, for a retail strategy lead"
 *   deployer init --pack my-desk            (asks the questions in the terminal)
 *   deployer init --pack . --from-file issue.md   (the GitHub "Set me up" issue)
 *   --learn "what I want to be able to do"        (the learning path's goal; optional)
 *
 * 1. Drafts the pack's ontology with an AI: what the subject is made of (themes with their
 *    keywords and why they matter, the kinds of things worth tracking, the kinds of events,
 *    the words the site should use), how Ask should talk, the sources and the key entities.
 * 2. Checks every source (see discover.ts) and adds a Google News search per theme, so each
 *    theme has coverage even where no site publishes a feed.
 * 3. Dry-runs the tagging on the live feeds and redrafts the keywords of themes that catch nothing.
 * 4. Writes topic/*.yaml and data/, then runs the first collect, curate and build.
 */
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stringify } from "yaml";
import { z } from "zod/v4";
import { askJson } from "./ai.ts";
import { discoverFeed, pool, resolveYouTube, siteUrl } from "./discover.ts";
import { fetchFeed, fetchFeedReport } from "./rss.ts";
import { compileRule, feedUrl, loadTopic, loadSources, scopeRule, type Feed } from "./topic.ts";
import { slug } from "./store.ts";
import { runStep } from "./run-step.ts";
import { draftScope } from "./scope.ts";
import { formAnswer, withoutDocuments } from "./library.ts";


// ---- what the AI drafts (lenient; normalized into the pack schema below) ----

const Phrases = z.array(z.string().min(2)).describe("Whole-word phrases matched case-insensitively in headlines and summaries");
// A word the site uses as a tab or heading; small models sometimes put a whole list here.
const Label = z.string().min(2).max(24).regex(/^[^,;/]+$/, "one short label, not a list");

const OntologyDraft = z.object({
  name: z.string().describe("A short, memorable name for the site, 1-3 words"),
  tagline: z.string().describe("One line under the name: what it follows, for whom"),
  domain: z.string().describe("A short noun phrase for the whole subject, e.g. 'retail, supply chains and geopolitics'"),
  audience: z.string().describe("Who reads it and what they want from it, one sentence starting lowercase, e.g. 'a retail strategy lead who wants to see supply shocks coming'"),
  vocab: z.object({
    theme: Label.describe("What one theme is called on the site, one or two words, e.g. Sector, Market, Region, Topic"),
    themes: Label.describe("The plural of theme, e.g. Sectors"),
    entity: Label.describe("What the tracked things are called, one or two words, e.g. Company, Brand, Player, Organization"),
    entities: Label.describe("The plural of entity, e.g. Companies"),
    state: z.string().describe("Heading for a theme's current situation, e.g. 'Where it stands'"),
    money: z.string().describe("Heading for the second part of a theme brief that fits this subject, e.g. 'Where the money is', 'Who's winning', 'Key numbers'"),
    watch: z.string().describe("Heading for what to watch next"),
  }),
  entityKinds: z.array(z.object({ id: z.string(), label: z.string(), plural: z.string() })).min(1).max(6)
    .describe("The kinds of things worth tracking for this subject, e.g. company, country, port, person, product"),
  sectors: z.array(z.object({
    name: z.string().describe("Theme name, 1-5 words"),
    keywords: Phrases.min(6).max(20).describe("Specific phrases, names, acronyms and their plural forms that a headline about this theme would contain. Each keyword alone must mean this theme: use names, technical terms and exact phrases. Never use generic business phrases that fit any news (strategic partnership, joint venture, growth, approval, market, new deal)."),
    soWhat: z.string().describe("One sentence: why a story in this theme usually matters to the audience"),
  })).min(5).max(14),
  storyTypes: z.array(z.object({
    name: z.string().describe("Kind of event, e.g. 'Deal', 'Policy', 'Earnings', 'Launch'"),
    weight: z.number().min(1).max(3).describe("3 = usually important, 1 = background"),
    keywords: Phrases.min(3).max(14),
  })).min(3).max(8).describe("Kinds of events, most specific first; the first that matches a story wins"),
  defaultType: z.string().describe("Type for stories that match no other, e.g. 'News'"),
  noise: Phrases.max(25).describe("Phrases of headlines to drop: personnel moves, webinars, podcasts, sponsored posts, roundups"),
  briefTitle: z.string().describe("Title of the daily brief, e.g. 'Today in retail, supply chain and geopolitics'"),
  ideas: z.object({
    wanted: z.boolean().describe("Whether the audience would want concrete ideas or actions suggested from the news"),
    label: z.string().describe("What to call them, e.g. 'Ideas to act on', 'Plays', 'Opportunities'"),
    intro: z.string().describe("One sentence explaining them"),
  }),
  searchExample: z.string().describe("3-4 comma-separated example searches"),
  language: z.string().describe("Language-region of the news to follow, e.g. en-US, en-GB, fr-FR"),
});
type OntologyDraft = z.infer<typeof OntologyDraft>;

const AskDraft = z.object({
  intro: z.string().describe("Two or three sentences: who the assistant is (by the site's name), who it helps, and what they want"),
  rules: z.array(z.string()).min(2).max(5).describe("Answering rules specific to this subject and audience"),
  examples: z.object({
    cite: z.string().describe("Two example source tags in brackets, e.g. '[Reuters] or [Supply Chain Dive]'"),
    query: z.string().describe("Two example searches in quotes, e.g. \"'port congestion' or 'tariff'\""),
    company: z.string().describe("One example tracked name in quotes"),
    paper: z.string().describe("Two example research topics in quotes"),
  }),
  modes: z.array(z.object({
    id: z.string().describe("camelCase id; use learn, news, advise, company and compare for those common ones"),
    label: z.string().describe("Short dropdown label, e.g. 'Teach me'"),
    instruction: z.string().describe("What the assistant should do in this mode, written as the user's request"),
    suggest: z.array(z.string()).min(3).max(4).describe("Suggested questions; use {scope} for the chosen theme or subject, {when} for the time range, {entity} for a chosen tracked name"),
  })).min(4).max(7).describe("Ways of asking: always learn, news, advise, company (deep dive on one tracked name) and compare, plus up to two that fit this audience"),
});

const SourcesDraft = z.object({
  publications: z.array(z.object({
    name: z.string(),
    homepage: z.string().describe("https URL of the site"),
    feed: z.string().optional().describe("RSS/Atom URL if you are confident of it"),
    tier: z.enum(["primary", "news", "research", "aggregator"]).describe("primary = official releases/filings/data; news = journalism and trade press; research = think tanks, analysts"),
  })).min(8).max(16).describe("The best free, public sources for this subject: trade press, major outlets' section feeds, official bodies, research groups. Prefer ones known to publish RSS."),
  youtube: z.array(z.object({ handle: z.string().describe("@handle"), name: z.string(), theme: z.string().describe("theme name it mostly covers") })).max(8)
    .describe("YouTube channels that regularly post about this subject; empty if none are good"),
});

const EntitiesDraft = z.object({
  entities: z.array(z.object({
    name: z.string(),
    kind: z.string().describe("one of the entity kind ids"),
    themes: z.array(z.string()).describe("theme names it belongs to"),
    about: z.string().describe("One factual line on who or what it is and why it matters here"),
    aliases: z.array(z.string()).max(4).describe("Other names or tickers used in headlines"),
  })).min(4).max(14),
});

const SeriesDraft = z.object({
  series: z.array(z.object({
    name: z.string().describe("Short name, e.g. 'US retail sales'"),
    code: z.string().describe("The exact FRED series code, e.g. RSXFS"),
    unit: z.string().describe("Unit, e.g. '$M', '%', 'index'"),
    theme: z.string().describe("The theme name it belongs to"),
    why: z.string().describe("One line on why this number matters to the audience"),
    better: z.enum(["up", "down", "neither"]).describe("Which direction is good news for the audience"),
  })).max(8),
});

const KeywordFix = z.object({
  sectors: z.array(z.object({ name: z.string(), keywords: Phrases.min(6).max(20) })),
});

// ---- helpers ----

const args = process.argv.slice(2);
const opt = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const idOf = (name: string) => slug(name).replace(/-/g, "").replace(/^(\d)/, "s$1").slice(0, 24) || "theme";
const uniqueIds = (names: string[]) => {
  const seen = new Set<string>();
  return names.map((n) => {
    let id = idOf(n);
    for (let i = 2; seen.has(id); i++) id = `${idOf(n)}${i}`;
    seen.add(id);
    return id;
  });
};
const clean = (list: string[]) => [...new Set(list.map((k) => k.trim()).filter((k) => k.length > 1))];
const camel = (s: string) => slug(s).replace(/-(\w)/g, (_, c: string) => c.toUpperCase()).replace(/^(\d)/, "m$1") || "mode";

async function describeInteractively(): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const q = async (text: string) => (await rl.question(`${text}\n> `)).trim();
  const what = await q("What do you want to follow? (any subjects, e.g. 'trends in retail, supply chain and geopolitics')");
  const who = await q("Who is it for, and what do you want from it? (optional)");
  const name = await q("A name for your site? (optional)");
  const reads = await q("Sources you already read or trust? (optional)");
  const tubes = await q("YouTube channels you like on this? (optional)");
  rl.close();
  return [`Follow: ${what}`, who && `For: ${who}`, name && `Name: ${name}`, reads && `Sources I read: ${reads}`, tubes && `YouTube channels: ${tubes}`].filter(Boolean).join("\n");
}

/** This week's items from each feed, fetched once (8 seconds each, all at once), with why any came back empty. */
async function weekOfNews(feeds: Feed[], feedUrlOf: (f: Feed) => string) {
  const since = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  const warn = console.warn;
  console.warn = () => {};
  const reports = await pool(feeds, 24, (f) => fetchFeedReport(f.name, feedUrlOf(f), 8000));
  console.warn = warn;
  const failed = reports.map((r, i) => (r.error ? `${feeds[i].name} (${r.error})` : "")).filter(Boolean);
  return { lists: reports.map((r) => r.items.filter((i) => i.date >= since)), failed };
}

/** Counts stories per theme and per source, and keeps headlines no theme caught. */
function coverage(sectors: { id: string; name: string; keywords: string[] }[], lists: { title: string; summary: string }[][], noise: RegExp, scope: RegExp) {
  // A noise rule that drops most of the news is a bad rule, not bad news: ignore it then.
  const kept = lists.map((l) => l.filter((i) => !noise.test(i.title)));
  const perSource = kept.flat().length * 2 >= lists.flat().length ? kept : lists;
  const rules = sectors.map((s) => ({ id: s.id, re: compileRule({ keywords: s.keywords }, s.name) }));
  const counts = Object.fromEntries(sectors.map((s) => [s.id, 0]));
  const unmatched: string[] = [];
  // Likewise a scope rule that rejects nearly everything, even the subject's own searches, is too narrow.
  const flat = perSource.flat();
  const inScope = flat.filter((it) => scope.test(`${it.title} ${it.summary}`)).length;
  const useScope = inScope * 5 >= flat.length;
  const perFeed = perSource.map((items) => {
    let caught = 0;
    for (const it of items) {
      const text = `${it.title} ${it.summary}`;
      const hits = !useScope || scope.test(text) ? rules.filter((r) => r.re.test(text)) : [];
      hits.forEach((r) => counts[r.id]++);
      if (hits.length) caught++;
      else unmatched.push(it.title);
    }
    return caught;
  });
  return { total: perSource.flat().length, inScope, useScope, counts, perFeed, unmatched: [...new Set(unmatched)] };
}

function run(command: string, env: Record<string, string> = {}) {
  if (!runStep(command, env)) console.warn(`(${command} did not finish cleanly; the site still builds from what is there)`);
}

// ---- main ----
//
// Three phases, each runnable on its own; what one phase decides is kept in topic/setup.json
// for the next, so a person can look at the proposal between phases and choose:
//   --phase draft    what the subject is made of (themes, keywords, kinds, words) and how Ask helps
//   --phase sources  finds and checks feeds, Google News searches, YouTube channels and data
//                    series, counts this week's stories per source, lists key names, and writes
//                    proposal.md: a checklist of every source, most ticked
//   --phase build    writes the pack from the ticked sources (--choose <file> holds the edited
//                    checklist; without it the default ticks stand), then the first refresh
// With no --phase (the default, `all`) the three run in a row with the default ticks.

const STATE = "topic/setup.json";
const phase = opt("phase") ?? "all";
if (!["draft", "sources", "build", "all"].includes(phase)) {
  console.error(`Unknown --phase ${phase}: use draft, sources, build or all.`);
  process.exit(1);
}
const pack = process.cwd();
const loadState = async () => {
  if (!existsSync(STATE)) {
    console.error(`${pack} has no setup in progress (${STATE}). Run \`deployer init --phase draft\` first.`);
    process.exit(1);
  }
  return JSON.parse(await readFile(STATE, "utf8"));
};
const saveState = async (st: Record<string, unknown>) => {
  await mkdir("topic", { recursive: true });
  await writeFile(STATE, JSON.stringify(st, null, 1) + "\n");
};

// ---- phase 1: draft ----
if (phase === "draft" || phase === "all") {
  const fromFile = opt("from-file");
  const raw =
    opt("describe") ?? (fromFile ? await readFile(fromFile, "utf8") : process.env.DEPLOYER_DESCRIBE) ?? (process.stdin.isTTY ? await describeInteractively() : "");
  // Documents to learn from go to the library (`deployer library --from-file`), not into the drafts.
  const description = withoutDocuments(raw);
  // The learning goal, from the form's question or --learn; where the path starts, from its words.
  const learnGoal = (opt("learn") ?? formAnswer(raw, /What do you want to (?:learn|be able to do)/)).replace(/\s+/g, " ").trim().slice(0, 300);
  const level = /\b(expert|advanced|deep dive|professional in)\b/i.test(learnGoal) ? "expert" : /\b(some background|intermediate|know the basics)\b/i.test(learnGoal) ? "intermediate" : "beginner";
  if (!description.trim()) {
    console.error("Describe what to follow: deployer init --describe \"…\" (or run it in a terminal to be asked).");
    process.exit(1);
  }
  if (existsSync("topic/topic.yaml") && !args.includes("--force")) {
    console.error(`${pack} already has a pack (topic/topic.yaml). Use \`deployer change\` to adjust it, or --force to start over.`);
    process.exit(1);
  }
  const owner = opt("owner") ?? process.env.DEPLOYER_OWNER ?? "";
  // A name the person gave in the form wins over the drafted one.
  const givenName = opt("name") ?? (formAnswer(raw, /A name for/).split("\n")[0].trim() || undefined);

  console.log("1/5 Drafting what your subject is made of…");
  // Three Grok calls at once (the frame, the themes, the sources), instead of one long call
  // followed by another: the slowest of the three sets the time, not their sum.
  const SYS = "You design the structure (ontology) of a personal daily news-briefing site for one person's interests. Be concrete and specific to the subject.";
  const req = `The person's request, in their own words:\n"""\n${description.trim()}\n"""`;
  const frameP = askJson(OntologyDraft.omit({ sectors: true }), {
    tier: "smart",
    system: `${SYS} Here you choose the site's name and words, the kinds of events and of tracked things, and the noise to drop.`,
    user: req,
  });
  const themesP = askJson(OntologyDraft.pick({ sectors: true }), {
    tier: "smart",
    system: `${SYS} Here you choose the themes the subject breaks into and the keywords that find stories about each theme in news headlines; prefer 8-12 themes that together cover everything the person asked for, without overlap.`,
    user: req,
  });
  const sourcesP = askJson(SourcesDraft, {
    tier: "smart",
    system: "You know the best free, public news and data sources for any subject, and their RSS feeds. Name real publications only.",
    user: `${req}\nIt may name sources and channels the person likes; include those.`,
  }).catch((err) => (console.warn(`    sources drafted later: ${(err as Error).message.split("\n")[0]}`), null));
  const [frame, themes, sourcesDraft] = await Promise.all([frameP, themesP, sourcesP]);
  const o: OntologyDraft = { ...frame, sectors: themes.sectors } as OntologyDraft;
  const sectorIds = uniqueIds(o.sectors.map((x) => x.name));
  const sectors = o.sectors.map((x, i) => ({ id: sectorIds[i], name: x.name, keywords: clean(x.keywords), soWhat: x.soWhat }));
  const kinds = o.entityKinds.map((k, i) => ({ id: uniqueIds(o.entityKinds.map((x) => x.id))[i], label: k.label, plural: k.plural }));
  const name = givenName ?? o.name;
  console.log(`    ${name}: ${sectors.length} ${o.vocab.themes.toLowerCase()} (${sectors.map((x) => x.name).join(", ")})`);

  await saveState({ phase: "draft", description, learnGoal, level, owner, name, o, sectors, kinds, sourcesDraft });
  console.log(`Drafted ${name}. Next: deployer init --phase sources`);
}

// ---- phase 2: sources ----
if (phase === "sources" || phase === "all") {
  const st = await loadState();
  const { description, name } = st as { description: string; name: string };
  const o = st.o as OntologyDraft;
  const sectors = st.sectors as { id: string; name: string; keywords: string[]; soWhat: string }[];
  const kinds = st.kinds as { id: string; label: string; plural: string }[];

  // Everything below needs only phase 1's draft, so the AI writes it all at once.
  console.log("2/5 Drafting sources, Ask, who to track and the numbers, all at once…");
  // Long answers are split into halves asked at once: Grok's time grows with the answer's length.
  const askSys = `You write the instructions for "${name}", an AI assistant that answers questions from a personal news desk on ${o.domain}, written for ${o.audience}.`;
  const askUser = `Themes: ${sectors.map((x) => x.name).join("; ")}. Tracked kinds: ${kinds.map((k) => k.plural).join(", ")}. The person's request:\n"""\n${description.trim()}\n"""`;
  const askP = Promise.all([
    askJson(AskDraft.omit({ modes: true }), { tier: "smart", system: askSys, user: askUser }),
    askJson(AskDraft.pick({ modes: true }), { tier: "smart", system: askSys, user: askUser }),
  ]).then(([core, m]) => ({ ...core, modes: m.modes }) as z.infer<typeof AskDraft>);
  const half = Math.ceil(sectors.length / 2);
  const entitiesFor = (list: typeof sectors) => askJson(EntitiesDraft, {
    tier: "smart",
    system: "You list the key players and things a person following a subject should track. Only real, well-known ones; one factual line each.",
    user: `Subject: ${o.domain}, for ${o.audience}. Kinds (use these ids): ${kinds.map((k) => `${k.id} (${k.plural})`).join(", ")}. List the ones for these themes only: ${list.map((x) => x.name).join("; ")}.`,
  }).catch((err) => (console.warn(`    some names skipped: ${(err as Error).message.split("\n")[0]}`), { entities: [] as z.infer<typeof EntitiesDraft>["entities"] }));
  const entitiesP = Promise.all([entitiesFor(sectors.slice(0, half)), entitiesFor(sectors.slice(half))]).then(([x, y]) => ({
    entities: [...x.entities, ...y.entities].filter((e, i, all) => all.findIndex((f) => f.name.toLowerCase() === e.name.toLowerCase()) === i),
  }));
  const seriesDraftP = askJson(SeriesDraft, {
    tier: "smart",
    system: "You know the public economic and industry data series on FRED (fred.stlouisfed.org) and their exact series codes. Suggest only series that really exist and are still updated.",
    user: `Subject: ${o.domain}, for ${o.audience}. Themes: ${sectors.map((x) => x.name).join("; ")}. Suggest up to 8 FRED series that show what is happening in this subject.`,
  }).catch(() => ({ series: [] as z.infer<typeof SeriesDraft>["series"] }));
  askP.catch(() => {}); // awaited below; this only keeps an early failure from crashing first
  const scopeP = draftScope(o.domain, sectors.map((x) => x.name)).catch(() => [] as string[]);
  const s: z.infer<typeof SourcesDraft> = (st.sourcesDraft as z.infer<typeof SourcesDraft> | null) ?? await askJson(SourcesDraft, {
    tier: "smart",
    system: "You know the best free, public news and data sources for any subject, and their RSS feeds. Name real publications only.",
    user: `Subject: ${o.domain}. Audience: ${o.audience}. Language/region: ${o.language}. Themes: ${sectors.map((x) => x.name).join("; ")}.\nThe person's request (it may name sources and channels they like; include those):\n"""\n${description.trim()}\n"""`,
  });
  // The AI sometimes names a publication twice; check each one once.
  const publications = s.publications.filter((p, i, all) => all.findIndex((x) => x.name.toLowerCase() === p.name.toLowerCase()) === i);
  // At most ~6 seconds per source: a site that slow wouldn't make a reliable daily feed anyway.
  const within = <T,>(ms: number, p: Promise<T>) => Promise.race([p, new Promise<null>((ok) => setTimeout(() => ok(null), ms).unref())]);
  const checked = await pool(publications, 20, async (p) => ({ p, feed: await within(6_000, discoverFeed(p)) }));
  const feeds: Feed[] = [];
  for (const { p, feed } of checked) {
    if (feed && !feeds.some((f) => "url" in f && f.url === feed.url)) feeds.push({ name: p.name, url: feed.url, tier: p.tier });
  }
  // Big outlets often publish no feed (or block readers); a Google News search limited to their
  // site still brings in their headlines on this subject.
  const noFeed = checked.filter((c) => !c.feed);
  const siteFeeds: Feed[] = [];
  const topicWords = (list: { keywords: string[] }[]) => list.slice(0, 6).map((x) => x.keywords[0]).map((k) => (k.includes(" ") ? `"${k}"` : k)).join(" OR ");
  for (const { p } of noFeed.slice(0, 8)) {
    const host = siteUrl(p.homepage)?.hostname.replace(/^www\./, "");
    if (host && !siteFeeds.some((f) => f.name === p.name)) siteFeeds.push({ name: p.name, googleNews: `site:${host} (${topicWords(sectors)})`, tier: p.tier, lang: "en-US" });
  }
  const dead = noFeed.slice(8).map((c) => c.p.name);
  console.log(`    ${feeds.length} of ${publications.length} suggested sources have a working feed; ${siteFeeds.length} more come in through Google News${dead.length ? ` (left out: ${dead.join(", ")})` : ""}`);

  // A Google News search per theme: coverage for every theme, even with no dedicated feed.
  const lang = /^[a-z]{2}-[A-Z]{2}$/.test(o.language) ? o.language : "en-US";
  const gnQuery = (keywords: string[]) => keywords.slice(0, 5).map((k) => (k.includes(" ") ? `"${k}"` : k)).join(" OR ");
  const themeFeeds = (list: typeof sectors): Feed[] => list.map((x) => ({ name: `Google News: ${x.name}`, googleNews: gnQuery(x.keywords), tier: "news" as const, lang }));
  const noiseRe = compileRule({ keywords: clean(o.noise) }, "noise");
  const all = [...feeds, ...siteFeeds, ...themeFeeds(sectors)];
  const themeId = (n: string) => sectors.find((x) => x.name.toLowerCase() === n.toLowerCase())?.id;

  // This week's news, the YouTube channels and the data series are checked all at once.
  console.log("3/5 Testing the keywords on this week's news, and checking channels and numbers…");
  const newsP = weekOfNews(all, feedUrl);
  const channelsP = pool(s.youtube, 8, async (y) => ({ y, ch: await within(8_000, resolveYouTube(y.handle)).catch(() => null) }))
    .then((list) => list.filter((c) => c.ch).map(({ y, ch }) => ({ name: y.name, id: ch!.id, topic: themeId(y.theme) ?? sectors[0].id })));
  const fresh = new Date(Date.now() - 2 * 365 * 864e5).toISOString().slice(0, 10);
  process.env.SERIES_TIMEOUT_MS ??= "8000";
  const seriesP = seriesDraftP.then(async (sd) => {
    const { fetchSeries } = await import("./series.ts");
    const found = (await pool(sd.series, 8, async (x) => {
      try {
        const pts = await fetchSeries({ kind: "fred", code: x.code.trim().toUpperCase() });
        const last = pts.at(-1)!;
        return last[0] >= fresh ? { ...x, code: x.code.trim().toUpperCase(), theme: themeId(x.theme), latest: last } : null;
      } catch {
        return null;
      }
    })).filter((x): x is NonNullable<typeof x> => !!x).filter((x, i, all) => all.findIndex((y) => y.code === x.code) === i);
    return { asked: sd.series.length, found };
  });

  const [scope, news] = await Promise.all([scopeP, newsP]);
  const scopeRe = scopeRule({ keywords: scope }) ?? /(?:)/;
  if (news.failed.length) console.log(`    ${news.failed.length} of ${all.length} feeds didn't answer: ${news.failed.slice(0, 6).join("; ")}`);
  let cov = coverage(sectors, news.lists, noiseRe, scopeRe);
  const weak = sectors.filter((x) => cov.counts[x.id] < 3);
  if (weak.length && cov.unmatched.length) {
    const fix = await within(8_000, askJson(KeywordFix, {
      tier: "fast",
      system: "You improve keyword rules that sort news headlines into themes. Keywords are whole-word, case-insensitive phrases.",
      user: `These themes caught almost no stories this week: ${weak.map((x) => `${x.name} (keywords: ${x.keywords.join(", ")})`).join("; ")}.\nHere are recent headlines no theme caught; some may belong to those themes:\n${cov.unmatched.slice(0, 60).map((t) => `- ${t}`).join("\n")}\nGive better keywords for each of those themes (keep the names exactly), that would catch stories like these and future ones without catching unrelated news.`,
    }).catch(() => null));
    for (const f of fix?.sectors ?? []) {
      const t = sectors.find((x) => x.name.toLowerCase() === f.name.toLowerCase());
      if (t) t.keywords = clean([...f.keywords, ...t.keywords]).slice(0, 24);
    }
    if (fix) cov = coverage(sectors, news.lists, noiseRe, scopeRe);
  }
  console.log(`    ${cov.total} stories this week (${cov.inScope} on the subject${cov.useScope ? "" : "; that rule was too narrow, so it's ignored"}); per ${o.vocab.theme.toLowerCase()}: ${sectors.map((x) => `${x.name} ${cov.counts[x.id]}`).join(", ")}`);

  console.log("4/5 Putting the checklist together…");
  const e = await entitiesP;
  const entities = e.entities.map((x) => {
    const kind = kinds.find((k) => k.id === x.kind || k.label.toLowerCase() === x.kind.toLowerCase()) ?? kinds[0];
    return { id: slug(x.name), name: x.name, kind: kind.id, type: kind.label, sectors: x.themes.map(themeId).filter(Boolean), about: x.about, aliases: clean(x.aliases), latest: "" };
  });
  const [channels, sr] = await Promise.all([channelsP, seriesP]);
  const series = sr.found;
  if (s.youtube.length) console.log(`    ${channels.length} of ${s.youtube.length} YouTube channels found`);
  if (sr.asked) console.log(`    ${series.length} of ${sr.asked} suggested data series exist and are current`);

  const a = await askP;
  const modeIds = new Set<string>();
  const modes = a.modes.map((m) => {
    let id = camel(m.id);
    while (modeIds.has(id)) id += "2";
    modeIds.add(id);
    return { id, label: m.label.replace(/[:\s]*\{\w+\}/g, "").trim(), instruction: m.instruction, suggest: m.suggest };
  });

  // Every source with this week's catch; the checklist ticks the ones that caught something.
  const candidates = {
    feeds: all.map((f, i) => ({ feed: f, stories: cov.perFeed[i] ?? 0, kind: "url" in f ? "feed" : f.name.startsWith("Google News: ") ? "theme search" : "site search" })),
    channels,
    series,
  };
  // A subject rule the checklist ignored (too narrow) must not filter the daily news either.
  await saveState({ ...st, phase: "sources", modes, ask: a, sectors, scope: cov.useScope ? scope : [], cov: { total: cov.total, counts: cov.counts }, dead, entities, candidates });
  const tick = (on: boolean) => (on ? "x" : " ");
  const proposal = `## ${name}: choose your sources

I checked every source below against this week's news. Untick anything you don't want, then tick **Build** at the bottom.

**News** (stories about ${o.domain} each one carried this week)

${candidates.feeds.map((c, i) => `- [${tick(c.stories > 0 || c.kind === "theme search")}] **${c.feed.name}** · ${c.kind} · ${c.stories} ${c.stories === 1 ? "story" : "stories"} <!-- src:f${i} -->`).join("\n")}
${channels.length ? `\n**Videos** (YouTube)\n\n${channels.map((c, i) => `- [x] **${c.name}** <!-- src:y${i} -->`).join("\n")}\n` : ""}${series.length ? `\n**Numbers** (public data series, refreshed daily)\n\n${series.map((x, i) => `- [x] **${x.name}** · FRED ${x.code} · latest ${x.latest[1].toLocaleString("en-US")} (${x.latest[0]}) <!-- src:d${i} -->`).join("\n")}\n` : ""}
${dead.length ? `Couldn't find a working feed for: ${dead.join(", ")}.\n` : ""}
- [ ] **Build ${name} with the ticked sources** <!-- build -->
`;
  await writeFile("proposal.md", proposal);
  console.log(phase === "sources" ? `\n${proposal}\nNext: deployer init --phase build [--choose proposal.md]` : "");
}

// ---- phase 3: build ----
if (phase === "build" || phase === "all") {
  const st = await loadState();
  if (st.phase !== "sources") {
    console.error("Sources haven't been proposed yet. Run `deployer init --phase sources` first.");
    process.exit(1);
  }
  const { name, owner, learnGoal, level, description } = st as Record<string, string>;
  const o = st.o as OntologyDraft;
  const a = st.ask as z.infer<typeof AskDraft>;
  const sectors = st.sectors as { id: string; name: string; keywords: string[]; soWhat: string }[];
  const kinds = st.kinds as { id: string; label: string; plural: string }[];
  const modes = st.modes as { id: string; label: string; instruction: string; suggest: string[] }[];
  const cand = st.candidates as { feeds: { feed: Feed; stories: number; kind: string }[]; channels: { name: string; id: string; topic: string }[]; series: { name: string; code: string; unit: string; theme?: string; why: string; better: "up" | "down" | "neither" }[] };

  // The person's choices: each checklist line's tick, by its id; lines missing from the file keep the default.
  const chosenFile = opt("choose");
  const ticks = new Map<string, boolean>();
  if (chosenFile) for (const m of (await readFile(chosenFile, "utf8")).matchAll(/^\s*[-*] \[([ xX])\].*?<!-- src:(\w+) -->/gm)) ticks.set(m[2], m[1] !== " ");
  const on = (id: string, dflt: boolean) => ticks.get(id) ?? dflt;
  // Defaults match the checklist: sources that caught stories this week, and every theme's own search.
  let feeds = cand.feeds.filter((c, i) => on(`f${i}`, c.stories > 0 || c.kind === "theme search")).map((c) => c.feed);
  // A subject needs at least one source: with nothing ticked, the theme searches stay.
  if (!feeds.length) feeds = cand.feeds.filter((c) => c.kind === "theme search").map((c) => c.feed);
  const channels = cand.channels.filter((_, i) => on(`y${i}`, true));
  const series = cand.series.filter((_, i) => on(`d${i}`, true));

  console.log("5/5 Writing your pack…");
  const topic = {
    domain: o.domain,
    audience: o.audience,
    vocab: { ...o.vocab, ideas: o.ideas.label, ideasIntro: o.ideas.intro, updatesIntro: "Every sourced story, newest first.", searchExample: o.searchExample },
    entityKinds: kinds,
    scope: { keywords: st.scope as string[] },
    sectors,
    storyTypes: o.storyTypes.map((t) => ({ name: t.name, weight: t.weight, keywords: clean(t.keywords) })),
    defaultType: { name: o.defaultType, weight: 1 },
    noise: { keywords: clean(o.noise) },
    collect: { lookbackDays: 3 },
    curate: { ideas: o.ideas.wanted },
    brief: { title: o.briefTitle, stories: 5 },
    learn: { goal: learnGoal, level, modules: 8 },
    ask: { intro: a.intro, rules: a.rules, examples: a.examples, modes },
  };
  const header = (what: string) => `# ${what}\n# Written by \`deployer init\` from your description; edit freely or ask for a change in plain words.\n# A mistake here stops the build with a message naming the line, so the site never breaks.\n\n`;
  await mkdir("data", { recursive: true });
  await writeFile("topic/topic.yaml", header(`What ${name} follows: ${o.domain}`) + stringify(topic, { lineWidth: 0 }));
  await writeFile("topic/sources.yaml", header("Where the news comes from (RSS/Atom feeds and Google News searches)") + stringify({ feeds }, { lineWidth: 0 }));
  const desks = [
    { id: "news", label: "Today", page: "./", enabled: true },
    ...(channels.length ? [{ id: "videos", label: "Watch", page: "videos.html", enabled: true }] : []),
    { id: "docs", label: "Docs", page: "docs.html", enabled: true },
  ];
  await writeFile("topic/site.yaml", header("How the site looks: its name and tabs") + stringify({ site: { name, owner, tagline: o.tagline }, desks, flags: {} }, { lineWidth: 0 }));
  if (channels.length) await writeFile("topic/videos.yaml", header("YouTube channels for the Watch tab (topic = a theme id)") + stringify({ keepDays: 60, maxVideos: 400, channels, match: {} }, { lineWidth: 0 }));
  if (series.length)
    await writeFile("topic/series.yaml", header("The numbers on the Data tab: public data series, refreshed daily") + stringify({
      series: series.map((x) => ({ id: slug(x.name).slice(0, 40) || x.code.toLowerCase(), name: x.name, unit: x.unit, ...(x.theme ? { theme: x.theme } : {}), why: x.why, better: x.better, source: { kind: "fred", code: x.code } })),
    }, { lineWidth: 0 }));
  await writeFile("data/companies.json", JSON.stringify(st.entities ?? [], null, 2) + "\n");
  // Every source the draft checked, so the subject's sources can be changed after it's built
  // (deployer hub sources <id> --keep f0,y1,d2).
  await writeFile("topic/candidates.json", JSON.stringify(cand) + "\n");
  // Check what was written against the pack schema before anything runs on it.
  await loadTopic();
  await loadSources();
  for (const f of ["updates", "catalysts", "research", "ideas", "sectors"]) if (!existsSync(`data/${f}.json`)) await writeFile(`data/${f}.json`, "[]\n");
  await writeFile("data/meta.json", JSON.stringify({ createdAt: new Date().toISOString(), request: description.trim() }, null, 2) + "\n");
  const { rm } = await import("node:fs/promises");
  await rm(STATE, { force: true });
  await rm("proposal.md", { force: true });

  // First run: a week of news (not just three days), then the curator writes the theme briefs.
  // On GitHub (--no-run) the daily workflow does this right after setup instead.
  if (!args.includes("--no-run")) {
    run("collect", { LOOKBACK_DAYS: "7" });
    if (channels.length) run("videos");
    if (series.length) run("series");
    run("curate");
    run("build-api");
  }

  const cov = st.cov as { counts: Record<string, number> };
  const direct = feeds.filter((f) => "url" in f);
  const searches = feeds.filter((f) => !("url" in f));
  const report = `## ${name} is set up

**Follows:** ${o.domain}, for ${o.audience}.${learnGoal ? `\n\n**Learning goal:** ${learnGoal} (starts at ${level}).` : ""}

| ${o.vocab.theme} | Stories this week | Example keywords |
|---|---|---|
${sectors.map((x) => `| ${x.name} | ${cov.counts[x.id] ?? 0} | ${x.keywords.slice(0, 5).join(", ")} |`).join("\n")}

- **Sources:** ${direct.length} feeds${direct.length ? ` (${direct.map((f) => f.name).join(", ")})` : ""} and ${searches.length} Google News searches.
- **Tracking:** ${(st.entities as unknown[] ?? []).length} ${kinds.map((k) => k.plural.toLowerCase()).join(", ")}.${channels.length ? ` ${channels.length} YouTube channels.` : ""}${series.length ? ` ${series.length} data series (${series.map((x) => x.name).join(", ")}).` : ""}
- **Ask modes:** ${modes.map((m) => m.label).join(", ")}.

It refreshes every morning on its own. To change anything, ask for it in plain words.
`;
  await writeFile("setup-report.md", report);
  console.log(`\n${report}`);
}

// Done: exit now. A source check that never answered (a slow site) must not hold the run open.
process.exit(process.exitCode ?? 0);
