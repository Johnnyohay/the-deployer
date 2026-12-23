/**
 * What the AI drafts for a new subject (lenient; the wizard normalizes it into the pack), and the
 * three prompts that draft it. Pure (zod only): the hub's relay on Cloudflare imports it too, so a
 * draft made there is exactly the one the wizard would make.
 */
import { z } from "zod/v4";

export const Phrases = z.array(z.string().min(2)).describe("Whole-word phrases matched case-insensitively in headlines and summaries");
// A word the site uses as a tab or heading; small models sometimes put a whole list here.
export const Label = z.string().min(2).max(24).regex(/^[^,;/]+$/, "one short label, not a list");

export const OntologyDraft = z.object({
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
export type OntologyDraft = z.infer<typeof OntologyDraft>;

export const SourcesDraft = z.object({
  publications: z.array(z.object({
    name: z.string(),
    homepage: z.string().describe("https URL of the site"),
    feed: z.string().optional().describe("RSS/Atom URL if you are confident of it"),
    tier: z.enum(["primary", "news", "research", "aggregator"]).describe("primary = official releases/filings/data; news = journalism and trade press; research = think tanks, analysts"),
  })).min(8).max(16).describe("The best free, public sources for this subject: trade press, major outlets' section feeds, official bodies, research groups. Prefer ones known to publish RSS."),
  youtube: z.array(z.object({ handle: z.string().describe("@handle"), name: z.string(), theme: z.string().describe("theme name it mostly covers") })).max(8)
    .describe("YouTube channels that regularly post about this subject; empty if none are good"),
});

/** The three drafting calls, made at once: the frame, the themes, the sources. */
export function draftTasks(description: string) {
  const SYS = "You design the structure (ontology) of a personal daily news-briefing site for one person's interests. Be concrete and specific to the subject.";
  const req = `The person's request, in their own words:\n"""\n${description.trim()}\n"""`;
  return {
    frame: {
      schema: OntologyDraft.omit({ sectors: true }),
      system: `${SYS} Here you choose the site's name and words, the kinds of events and of tracked things, and the noise to drop.`,
      user: req,
    },
    themes: {
      schema: OntologyDraft.pick({ sectors: true }),
      system: `${SYS} Here you choose the themes the subject breaks into and the keywords that find stories about each theme in news headlines; prefer 8-12 themes that together cover everything the person asked for, without overlap.`,
      user: req,
    },
    sources: {
      schema: SourcesDraft,
      system: "You know the best free, public news and data sources for any subject, and their RSS feeds. Name real publications only.",
      user: `${req}\nIt may name sources and channels the person likes; include those.`,
    },
  };
}
