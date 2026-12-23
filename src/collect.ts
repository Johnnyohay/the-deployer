/**
 * Free daily collector: no API key. Pulls the pack's news feeds (topic/sources.yaml), sorts
 * articles into its sectors with the scored rules in topic/topic.yaml, drops filler and stories
 * already told, writes each story's "why it matters" from its own facts, and (if no brief exists
 * yet for today) an automatic brief of the top stories. Then it rebuilds the JSON API.
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fetchFeedReport, fetchWpPosts, type FeedReport } from "./rss.ts";
import { loadDesk, saveDaily, slug } from "./store.ts";
import { buildApi } from "./build-api.ts";
import { tagCompanies } from "./companies.ts";
import { isSchoolSports, offTopic } from "./relevance.ts";
import { briefTitle, classify, storyWhy } from "./classify.ts";
import { briefSummary, dedupeEvents, isFiller, pickTop, storyGist, storyScore, weekLine } from "./brief.ts";
import { cleanCopy, polishWhys, uniqueWhys } from "./why.ts";
import { selectBriefVideos } from "./brief-videos.ts";
import { flaggedFeeds, updateFeedHealth, type FeedHealth, type FeedObservation } from "./feed-health.ts";
import { matchCompanies } from "./names.ts";
import { rules, useTopic } from "./rules.ts";
import type { Brief, Update } from "./schema.ts";
import { feedUrl, loadSources, loadTopic, scopeRule } from "./topic.ts";

const topic = await loadTopic();
useTopic(topic);
const R = rules();
const FEEDS = (await loadSources()).feeds;
const SCOPE = scopeRule(topic.scope);
const HEALTH_PATH = "data/feed-health.json";

type Feed = (typeof FEEDS)[number];
interface Article { title: string; link: string; date: string; summary: string; source: { name: string; tier: string } }

// Google News items are "Headline - Publisher" with a list of links for a summary; keep
// the headline and credit the publisher, so a story reads the same as one from a direct feed.
async function readFeed(feed: Feed): Promise<{ report: FeedReport; articles: Article[] }> {
  const url = feedUrl(feed);
  const report = "wp" in feed && feed.wp ? await fetchWpPosts(feed.name, url) : await fetchFeedReport(feed.name, url);
  const articles = report.items.map(({ title, link, date, summary, raw }) => {
    if (!("googleNews" in feed)) return { title, link, date, summary, source: feed };
    const publisher = String((raw.source as Record<string, unknown> | undefined)?.["#text"] ?? "").trim();
    const headline = publisher && title.endsWith(` - ${publisher}`) ? title.slice(0, -publisher.length - 3) : title;
    return { title: headline, link, date, summary: "", source: { ...feed, name: publisher || feed.name } };
  });
  return { report, articles };
}

const today = process.env.DESK_DATE ?? new Date().toISOString().slice(0, 10);
const lookbackDays = Number(process.env.LOOKBACK_DAYS ?? topic.collect.lookbackDays);
const since = new Date(Date.parse(today) - lookbackDays * 864e5).toISOString().slice(0, 10);
// Research feeds (journals, preprints) publish weekly or monthly issues: a longer window.
const researchSince = new Date(Date.parse(today) - Math.max(lookbackDays, topic.collect.researchLookbackDays) * 864e5).toISOString().slice(0, 10);
const sinceFor = (tier: string) => (tier === "research" ? researchSince : since);

const desk = await loadDesk();
const directory = desk.companies.map((c) => String(c.name));
const aliases = Object.fromEntries(desk.companies.map((c) => [String(c.name), (c.aliases as string[] | undefined) ?? []]));
const counts = new Map<string, FeedObservation>();

const batches = await Promise.all(FEEDS.map(async (feed) => {
  const { report, articles } = await readFeed(feed);
  const newest = report.items.reduce((m, i) => (i.date > m ? i.date : m), "");
  counts.set(feed.name, {
    name: feed.name,
    url: feedUrl(feed),
    fetched: report.items.length,
    inWindow: 0,
    added: 0,
    duplicates: 0,
    ...(newest ? { newest } : {}),
    ...(report.error ? { error: report.error } : {}),
  });
  return { feed, articles };
}));

const articles: (Article & { feed: string })[] = [];
for (const { feed, articles: items } of batches) {
  for (const item of items) {
    if (item.date < sinceFor(feed.tier) || item.date > today) continue;
    counts.get(feed.name)!.inWindow++;
    articles.push({ ...item, feed: feed.name });
  }
}
console.log(`Fetched ${articles.length} recent articles from ${FEEDS.length} feeds.`);

const knownUrls = new Set(desk.updates.map((u) => u.src?.u));
const knownIds = new Set(desk.updates.map((u) => u.id));
const knownTitles = new Set(desk.updates.map((u) => `${u.d}|${u.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`));
const shortHash = (s: string) => {
  let h = 0;
  for (const c of s) h = (h * 33 + c.charCodeAt(0)) >>> 0;
  return h.toString(36).slice(0, 4);
};
const addedAt = new Date().toISOString();
type Ranked = Update & { score: number; titleScore: number };
const added: Ranked[] = [];

for (const a of articles) {
  const { sectors, type } = classify(a.title, a.summary);
  if (!sectors.length) continue; // not about anything this desk tracks
  if (SCOPE && !SCOPE.test(`${a.title} ${a.summary}`)) continue; // a theme keyword matched, but the story is about another field
  if (R.noise?.test(a.title) || isFiller(a.title, a.summary)) continue; // personnel moves, events listings, promos
  if (isSchoolSports(a.title, a.source.name, topic.domain)) continue; // a school team that shares a name with the subject
  const titleKey = `${a.date}|${a.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()}`;
  let id = `u-${a.date.replace(/-/g, "")}-${slug(a.title)}`;
  const row = counts.get(a.feed)!;
  if (knownUrls.has(a.link) || knownTitles.has(titleKey)) {
    row.duplicates++;
    continue;
  }
  if (knownIds.has(id)) id = `${id}-${shortHash(titleKey)}`;
  knownUrls.add(a.link);
  knownIds.add(id);
  knownTitles.add(titleKey);
  row.added++;
  added.push({
    id, d: a.date, title: a.title, body: cleanCopy(a.summary || a.title), why: "",
    sectors: sectors.map((s) => s.id) as Update["sectors"], type: type as Update["type"],
    companies: matchCompanies(`${a.title} ${a.summary}`, directory, aliases),
    src: { t: a.source.name, u: a.link, q: a.source.tier }, addedAt, auto: true,
    score: 0, titleScore: sectors[0].titleScore,
  } as Ranked);
}

const fresh: Update[] = added.map(({ score, titleScore, ...u }) => u);
// Tag companies with the local Hugging Face NER model; keyword matches above still stand if it can't load.
try {
  // A new subject's first build skips loading the model (about 10 s); the keyword matches stand and the next refresh tags.
  if (fresh.length && !process.env.FAST_FIRST_BUILD) console.log(`Tagged companies on ${await tagCompanies(desk, fresh)} updates that had none.`);
} catch (err) {
  console.warn(`Company tagging skipped: ${err instanceof Error ? err.message : err}`);
}
// Sort again on the cleaned summary, then write the why line and the rank.
for (let i = 0; i < fresh.length; i++) {
  const u = fresh[i];
  u.body = cleanCopy(u.body);
  const again = classify(u.title, u.body);
  if (again.sectors.length) {
    u.sectors = again.sectors.map((s) => s.id) as Update["sectors"];
    if (again.type) u.type = again.type as Update["type"];
  }
  u.why = storyWhy(u.title, u.body, again.sectors[0], u.type, u.companies);
  Object.assign(added[i], {
    body: u.body, sectors: u.sectors, type: u.type, why: u.why, companies: u.companies,
    score: storyScore({
      type: u.type, companies: u.companies, title: u.title, body: u.body,
      titleScore: again.sectors[0]?.titleScore ?? 0, primary: added[i].src?.q === "primary",
    }),
  });
}

// The same event told twice (today, or in the last week) keeps only its best write-up.
const priorStories = desk.updates.filter((u) => u.d < today && u.d >= new Date(Date.parse(today) - 7 * 864e5).toISOString().slice(0, 10));
const deduped = dedupeEvents(added, priorStories);
for (const row of deduped.dropped) console.log(`Deduped: ${row.item.title} — ${row.because}`);
// The AI drops stories that only share a word with the subject (Orion the school vs Orion the spacecraft).
const off = await offTopic(deduped.kept.map((u) => ({ id: u.id, title: u.title, body: u.body })), { domain: topic.domain, audience: topic.audience, themes: R.sectors.map((x) => x.name) });
for (const u of deduped.kept) if (off.has(u.id)) console.log(`Off-topic, dropped: ${u.title}`);
const kept = deduped.kept.filter((u) => !off.has(u.id));
const keptFresh = kept.map((u) => fresh.find((f) => f.id === u.id)!).filter(Boolean);
const syncWhy = () => {
  for (const u of keptFresh) {
    const ranked = kept.find((k) => k.id === u.id);
    if (ranked) ranked.why = u.why;
  }
};
uniqueWhys(keptFresh);
syncWhy();
// With a Groq key, the AI rewrites the lines in one call; a line that copies the summary is not kept.
const whyPack = keptFresh.map((u) => ({ id: u.id, title: u.title, body: u.body, why: u.why, sector: u.sectors[0] }));
await polishWhys(whyPack);
for (const row of whyPack) {
  const live = keptFresh.find((u) => u.id === row.id);
  if (live) live.why = row.why;
}
uniqueWhys(keptFresh);
// A pack can fall back to its sector's general line when nothing specific could be written.
if (R.why.fallback === "sector") {
  for (const u of keptFresh) if (!u.why) u.why = R.sectors.find((s) => s.id === u.sectors[0])?.soWhat ?? "";
}
syncWhy();
desk.updates.push(...keptFresh);
console.log(`Added ${keptFresh.length} new updates (${deduped.dropped.length} dropped as the same event or filler already told; ${off.size} off-topic).`);

let priorHealth: FeedHealth | null = null;
try {
  priorHealth = JSON.parse(await readFile(HEALTH_PATH, "utf8")) as FeedHealth;
} catch { /* first run */ }
const health = updateFeedHealth(priorHealth, [...counts.values()], today, addedAt);
await mkdir("data", { recursive: true });
await writeFile(HEALTH_PATH, JSON.stringify(health, null, 2) + "\n");
const flags = flaggedFeeds(health);
for (const row of counts.values()) {
  const flag = flags.find((f) => f.name === row.name);
  const line = `${row.name}: fetched ${row.fetched}, in window ${row.inWindow}, added ${row.added}`;
  if (flag) console.warn(`Feed health FLAG ${line} — ${flag.flag}`);
  else console.log(`Feed ${line}`);
}
// What each feed returned today, for the docs page and the hub's health check.
await writeFile("data/health.json", JSON.stringify({
  checkedAt: addedAt,
  feeds: FEEDS.map((f) => {
    const c = counts.get(f.name)!;
    return { name: f.name, url: feedUrl(f), items: c.fetched, recent: c.inWindow };
  }),
}, null, 1) + "\n");

