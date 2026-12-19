/**
 * The topic pack: everything that makes a deployment about one subject and not another.
 * topic/topic.yaml holds what it follows (sectors, story types, the brief, how Ask talks)
 * and topic/sources.yaml where the news comes from. The engine reads only these, so a new
 * subject needs a new pack, not new code. Both files are checked against the schemas below;
 * a mistake stops the run with the path of the bad value.
 */
import { readFile } from "node:fs/promises";
import { parse } from "yaml";
import { z } from "zod/v4";

const TIERS = ["primary", "news", "research", "aggregator"] as const;
export type Tier = (typeof TIERS)[number];

// A rule matches text by plain keywords (whole words, any case) and/or a raw regex `pattern`.
// `words` is a regex alternation matched as whole words, where a hyphen counts as part of the
// word ("tank" does not match "anti-tank").
const rule = {
  keywords: z.array(z.string().min(1)).default([]),
  pattern: z.string().optional().describe("A regular expression, matched case-insensitively"),
  words: z.string().optional().describe("Alternatives as whole words, e.g. 'drones?|UAS'; a hyphen is part of a word"),
};
const hasRule = (r: { keywords: string[]; pattern?: string; words?: string }) => r.keywords.length > 0 || !!r.pattern || !!r.words;

// A scored rule: points when it matches the headline, fewer when only the summary.
const ScoredRule = z.object({ ...rule, title: z.number().default(4), body: z.number().default(2) }).refine(hasRule, "give the rule some keywords, words or a pattern");

const Sector = z.object({
  id: z.string().regex(/^[a-z][a-z0-9]*$/, "use lowercase letters and digits only, starting with a letter"),
  name: z.string(),
  ...rule,
  rules: z.array(ScoredRule).optional().describe("Scored rules; without them, keywords/words/pattern score 4 in the headline and 2 in the summary"),
  priority: z.number().default(0).describe("Breaks ties between sectors with the same score"),
  short: z.string().optional().describe("A short lowercase label for the brief's summary line"),
  shortAlt: z.object({ pattern: z.string(), label: z.string() }).optional().describe("Another short label, used when the day's top stories match the pattern"),
  soWhat: z.string().default("").describe("Why a story in this sector usually matters to the audience"),
}).refine((s) => hasRule(s) || !!s.rules?.length, "give the sector some keywords or a pattern");

const StoryType = z.object({ name: z.string(), weight: z.number().min(0).default(1), ...rule }).refine(hasRule, "give the story type some keywords or a pattern");

// A test on a story: a regex string (any case), or one that names where to look and whether case counts.
const Matcher = z.union([
  z.string(),
  z.object({ pattern: z.string(), where: z.enum(["title", "text"]).default("text"), caseSensitive: z.boolean().default(false) }),
]);
const When = { all: z.array(Matcher).default([]), none: z.array(Matcher).default([]) };
const Capture = z.union([z.string(), z.object({ pattern: z.string(), nth: z.number().int().min(1).default(1) })]);

// How the free brief is put together. Every list is optional; an empty one changes nothing.
const BriefRules = {
  titleFrom: z.enum(["fixed", "lead"]).default("fixed").describe("fixed: brief.title every day; lead: the lead story's headline"),
  properNouns: z.array(z.string()).default([]).describe("Words a sentence-cased headline keeps capitalized"),
  titleFixes: z.array(z.object({ pattern: z.string(), replace: z.string() })).default([]),
  furniture: z.string().default("full episode|headlines").describe("Show-episode words cut from a headline before comparing two stories"),
  filler: z.array(Matcher).default([]).describe("Ceremonies, promos and show episodes: never a brief story"),
  adjust: z.array(z.object({ points: z.number(), ...When })).default([]).describe("Points added to a story's rank when it matches"),
  events: z.array(z.object({ key: z.string(), ...When, episode: z.string().optional() })).default([])
    .describe("Stories that match the same event key are the same event, however differently they are headlined"),
  sameDay: z.array(z.string()).default([]).describe("Two of today's stories that both match one of these are the same event"),
  gists: z.array(z.object({ ...When, text: z.string() })).default([]),
  videos: z.object({ topic: z.string().optional(), names: z.array(z.string()).default([]), ignore: z.array(z.string()).default([]) }).optional()
    .describe("Clips shown with the brief must share one of these names with its stories"),
};

