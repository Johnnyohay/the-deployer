import { XMLParser } from "fast-xml-parser";

// Shared RSS/Atom reading for the free collectors (defense news, housing news, videos).

export const parser = new XMLParser({ ignoreAttributes: false });

export const strip = (s: unknown) =>
  String(s ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;|&rsquo;/g, "’")
    .replace(/&#8216;|&lsquo;/g, "‘")
    .replace(/&#8220;|&ldquo;/g, "“")
    .replace(/&#8221;|&rdquo;/g, "”")
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#8212;|&mdash;/g, "—")
    .replace(/&#\d+;|&[a-z]+;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// WordPress feeds end every item with "The post <title> first appeared on <site>." Drop it.
export const dropFeedFooter = (s: string) => s.replace(/\s*The post .{0,400}? (?:first )?appeared (?:first )?on .{1,120}$/i, "").trim();

export const firstSentences = (s: string, max = 260) => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("? "));
  return end > 80 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, "") + "…";
};

export interface FeedItem { title: string; link: string; date: string; summary: string; raw: Record<string, unknown> }

const textOf = (v: unknown): string => {
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "#text" in v) return String((v as Record<string, unknown>)["#text"] ?? "");
  return "";
};

/** Photo captions and unit roll calls are not the news. */
export function isCaption(text: string): boolean {
  if (/\b(assigned to|pictured|shown here)\b/i.test(text) && /\b(participate|training|exercise|during|ceremony)\b/i.test(text)) return true;
  if (/^(left to right|courtesy of|photo\b|image\b)/i.test(text.trim())) return true;
  return false;
}

/** A paragraph that is only someone speaking, with no news verb of its own. */
export function isRawQuote(text: string): boolean {
  const t = text.trim();
  if (/^[“"']/.test(t)) return true;
  if (/\b(said|says|told)\b/i.test(t) && /^(if|we|i|you|this|that|there|when)\b/i.test(t)) return true;
  return false;
}

function substantive(text: string): boolean {
  if (text.length < 80) return false;
  if (isCaption(text) || isRawQuote(text)) return false;
  if (/^(related|also read|more from|subscribe|sign up|advertisement|photo|image|watch:|video:|by [A-Z]|table of contents|logo:)/i.test(text)) return false;
  if (/\b(hear about|register now|webinar)\b/i.test(text)) return false;
  return true;
}

/** First real paragraph of the article body. Skips captions, pull quotes, bylines, and newsletter junk. */
function firstParagraph(html: string): string {
  const broken = html
    .replace(/<\/(p|div|h\d|li|blockquote|figcaption)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n");
  for (const part of broken.split(/\n+/)) {
    const text = dropFeedFooter(strip(part));
    if (!substantive(text)) continue;
    return text;
  }
  return "";
}

/**
 * Prefer the article lede (first substantive paragraph of content:encoded) over the
 * feed's description, which some outlets fill with a pull quote or a photo caption.
 */
export function summaryFromFields(description: unknown, encoded: unknown): string {
  const lede = firstParagraph(textOf(encoded));
  const blurb = dropFeedFooter(strip(textOf(description)));
  const blurbOk = blurb.length >= 40 && !isCaption(blurb) && !isRawQuote(blurb);
  return firstSentences(lede || (blurbOk ? blurb : ""));
}

export interface FeedReport { items: FeedItem[]; error?: string }

/** Fetches one RSS or Atom feed. On failure logs, returns no items, and keeps the error for feed health. */
export async function fetchFeedReport(name: string, url: string, timeoutMs = 20000): Promise<FeedReport> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (anu news collector)", "cache-control": "no-cache", pragma: "no-cache" },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const xml = parser.parse(await res.text());
    // RSS 2.0, Atom, and RSS 1.0 / RDF (used by journals: medRxiv, Nature, MDPI, The Lancet).
    const items = xml?.rss?.channel?.item ?? xml?.feed?.entry ?? xml?.["rdf:RDF"]?.item ?? [];
    const parsed = (Array.isArray(items) ? items : [items]).flatMap((it: Record<string, unknown>) => {
      const links = Array.isArray(it.link) ? it.link : [it.link];
      if (!links[0] && typeof it["@_rdf:about"] === "string") links[0] = it["@_rdf:about"];
      const alt = links.find((l) => typeof l === "string") ?? links.find((l) => (l as Record<string, string>)?.["@_rel"] === "alternate") ?? links[0];
      const link = typeof alt === "string" ? alt : (alt as Record<string, string>)?.["@_href"] ?? "";
      const raw = (it.pubDate ?? it.published ?? it.updated ?? it["dc:date"] ?? it["prism:coverDate"] ?? it["prism:publicationDate"]) as string | undefined;
      // Journal dates can be "2026-11-25-08:00" (date + offset, no time): keep the date part.
      const when = raw ? (/^\d{4}-\d{2}-\d{2}-\d{2}:\d{2}$/.test(String(raw)) ? new Date(String(raw).slice(0, 10)) : new Date(raw)) : null;
      const title = strip(typeof it.title === "object" ? (it.title as Record<string, unknown>)?.["#text"] : it.title);
      if (!title || !/^https?:\/\//.test(link) || !when || isNaN(+when)) return [];
      return [{
        title,
        link: link.trim(),
        date: when.toISOString().slice(0, 10),
        summary: summaryFromFields(it.description ?? it.summary, it["content:encoded"] ?? it.content),
        raw: it,
      }];
    });
    return { items: parsed };
  } catch (err) {
    const message = (err as Error).message;
    console.warn(`Skipped ${name}: ${message}`);
    return { items: [], error: message };
  }
}

/** Fetches one RSS or Atom feed; on any failure logs and returns nothing so one bad feed never stops a run. */
export async function fetchFeed(name: string, url: string): Promise<FeedItem[]> {
  return (await fetchFeedReport(name, url)).items;
}

/**
 * WordPress JSON, for sites whose RSS lags the homepage. SpaceNews' RSS was stuck
 * on 19 Nov 2026 while the site itself was publishing on the 22nd and 23rd.
 */
export async function fetchWpPosts(name: string, url: string): Promise<FeedReport> {
  try {
    const res = await fetch(url, {
      headers: { "user-agent": "Mozilla/5.0 (anu news collector)", "cache-control": "no-cache" },
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const posts = (await res.json()) as { date?: string; link?: string; title?: { rendered?: string }; excerpt?: { rendered?: string } }[];
    const items: FeedItem[] = [];
    for (const p of posts) {
      const when = p.date ? new Date(p.date) : null;
      const title = strip(p.title?.rendered);
      const link = p.link ?? "";
      if (!title || !when || isNaN(+when) || !/^https?:\/\//.test(link)) continue;
      items.push({ title, link, date: when.toISOString().slice(0, 10), summary: firstSentences(strip(p.excerpt?.rendered)), raw: p as unknown as Record<string, unknown> });
    }
    return { items };
  } catch (err) {
    const message = (err as Error).message;
    console.warn(`Skipped ${name}: ${message}`);
    return { items: [], error: message };
  }
}
