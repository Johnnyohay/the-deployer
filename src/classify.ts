/**
 * Sorting for the free collector: each story's sectors (scored rules from topic.yaml, the
 * headline beating the summary), its story type, and the brief's headline.
 */
import { rules, type SectorSpec } from "./rules.ts";

export { storyWhy } from "./why.ts";

export interface SectorHit {
  id: string;
  score: number;
  /** Points earned from the headline alone. Below 4, the story gets no title bonus. */
  titleScore: number;
}

function scoreSpec(spec: SectorSpec, title: string, body: string): { score: number; titleScore: number } {
  let score = 0;
  let titleScore = 0;
  for (const r of spec.rules) {
    if (r.re.test(title)) {
      score += r.title;
      titleScore += r.title;
    } else if (body && r.re.test(body)) score += r.body;
  }
  return { score, titleScore };
}

export function classify(title: string, body: string): { sectors: SectorHit[]; type: string } {
  const r = rules();
  const sectors = r.sectors
    .map((spec) => ({ id: spec.id, priority: spec.priority, ...scoreSpec(spec, title, body) }))
    .filter((h) => h.score >= 2)
    .sort((a, b) => b.score - a.score || b.priority - a.priority)
    .slice(0, 4)
    .map(({ id, score, titleScore }) => ({ id, score, titleScore }));
  const typeText = r.typeFrom === "title" ? title : `${title} ${body}`;
  const type = r.types.find(([, re]) => re.test(typeText))?.[0] ?? r.defaultType;
  return { sectors, type };
}

function sentenceCase(input: string): string {
  let seen = false;
  return input.replace(/[A-Za-z0-9][A-Za-z0-9'’%./-]*/g, (word) => {
    const first = !seen;
    seen = true;
    const stem = word.replace(/'s$/i, "").replace(/[^A-Za-z0-9]/g, "");
    if (/\d/.test(word) || (stem.length >= 2 && stem === stem.toUpperCase() && /[A-Z]/.test(stem))) return word;
    if (rules().brief.properNouns.has(stem.toLowerCase())) return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
    const lower = word.toLowerCase();
    if (first) return lower.charAt(0).toUpperCase() + lower.slice(1);
    return lower;
  });
}

/**
 * Title Case and ALL CAPS headlines are sentence-cased. A mixed headline keeps
 * the capitals it already had, so a name like "Space Beyond" stays a name.
 */
function headlineCase(input: string): string {
  const words = input.match(/[A-Za-z0-9][A-Za-z0-9'’%./-]*/g) ?? [];
  const long = words.filter((w) => w.replace(/[^A-Za-z]/g, "").length > 3);
  const capped = long.filter((w) => /^[A-Z]/.test(w));
  if (long.length > 0 && capped.length / long.length >= 0.55) return sentenceCase(input);
  let seen = false;
  return input.replace(/[A-Za-z0-9][A-Za-z0-9'’%./-]*/g, (word) => {
    const first = !seen;
    seen = true;
    if (first && /^[a-z]/.test(word)) return word.charAt(0).toUpperCase() + word.slice(1);
    return word;
  });
}

/** Brief headline taken from the lead story, with the standout percent folded in when the headline says "bigger". */
export function briefTitle(title: string, body: string): string {
  let t = title.replace(/\s+/g, " ").trim();
  const colon = t.indexOf(": ");
  if (colon >= 28) t = t.slice(0, colon).trim();
  t = t.replace(/,\s+but\b.*$/i, "").trim();
  const pct = /\b(\d{1,3}(?:\.\d+)?)\s*percent\b/i.exec(`${body} ${title}`)?.[1];
  if (pct && !t.includes("%") && !t.includes(pct)) t = t.replace(/\bbigger\b/i, `a ${pct}% bigger`);
  t = rules().brief.titleFixes.reduce((acc, f) => acc.replace(f.re, f.replace), headlineCase(t));
  if (t.length > 92) t = t.slice(0, 89).replace(/\s+\S*$/, "").trim() + "…";
  return t;
}
