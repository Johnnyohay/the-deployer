/**
 * Ranking, de-duplication, and the one-line summary for the morning brief.
 * Listicles and promos are scored down. Stories that are the same event
 * (one appropriations markup reported three ways) take a single slot.
 */

import { rules, when } from "./rules.ts";

const NUMBER_WORDS = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];

const LISTICLE = /^\s*\d+\s+\S+.*(opportunit|things|ways|reasons|questions|more)\b/i;

export function isListicle(title: string, body = ""): boolean {
  const text = `${title} ${body}`;
  if (LISTICLE.test(title)) return true;
  if (/\bcontract opportunit/i.test(title)) return true;
  return /\b(roundup|what you need to know|check out these|week in review|sponsored|list of)\b/i.test(text);
}

/** Ceremonies, promo, and show episodes are not brief stories (topic.yaml brief.filler). */
export function isFiller(title: string, body = ""): boolean {
  const text = `${title} ${body}`;
  return rules().brief.filler.some((f) => f(title, text));
}

export function storyScore(u: { type?: string; companies?: string[]; title: string; body?: string; titleScore?: number; primary?: boolean }): number {
  const text = `${u.title} ${u.body ?? ""}`;
  let base = (rules().weights[u.type || ""] ?? 1)
    + (u.companies?.length ?? 0) * 2
    + ((u.titleScore ?? 0) >= 4 ? 2 : 0)
    + (/\$\d/.test(u.title) ? 2 : 0)
    + (u.primary ? 1 : 0);
  if (isListicle(u.title, u.body ?? "")) base -= 20;
  if (isFiller(u.title, u.body ?? "")) base -= 40;
  // The pack's own adjustments (topic.yaml brief.adjust): what this subject's reader cares about more or less.
  for (const a of rules().brief.adjust) if (when(a, u.title, text)) base += a.points;
  return base;
}

const STOP = new Set("the a an of to for and or in on with from its their this that has have after over into than then says said will would about new more most first next than".split(" "));

function words(text: string): Set<string> {
  return new Set(
    text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)),
  );
}

/**
 * Same hull in the same place, or the same appropriations markup.
 * Headline wording is not required to match.
 */
/** Strip show-episode furniture so two airings of the same segment compare equal. */
export function coreTitle(title: string): string {
  return title.replace(rules().brief.furniture, "").replace(/\s+/g, " ").trim();
}

/**
 * The event a story is about (topic.yaml brief.events): the same hull in the same place, or the
 * same deal, whatever the headline says. An `episode` rule keys a show segment by its title.
 */
export function eventKey(title: string, body = ""): string | null {
  const t = `${title} ${body}`.toLowerCase();
  for (const e of rules().brief.events) {
    if (e.episode) {
      const episode = coreTitle(title).toLowerCase();
      if (episode && episode.length > 12 && e.episode.test(episode)) return `episode:${episode}`;
      continue;
    }
    if (when(e, title, t)) return e.key;
  }
  return null;
}

/** A later write-up is new only when it adds a dollar figure the earlier one did not have. */
export function materiallyNew(prev: string, next: string): boolean {
  const money = (s: string) => s.match(/\$\s?\d[\d,]*(?:\.\d+)?\s?(?:billion|million|bn|m|b)?/i)?.[0]?.replace(/\s+/g, "").toLowerCase() ?? "";
  const n = money(next);
  return !!n && n !== money(prev);
}

function titleAlike(a: string, b: string): boolean {
  const ta = words(coreTitle(a));
  const tb = words(coreTitle(b));
  const inter = [...ta].filter((t) => tb.has(t));
  const union = new Set([...ta, ...tb]).size || 1;
  return inter.length >= 3 && inter.length / union >= 0.45;
}

/**
 * Same event across feeds, by a shared event key or by the headline itself.
 * Appropriations bills are not collapsed here; `sameEvent` does that inside one day.
 */
export function sameStory(a: { title: string; body?: string }, b: { title: string; body?: string }): boolean {
  const ka = eventKey(a.title, a.body);
  const kb = eventKey(b.title, b.body ?? "");
  if (ka && ka === kb) return true;
  return titleAlike(a.title, b.title);
}

/** True when two items are the same event told twice, not two events in one sector. */
export function sameEvent(a: { title: string; body?: string }, b: { title: string; body?: string }): boolean {
  if (sameStory(a, b)) return true;
  const blob = (x: { title: string; body?: string }) => `${x.title} ${x.body ?? ""}`;
  return rules().brief.sameDay.some((re) => re.test(blob(a)) && re.test(blob(b)));
}

export interface DedupeDrop<T> { item: T; because: string }

/** Keep the highest-scored write-up of each event. Recent days count as already told. */
export function dedupeEvents<T extends { title: string; body?: string; score: number }>(
  items: T[],
  prior: { title: string; body?: string; d?: string }[] = [],
): { kept: T[]; dropped: DedupeDrop<T>[] } {
  const ranked = [...items].sort((a, b) => b.score - a.score);
  const kept: T[] = [];
  const dropped: DedupeDrop<T>[] = [];
  for (const item of ranked) {
    const earlier = prior.find((p) => sameStory(p, item) && !materiallyNew(`${p.title} ${p.body ?? ""}`, `${item.title} ${item.body ?? ""}`));
    if (earlier) {
      dropped.push({ item, because: earlier.d ? `already covered on ${earlier.d}` : "already covered" });
      continue;
    }
    const twin = kept.find((p) => sameStory(p, item));
    if (twin) {
      dropped.push({ item, because: `same event as “${twin.title}”` });
      continue;
    }
    kept.push(item);
  }
  return { kept, dropped };
}