// How each story's "why it matters" line is written, from the story's own facts.
const WhyRules = z.object({
  fallback: z.enum(["sector", "none"]).default("sector").describe("When no line can be written: the sector's soWhat, or nothing"),
  audience: z.string().optional().describe("Who the AI writes the line for; topic.audience when empty"),
  copyFixes: z.array(z.object({ pattern: z.string(), replace: z.string() })).default([]),
  actors: z.array(z.object({ pattern: z.string(), name: z.string() })).default([]).describe("Who acts, found in the headline"),
  buyers: z.array(z.object({ pattern: z.string(), name: z.string() })).default([]),
  programs: z.array(z.string()).optional().describe("Case-sensitive patterns whose first group is a program name"),
  forbidden: z.array(z.object({ word: z.string(), inStory: z.string() })).default([]),
  lines: z.array(z.object({ ...When, needs: z.array(z.string()).default([]), captures: z.record(z.string(), Capture).default({}), text: z.string() })).default([])
    .describe("Ready lines for a recognized situation; {name} is a capture, [[…]] is dropped when a capture inside is missing"),
  drafts: z.array(z.object({ ...When, needs: z.array(z.string()).default([]), group: z.string().optional(), captures: z.record(z.string(), Capture).default({}), text: z.string() })).default([])
    .describe("Templates filled from the story: {who} {firm} {program} {money} {year} {buyers} and captures"),
}).prefault({});
export type WhyRules = z.infer<typeof WhyRules>;
export type Matcher = z.infer<typeof Matcher>;

const Mode = z.object({
  id: z.string().regex(/^[a-z][a-zA-Z0-9]*$/),
  label: z.string(),
  instruction: z.string(),
  suggest: z.array(z.string()).default([]).describe("Suggested questions; {scope}, {when} and {entity} are filled in"),
});

// The words the site uses for this subject's building blocks: what a theme is called
// ("Sector", "Market", "Region"…), what the tracked things are ("Company", "Brand", "Club"…).
const VOCAB_DEFAULTS = {
  theme: "Sector",
  themes: "Sectors",
  entity: "Company",
  entities: "Companies",
  state: "Where it stands",
  money: "Where the money is",
  watch: "What to watch",
  ideas: "Ideas",
  ideasIntro: "Openings that come out of the evidence collected here.",
  updatesIntro: "Every sourced story, newest first.",
  searchExample: "",
};
const Vocab = z.object(Object.fromEntries(Object.entries(VOCAB_DEFAULTS).map(([k, v]) => [k, z.string().default(v)])) as {
  [K in keyof typeof VOCAB_DEFAULTS]: z.ZodDefault<z.ZodString>;
}).prefault({});

// The kinds of things the desk tracks (companies, countries, ports, people…). Entities in
// data/companies.json carry one of these in `kind`; stories are tagged with the ones they mention.
const EntityKind = z.object({
  id: z.string().regex(/^[a-z][a-z0-9]*$/, "use lowercase letters and digits only"),
  label: z.string(),
  plural: z.string(),
});

const Topic = z.object({
  domain: z.string().describe("A short phrase for what this desk covers, e.g. 'retail, supply chains and geopolitics'"),
  audience: z.string().describe("Who reads it and why; every 'why it matters' is written for them"),
  vocab: Vocab,
  entityKinds: z.array(EntityKind).default([{ id: "company", label: "Company", plural: "Companies" }]),
  scope: z.object(rule).default({ keywords: [] })
    .describe("The subject's core terms: when set, a story must contain at least one to be kept, so a theme keyword can't pull in news from another field"),
  sectors: z.array(Sector).min(1),
  storyTypes: z.array(StoryType).default([]),
  typeFrom: z.enum(["text", "title"]).default("text").describe("Where story types are matched: headline and summary, or the headline only"),
  defaultType: z.object({ name: z.string(), weight: z.number().min(0).default(1) }).default({ name: "News", weight: 1 }),
  noise: z.object(rule).default({ keywords: [] }).describe("Headlines matching this are dropped (personnel moves, webinars…)"),
  notNames: z.object(rule).default({ keywords: [] })
    .describe("Organizations and words that are never a tracked name for this subject (its government bodies, publishers, generic words), on top of the engine's own list. Matched case-sensitively."),
  learn: z.object({
    goal: z.string().default("").describe("What the person wants to be able to do or understand"),
    level: z.enum(["beginner", "intermediate", "expert"]).default("beginner").describe("Where the learning path starts"),
    modules: z.number().int().min(4).max(12).default(8).describe("How many modules the learning path has"),
  }).prefault({}),
  // research feeds (journals, preprints) publish weekly or monthly issues: they get a longer window; a story is still added only once.
  collect: z.object({ lookbackDays: z.number().int().positive().default(3), researchLookbackDays: z.number().int().positive().default(30) }).default({ lookbackDays: 3, researchLookbackDays: 30 }),
  curate: z.object({ ideas: z.boolean().default(false).describe("Let the curator suggest ideas from the news each week") }).prefault({}),
  brief: z.object({
    title: z.string(),
    stories: z.number().int().min(1).max(10).default(5),
    ...BriefRules,
  }),
  why: WhyRules,
  ask: z.object({
    intro: z.string().describe("Who the assistant is and who it helps; the first lines of every answer's instructions"),
    rules: z.array(z.string()).default([]).describe("Extra answering rules for this subject"),
    examples: z.object({
      cite: z.string().default("[Reuters]"),
      query: z.string().default("'price increase'"),
      company: z.string().default("'Acme'"),
      paper: z.string().default("'battery degradation modeling'"),
    }).default({ cite: "[Reuters]", query: "'price increase'", company: "'Acme'", paper: "'battery degradation modeling'" })
      .describe("Examples shown to the model in tool descriptions and answering rules"),
    modes: z.array(Mode).min(1),
  }),
  // Only the optional Claude-written brief (npm run daily:claude) uses this.
  research: z.object({
    scope: z.string().describe("What to research each day; {{since}} becomes the date of the last brief"),
    preferredSources: z.string().describe("Which sources to trust first"),
  }).optional(),
});

