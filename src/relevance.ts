/**
 * Keeps off-topic stories out: keywords catch "Orion" the spacecraft and "Orion" the high school
 * team alike. One AI call (Grok, or the next provider) reads the new headlines and names the ones
 * that are clearly not about the subject; those are dropped. Conservative on purpose: when in
 * doubt, a story stays. If the AI is slow or down, nothing is dropped.
 *
 * Plus a rule that needs no AI: high-school sports listings (Varsity, NFHS Network, MaxPreps) are
 * never news for a subject that isn't school sports.
 */
import { z } from "zod/v4";
import { askJson } from "./ai.ts";

const SCHOOL_SPORTS = /\b(junior varsity|varsity|jv|freshman (boys|girls))\b|watch live (&|and) on demand/i;
const SCHOOL_SOURCES = /^(nfhs network|maxpreps|hudl|gomotion|scorebooklive)$/i;

export function isSchoolSports(title: string, source = "", domain = ""): boolean {
  if (/high school|prep sports|varsity|youth sports/i.test(domain)) return false;
  return SCHOOL_SPORTS.test(title) || SCHOOL_SOURCES.test(source.trim());
}

const OffTopic = z.object({
  off: z.array(z.string()).describe("ids of the stories that are clearly NOT about the subject"),
});

/** The ids of stories the AI judges clearly off-topic (an empty set when unsure, slow or down). */
export async function offTopic(
  items: { id: string; title: string; body?: string }[],
  subject: { domain: string; audience?: string },
  ms = 12_000,
): Promise<Set<string>> {
  if (!items.length || (!process.env.XAI_API_KEY && !process.env.GROQ_API_KEY)) return new Set();
  const out = new Set<string>();
  // Batches of 80 headlines, asked at once.
  const batches: (typeof items)[] = [];
  for (let i = 0; i < items.length; i += 80) batches.push(items.slice(i, i + 80));
  const timeout = new Promise<null>((ok) => setTimeout(() => ok(null), ms).unref());
  const answers = await Promise.all(batches.map((b) => Promise.race([
    askJson(OffTopic, {
      tier: "fast",
      retries: 1,
      temperature: 0,
      system: `You keep a news desk on "${subject.domain}"${subject.audience ? ` (for ${subject.audience})` : ""} on topic. Keyword search brings in stories where a word only looks related: a sports team, a person, a place, a product or a film that shares a name with something in the subject. List the ids of the stories that are clearly NOT about the subject. When a story could be about the subject, leave it out of the list.`,
      user: JSON.stringify(b.map((x) => ({ id: x.id, title: x.title, text: (x.body ?? "").slice(0, 160) }))),
    }).catch(() => null),
    timeout,
  ])));
  const known = new Set(items.map((x) => x.id));
  for (const a of answers) for (const id of a?.off ?? []) if (known.has(id)) out.add(id);
  // A check gone wrong would empty the desk: if it flags most of a batch, trust none of it.
  if (out.size > items.length * 0.6) return new Set();
  return out;
}