export function pickTop<T extends { title: string; body?: string; sectors: string[]; score: number; d: string }>(
  items: T[],
  n = 5,
  prior: { title: string; body?: string }[] = [],
): T[] {
  const ranked = [...items].sort((a, b) => b.score - a.score || b.d.localeCompare(a.d));
  const picked: T[] = [];
  const used = new Set<string>();
  const already = (u: T) => prior.some((p) => sameStory(p, u) && !materiallyNew(`${p.title} ${p.body ?? ""}`, `${u.title} ${u.body ?? ""}`));
  const take = (repeatSector: boolean) => {
    for (const u of ranked) {
      if (picked.includes(u) || already(u)) continue;
      if (!repeatSector && used.has(u.sectors[0]) && picked.length < ranked.length - 1) continue;
      if (picked.some((p) => sameEvent(p, u))) continue;
      picked.push(u);
      if (u.sectors[0]) used.add(u.sectors[0]);
      if (picked.length === n) return;
    }
  };
  take(false);
  if (picked.length < n) take(true);
  return picked;
}

function tally(ids: string[]): { id: string; n: number }[] {
  const counts = new Map<string, number>();
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([id, n]) => ({ id, n }));
}

/** The short label for a sector in the summary line; its alternative when the day's text calls for it. */
const labelOf = (id: string, text: string | false) => {
  const spec = rules().sectors.find((x) => x.id === id);
  if (!spec) return id;
  if (text && spec.shortAlt?.re.test(text)) return spec.shortAlt.label;
  return spec.short ?? spec.name.toLowerCase();
};
const pair = (ids: string[], text: string | false) => {
  const labels = ids.map((id) => labelOf(id, text));
  if (labels.length < 2) return labels[0] ?? "";
  const [a, b] = labels;
  return /\band\b/i.test(a) || /\band\b/i.test(b) ? `${a}, plus ${b}` : `${a} and ${b}`;
};

/**
 * Quiet days say so. Labels come from the stories that were picked, and a label
 * that already contains "and" is joined with "plus" so it doesn't read "Iran and drones".
 */
export function briefSummary(
  total: number,
  leadSectors: string[],
  topSectors: string[],
  opts: { gist?: string; text?: string } = {},
): string {
  if (total <= 0) return "Quiet day: nothing new that was not already covered.";
  if (total === 1 && opts.gist) return `Quiet weekend: 1 new story, ${opts.gist.replace(/\.$/, "")}.`;
  const subs = opts.text ?? "";
  const volume = tally(leadSectors);
  const focus = tally(topSectors);
  const n = `${total} new ${total === 1 ? "story" : "stories"}`;
  if (!focus.length) return `${n}.`;
  const focusIds = (focus[0]?.n ?? 0) >= 2 ? focus.slice(0, 2).map((row) => row.id) : [];
  const about = focusIds.length ? pair(focusIds, subs) : focus.map((row) => labelOf(row.id, subs)).join(", ");
  const mostly = focus[0] && focus[0].n >= 2 && focus[0].n > (focus[1]?.n ?? 0) ? "mostly " : "";
  const volTop = volume[0];
  const volShare = volTop && leadSectors.length ? volTop.n / leadSectors.length : 0;
  let from = "";
  if (volTop && volTop.n >= 2 && volShare >= 0.5) {
    const ids = volume.slice(0, 2).map((row) => row.id);
    from = `Most came from ${pair(ids, subs)}`;
  } else if (volTop && volTop.n >= 2) {
    from = `The new stories are led by ${labelOf(volTop.id, subs)}`;
  }
  const shown = topSectors.length;
  const top = shown === 1 ? `the top story is about ${about}` : `the top ${NUMBER_WORDS[shown] ?? shown} are ${mostly}about ${about}`;
  if (from) return `${n}. ${from}; ${top}.`;
  return `${n}. ${top.charAt(0).toUpperCase()}${top.slice(1)}.`;
}

/** One sentence on the last two weeks, dated by the collect run, so the October picture is not the only pulse. */
export function weekLine(updates: { d: string; sectors?: string[]; title: string }[], today: string): string {
  const start = new Date(Date.parse(today) - 14 * 864e5).toISOString().slice(0, 10);
  const recent = updates.filter((u) => u.d >= start && u.d <= today);
  if (!recent.length) return `No stories filed between ${start} and ${today}.`;
  const leaders = tally(recent.map((u) => u.sectors?.[0] || "").filter(Boolean)).slice(0, 3);
  const led = leaders.map((row) => `${labelOf(row.id, false)} (${row.n})`).join(", ");
  return `${recent.length} stories since ${start}, led by ${led}.`;
}

/** One clause for a one-story day, taken from the event rather than the headline's casing. */
export function storyGist(title: string, body = ""): string {
  const t = `${title} ${body}`.toLowerCase();
  const gist = rules().brief.gists.find((g) => when(g, title, t));
  if (gist) return gist.text;
  return title.replace(/\s+/g, " ").trim().replace(/\.$/, "");
}