// A feed is an RSS/Atom URL, or a Google News search (`googleNews: "query"`), which works
// for any subject and covers sites that publish no feed of their own.
const Feed = z.union([
  z.object({ name: z.string(), url: z.url(), tier: z.enum(TIERS).default("news"), wp: z.boolean().optional().describe("The URL is a WordPress posts API (wp-json), for sites whose RSS lags") }),
  z.object({ name: z.string(), googleNews: z.string().min(2), tier: z.enum(TIERS).default("news"), lang: z.string().default("en-US") }),
]);

const Sources = z.object({ feeds: z.array(Feed).min(1) });
export type Feed = z.infer<typeof Feed>;

/** The URL a feed is read from. */
export function feedUrl(f: Feed): string {
  if ("url" in f) return f.url;
  const [hl, gl = "US"] = f.lang.split("-");
  return `https://news.google.com/rss/search?q=${encodeURIComponent(`${f.googleNews} when:7d`)}&hl=${f.lang}&gl=${gl}&ceid=${gl}:${hl}`;
}

export type Topic = z.infer<typeof Topic>;
export type Sources = z.infer<typeof Sources>;

export async function loadYaml<S extends z.ZodType>(file: string, schema: S): Promise<z.infer<S>> {
  const text = await readFile(file, "utf8");
  let raw: unknown;
  try {
    raw = parse(text);
  } catch (err) {
    throw new Error(`${file}: not valid YAML. ${err instanceof Error ? err.message : err}`);
  }
  const result = schema.safeParse(raw ?? {});
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".") || "(top level)"}: ${i.message}`).join("\n");
    throw new Error(`${file} has problems:\n${problems}`);
  }
  return result.data;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Turns a rule into one case-insensitive regex: keywords as whole words, plus the raw pattern. */
export function compileRule(r: { keywords: string[]; pattern?: string; words?: string }, where: string): RegExp {
  const parts = [];
  if (r.pattern) parts.push(r.pattern);
  if (r.keywords.length) parts.push(`\\b(?:${r.keywords.map(escape).join("|")})\\b`);
  if (r.words) parts.push(`(?<![\\p{L}\\p{N}_-])(?:${r.words})(?![\\p{L}\\p{N}_-])`);
  const src = parts.length === 1 ? parts[0] : parts.map((p) => `(?:${p})`).join("|");
  return toRegExp(src || "(?!)", where);
}

/** A case-insensitive regex; Unicode mode when the pattern uses \p{…} classes. */
export function toRegExp(src: string, where: string, caseSensitive = false): RegExp {
  try {
    return new RegExp(src, (caseSensitive ? "" : "i") + (src.includes("\\p{") ? "u" : ""));
  } catch (err) {
    throw new Error(`${where}: pattern is not a valid regular expression. ${(err as Error).message}`);
  }
}

/** Either number of a term: "tariffs" also finds "tariff", "port" also finds "ports". */
const eitherNumber = (term: string) => {
  const t = escape(term);
  if (/ies$/i.test(term)) return `${t.slice(0, -3)}(?:y|ies)`;
  if (/[^s]s$/i.test(term)) return `${t.slice(0, -1)}s?`;
  if (/y$/i.test(term)) return `${t.slice(0, -1)}(?:y|ies)`;
  return `${t}(?:s|es)?`;
};

/** The scope rule. Unlike theme keywords, scope terms match in either number, since a story
 * dropped for "tariff" vs "tariffs" is lost for good. */
export function scopeRule(scope: { keywords: string[]; pattern?: string }): RegExp | null {
  if (!scope.keywords.length && !scope.pattern) return null;
  return compileRule({ keywords: [], pattern: [scope.pattern, scope.keywords.length ? `\\b(?:${scope.keywords.map(eitherNumber).join("|")})\\b` : ""].filter(Boolean).map((p) => `(?:${p})`).join("|") }, "topic/topic.yaml scope");
}

export async function loadTopic(file = "topic/topic.yaml"): Promise<Topic> {
  const topic = await loadYaml(file, Topic);
  const ids = topic.sectors.map((s) => s.id);
  const dup = ids.find((id, i) => ids.indexOf(id) !== i);
  if (dup) throw new Error(`topic/topic.yaml: sector id "${dup}" is used twice.`);
  topic.sectors.forEach((s) => compileRule(s, `topic/topic.yaml sector "${s.id}"`));
  topic.storyTypes.forEach((t) => compileRule(t, `topic/topic.yaml story type "${t.name}"`));
  compileRule(topic.noise, "topic/topic.yaml noise");
  compileRule(topic.notNames, "topic/topic.yaml notNames");
  scopeRule(topic.scope);
  return topic;
}

export const loadSources = () => loadYaml("topic/sources.yaml", Sources);

// topic/series.yaml (optional): the data desk. Each series is a number tracked over time from
// a source that needs no key: FRED's public CSV, World Bank, or any CSV/JSON URL.
const SeriesSource = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("fred"), code: z.string().regex(/^[A-Za-z0-9_.]+$/, "a FRED series code, e.g. RSXFS") }),
  z.object({
    kind: z.literal("worldbank"),
    indicator: z.string().describe("A World Bank indicator code, e.g. NE.IMP.GNFS.ZS"),
    country: z.string().default("WLD").describe("ISO code, e.g. US, CN, or WLD for the world"),
  }),
  z.object({
    kind: z.literal("csv"),
    url: z.url(),
    date: z.string().default("date").describe("The date column's header"),
    value: z.string().describe("The value column's header"),
  }),
  z.object({
    kind: z.literal("json"),
    url: z.url(),
    items: z.string().default("").describe("Dot path to the array of points, e.g. 'data.rows'; empty when the response is the array"),
    date: z.string().default("date"),
    value: z.string().default("value"),
  }),
]);
const Series = z.object({
  id: z.string().regex(/^[a-z][a-z0-9-]*$/, "use lowercase letters, digits and dashes"),
  name: z.string(),
  unit: z.string().default(""),
  theme: z.string().optional().describe("The sector id this series belongs to, so the theme page can show it"),
  why: z.string().default("").describe("One line on why this number matters to the audience"),
  better: z.enum(["up", "down", "neither"]).default("neither").describe("Which direction is good news, for coloring"),
  source: SeriesSource,
});
const SeriesFile = z.object({
  series: z.array(Series).default([]),
  notableSigma: z.number().positive().default(2).describe("A change bigger than this many standard deviations of past changes is notable"),
});
export type Series = z.infer<typeof Series>;
export type SeriesSource = z.infer<typeof SeriesSource>;
export const loadSeriesConfig = () => loadYaml("topic/series.yaml", SeriesFile);

/** The page a person can open to see where a series comes from. */
export function seriesSourceUrl(s: SeriesSource): string {
  switch (s.kind) {
    case "fred": return `https://fred.stlouisfed.org/series/${s.code}`;
    case "worldbank": return `https://data.worldbank.org/indicator/${s.indicator}?locations=${s.country}`;
    default: return s.url;
  }
}

/** Every story type name: the ruled ones in order, then the default. */
export const typeNames = (t: Topic) => [...new Set([...t.storyTypes.map((s) => s.name), t.defaultType.name])].filter(Boolean);
export const typeWeights = (t: Topic): Record<string, number> =>
  Object.fromEntries([...t.storyTypes, t.defaultType].map((s) => [s.name, s.weight]));

/** The parts of the pack that answering needs, published in all.json so every way of asking sees the same. */
export interface PackInfo {
  name: string;
  owner: string;
  tagline: string;
  domain: string;
  vocab: Topic["vocab"];
  entityKinds: Topic["entityKinds"];
  audience: string;
  types: string[];
  ask: Topic["ask"];
  notNames: Topic["notNames"];
}

export const packInfo = (topic: Topic, site: { name: string; owner: string; tagline: string }): PackInfo => ({
  name: site.name,
  owner: site.owner,
  tagline: site.tagline,
  domain: topic.domain,
  vocab: topic.vocab,
  entityKinds: topic.entityKinds,
  audience: topic.audience,
  types: typeNames(topic),
  ask: topic.ask,
  notNames: topic.notNames,
});