// Free brief: only when nothing (e.g. a Claude-written brief) exists for today yet.
let brief: Brief | null = null;
if (!desk.briefs.some((b) => b.date === today) && keptFresh.length) {
  const prior = priorStories.filter((u) => u.d >= new Date(Date.parse(today) - 3 * 864e5).toISOString().slice(0, 10));
  const picked = pickTop(kept, R.stories, prior);
  const sectorName = (id: string) => desk.sectors.find((s) => s.id === id)?.name ?? id;
  const next = desk.catalysts.filter((c) => c.d >= today).sort((a, b) => a.d.localeCompare(b.d))[0];
  const idea = desk.ideas.length ? desk.ideas[Math.floor(Date.parse(today) / 864e5) % desk.ideas.length] : null;
  const lead = picked[0];
  if (!lead) {
    console.log("Every new story repeats an event from the last three days. No brief.");
  } else {
    const stories = picked.map((u) => ({ tag: sectorName(u.sectors[0]), h: u.title, what: u.body, you: u.why, ref: u.id }));
    const videoRules = R.brief.videos;
    const clips = videoRules && desk.videos?.length
      ? selectBriefVideos(
          stories.map((s) => ({ title: s.h, body: `${s.what} ${s.you}`, sector: s.tag })),
          desk.videos.filter((v) => !videoRules.topic || v.topic === videoRules.topic),
        ).kept.map((k) => ({ id: k.video.id, title: k.video.title, channel: k.video.channel, because: k.because }))
      : [];
    brief = {
      date: today,
      title: R.brief.titleFrom === "lead" ? briefTitle(lead.title, lead.body) : R.brief.title,
      big: briefSummary(keptFresh.length, kept.map((u) => u.sectors[0]), picked.map((u) => u.sectors[0]), {
        gist: picked.length === 1 ? storyGist(picked[0].title, picked[0].body) : undefined,
        text: picked.map((u) => `${u.title} ${u.body}`).join(" "),
      }),
      stories,
      watch: next ? { h: next.title, why: `${next.approx ? "Around " : ""}${new Date(next.d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" })}. ${next.why}` } : { h: "Nothing scheduled", why: "" },
      idea: idea ? { h: String(idea.t), why: `${idea.what} ${idea.why}` } : { h: "", why: "" },
      ...(videoRules ? { clips } : {}),
      auto: true,
    } as Brief & { auto: boolean };
    desk.briefs.push(brief);
  }
}

desk.meta = {
  ...desk.meta,
  collectedAt: addedAt,
  week: weekLine(desk.updates, today),
  weekAsOf: today,
  feedHealth: { checkedAt: addedAt, flags },
};
await saveDaily(desk, brief);
await buildApi(desk);
console.log(brief ? `Wrote the ${today} brief with ${brief.stories.length} stories.` : "Brief for today already exists or nothing new; kept it.");

// Done: exit now, so a feed that never answered can't hold the run open.
process.exit(process.exitCode ?? 0);
