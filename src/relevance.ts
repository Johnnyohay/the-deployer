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

const Verdicts = z.object({
  verdicts: z.array(z.object({
    id: z.string(),
    about: z.enum(["yes", "no", "unsure"]).describe("yes: the story is about the subject or one of its themes; no: it only shares a word with it (a school team, a person, a place, a film, a product or a common word); unsure: can't tell"),
  })).describe("one verdict for every story, in the order given"),
});

/** The ids of stories the AI judges clearly off-topic (an empty set when unsure, slow or down). */
export async function offTopic(
  items: { id: string; title: string; body?: string }[],
  subject: { domain: string; audience?: string; themes?: string[] },
  ms = 15_000,
): Promise<Set<string>> {
  if (!items.length || (!process.env.XAI_API_KEY && !process.env.GROQ_API_KEY)) return new Set();
  const out = new Set<string>();
  // Short numeric ids and batches of 40: the AI judges each story, and can't mix up ids.
  const batches: (typeof items)[] = [];
  for (let i = 0; i < items.length; i += 40) batches.push(items.slice(i, i + 40));
  const timeout = new Promise<null>((ok) => setTimeout(() => ok(null), ms).unref());
  const themes = subject.themes?.length ? ` Its themes: ${subject.themes.join("; ")}. Any story on one of these themes is about the subject.` : "";
  await Promise.all(batches.map(async (b) => {
    const a = await Promise.race([
      askJson(Verdicts, {
        tier: "fast", retries: 1, temperature: 0,
        system: `You check whether news stories belong on a news desk about "${subject.domain}".${themes} Keyword search sometimes brings in a story that only shares a word with the subject: a sports team, a person, a place, a film, a product, or an ordinary word used in another sense. Judge every story. Answer "no" only when the story is clearly about something else; otherwise "yes" or "unsure".`,
        user: JSON.stringify(b.map((x, n) => ({ id: String(n), title: x.title, text: (x.body ?? "").slice(0, 160) }))),
      }).catch(() => null),
      timeout,
    ]);
    const v = a?.verdicts ?? [];
    if (v.length !== b.length) return; // an answer that skipped stories isn't trusted
    const no = v.filter((x) => x.about === "no");
    // A check that throws out a big share of a batch has misread the subject: trust none of it.
    if (no.length > Math.max(3, b.length * 0.25)) { console.warn(`    on-topic check ignored for a batch: it flagged ${no.length} of ${b.length}`); return; }
    for (const x of no) { const item = b[Number(x.id)]; if (item) out.add(item.id); }
  }));
  return out;
}
