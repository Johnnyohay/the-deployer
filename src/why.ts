/**
 * Why-it-matters lines for the brief: the consequence for the pack's reader, written from the
 * story's own facts. Ready lines for recognized situations and the templates come from
 * topic.yaml (why.lines, why.drafts); the checks here are the same for every subject. A line
 * is rejected when it is a near-copy of the summary or names something the story does not say.
 */
import { captured, fill, rules, when, type Template } from "./rules.ts";

const STOP = new Set("the a an of to for and or in on with from its their this that has have after over into than then says said will would about new more most first next was were been being into than".split(" "));

export function tokens(text: string): Set<string> {
  return new Set(
    text.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length > 3 && !STOP.has(w)),
  );
}

/** Jaccard overlap of content words. A trimmed lede scores high. A so-what that adds a consequence scores lower even when it repeats the program and the figure. */
export function tokenOverlap(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (!A.size || !B.size) return 0;
  let n = 0;
  for (const t of A) if (B.has(t)) n++;
  return n / new Set([...A, ...B]).size;
}

/** True when the line is a near-copy of any one sentence in the story, not only of the whole summary. */
export function copiesBodySentence(line: string, body: string): boolean {
  if (!line.trim() || !body.trim()) return false;
  const parts = body.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  return (parts.length ? parts : [body.trim()]).some((s) => tokenOverlap(line, s) > 0.6);
}

/** Quotes, dangling commas, and the USV misnomer. */
export function cleanCopy(text: string): string {
  let s = rules().why.copyFixes.reduce((acc, f) => acc.replace(f.re, f.replace), text)
    .replace(/[“”„]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/\s+,/g, ",")
    .replace(/,\s*\./g, ".")
    .replace(/,\s*,/g, ",")
    .replace(/[,"'\s]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
  s = s.replace(/(?:…|\.{3,})+\.?$/g, "…");
  if (s && !/[.!?…]$/.test(s)) s += ".";
  return s;
}

function blobOf(title: string, body: string): string {
  return cleanCopy(`${title}. ${body}`).toLowerCase();
}

/** Subject of the limiting action, not the first institution named in the headline. */
export function limitActor(text: string): string | undefined {
  const m = text.match(/\b(the United States|the U\.S\.|Washington|Hegseth|Canada|NATO|Ukraine|Russia|China)\b(?:[\s,]\w+){0,10}?\s+(?:would |will |to )?(?:limit|restrict)/i);
  if (!m) return;
  if (/united states|^the u\.s/i.test(m[1])) return "The United States";
  return m[1].replace(/^the /i, "");
}

/** A dollar figure as written, with billion shortened to B so lines stay comparable. */
function moneyPhrase(text: string): string | undefined {
  const m = text.match(/\$\s?(\d[\d,]*(?:\.\d+)?)\s*(billion|million|bn|m|b)\b/i);
  if (!m) return;
  const n = m[1].replace(/,/g, "");
  const unit = m[2].toLowerCase();
  if (unit === "billion" || unit === "bn" || unit === "b") return `$${n}B`;
  return `$${n} million`;
}

const NOT_ACTOR = new Set(
  "yes no new how from with top opening private investment equity firm the company reports says said orders lands wins closes acquires launches takes joins sets gives wants upgrading thruster european israeli turkish russian chinese american ukrainian german french british colombian polish japanese korean indian canadian philippine finnish libyan white despite after before over into about their house".split(" "),
);

/** A company or institution from the headline, not a leading adjective, verb, or fragment of "White House". */
function firm(title: string, companies: string[]): string | undefined {
  if (/\bwhite house\b/i.test(title)) return "the White House";
  const bad = /\b(reports|says|said|orders|lands|wins|closes|acquires|journal|development)\b/i;
  const good = companies.find((c) => !bad.test(c) && !NOT_ACTOR.has(c.toLowerCase()));
  if (good) return good;
  const phrase = title.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){1,2})\b/);
  if (phrase && !phrase[1].split(" ").some((w) => NOT_ACTOR.has(w.toLowerCase()) || bad.test(w))) return phrase[1];
  const words = title.match(/\b[A-Z][A-Za-z0-9&'.-]{2,}\b/g) ?? [];
  return words.find((w) => !NOT_ACTOR.has(w.toLowerCase()) && !bad.test(w));
}

const STOCK_HEDGE = /that is a funded order|not a new program of record|ownership change|the order book, not|names the event|does not name a buyer|this story moves|whether a service funds the next lot|is the party in the story|a buyer has to adopt|this one is /i;

/** A canned closer that avoids saying what the buyer gains. */
export function isStockHedge(line: string): boolean {
  return STOCK_HEDGE.test(line);
}

/** Reject a sentence with no subject, or "says was" with the object missing. */
export function grammarProblem(line: string): string {
  const s = line.trim();
  if (!s) return "";
  if (/\bsays was\b/i.test(s)) return "missing object";
  if (!/^(?:The |A |An )?[A-Z0-9$]/.test(s)) return "no subject";
  return "";
}

/** The line's job is the dollar figure already in the summary, not a consequence. */
export function restatesSummaryNumbers(line: string, summary: string): boolean {
  const figs = [...summary.matchAll(/\$\s?(\d[\d.]*)/g)].map((m) => m[1]);
  if (!figs.length) return false;
  const inLine = [...line.matchAll(/\$\s?(\d[\d.]*)/g)].map((m) => m[1]);
  const shared = inLine.filter((n) => figs.some((f) => f === n || f.startsWith(n) || n.startsWith(f)));
  if (!shared.length) return false;
  if (/\b(positions|win the next|sell|keeps the|incumbent|analysis|imagery|jam|adopt|release|exempts|not awarded|export|mainstream)\b/i.test(line)) return false;
  return /reported|figure on the table|that is a funded order|that is the order book/i.test(line);
}

/** Who acts: the pack's actors found in the headline (why.actors), else a company or institution from it. */
function actor(_text: string, companies: string[], title: string): string {
  const titleL = title.toLowerCase();
  const hit = rules().why.actors.find((a) => a.re.test(titleL));
  if (hit) return hit.name;
  return firm(title, companies) || "";
}

const GLUE = new Set(
  "the a an of to for and or in on with from its their this that has have after over into than then says said will would about new more most first next was were been being who what when just only not now can may also them they your per under lot lots buy buys buyer buyers buying sell selling sold win winning award awards order orders ordered contract contracts posted error awarded hold holds holding keep keeps adding added another until before shows show shown make makes made let lets offer offers want wants already change changes gain gains market markets customer customers follow service services adopt adopts adopting work line lines unit units system systems program programs field fielding sets yet named story competition incumbent unseat rival rivals frozen starts without through keeps moved party depends respond ordering talks manufacturers build would about says positions".split(" "),
);

/** Content words in a line that do not appear in the story. Template glue is allowed. */
export function ungroundedTerms(line: string, story: string): string[] {
  const words = story.toLowerCase().replace(/[^a-z0-9+-]+/g, " ").split(/\s+/).filter(Boolean);
  const known = new Set(words);
  for (const w of words) {
    known.add(w.replace(/s$/, ""));
    for (const part of w.split("-")) if (part.length > 2) known.add(part);
  }
  const bad: string[] = [];
  for (const raw of line.toLowerCase().replace(/[^a-z0-9+-]+/g, " ").split(/\s+/)) {
    const w = raw.replace(/^\$/, "");
    if (!w || w.length <= 3 || GLUE.has(w) || GLUE.has(w.replace(/s$/, ""))) continue;
    if (known.has(w) || known.has(w.replace(/s$/, "")) || known.has(`${w}s`)) continue;
    if (/^\d/.test(w) && story.toLowerCase().includes(w.replace(/b$/, ""))) continue;
    bad.push(w);
  }
  return bad;
}

/** The buyers the story names (why.buyers). */
function namedBuyers(text: string): string[] {
  const t = text.toLowerCase();
  return rules().why.buyers.filter((b) => b.re.test(t)).map((b) => b.name);
}

function joinList(parts: string[]): string {
  if (parts.length <= 1) return parts[0] ?? "";
  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

/** A program token copied from the story, not from a fixed list of headlines. */
function extractProgram(title: string, body: string): string | undefined {
  const text = `${title} ${body}`;
  const patterns = rules().why.programs ?? [
    /\b([A-Z]{1,6}-\d+[A-Z0-9]*)\b/,
    /\b([A-Z][a-z]+-\d+)\b/,
    /\b([A-Z]{2,}(?:-[A-Z0-9]+)+)\b/,
    /\b(Type \d+)\b/,
  ];
  for (const re of patterns) {
    const hit = text.match(re)?.[1];
    if (hit && hit.length > 2) return hit;
  }
  return undefined;
}

/** The templates (or ready lines) whose conditions hold, filled in; in a group only the first one that applies. */
function applicable(list: Template[], title: string, test: string, source: string, base: Record<string, string>): string[] {
  const out: string[] = [];
  const used = new Set<string>();
  for (const t of list) {
    if (t.group && used.has(t.group)) continue;
    if (!when(t, title, test)) continue;
    const vars = { ...base };
    for (const [name, c] of Object.entries(t.captures)) vars[name] = captured(c, source);
    if (t.needs.some((n) => !vars[n])) continue;
    if (t.group) used.add(t.group);
    out.push(fill(t.text, vars));
  }
  return out;
}

/**
 * One consequence sentence from the pack's templates (why.drafts). Every slot is a span
 * copied from the story. Drafts that name something the story does not say are dropped.
 */
function composeWhy(title: string, body: string, companies: string[]): string {
  const text = `${title}. ${body}`;
  const who = actor(text, companies, title);
  const vars = {
    who,
    firm: firm(title, companies) || who,
    program: extractProgram(title, body) ?? "",
    money: moneyPhrase(text) ?? "",
    year: text.match(/\b(20\d{2})\b/)?.[1] ?? "",
    buyers: joinList(namedBuyers(text)),
  };
  const drafts = applicable(rules().why.drafts, title, text.toLowerCase(), text, vars);

  for (const draft of drafts) {
    if (ungroundedTerms(draft, text).length || isStockHedge(draft) || grammarProblem(draft)) continue;
    if (tokenOverlap(draft, title) > 0.6) continue;
    return draft;
  }
  return "";
}

function factLine(title: string, body: string, companies: string[], _ctx?: WhyContext): string {
  return composeWhy(title, body, companies);
}

function honestThin(title: string, body: string): string {
  return composeWhy(title, body, []);
}

export interface WhyContext {
  /** Next budget deadline, e.g. "Dec 11", used only when the story is about the topline. */
  deadline?: string;
  /** Programs the deadline actually puts at stake, from the calendar, not invented. */
  stakes?: string[];
}

/** A ready line for a situation the pack recognizes (why.lines), matched on the lowercased story. */
function patternLine(title: string, body: string): string {
  const t = blobOf(title, body);
  return applicable(rules().why.lines, title, t, t, {})[0] ?? "";
}

/** A word the line may use only when the story uses it too (why.forbidden). */
function allowed(line: string, story: string): boolean {
  return rules().why.forbidden.every((f) => !f.word.test(line) || f.inStory.test(story));
}

/**
 * Consequence for a buyer or builder, from this story's own facts.
 * A sector watch line is never used: a concept that is not in the story is rejected.
 */
export function storyWhy(
  title: string,
  body: string,
  _lead?: { id?: string },
  _type?: string,
  companies: string[] = [],
  ctx?: WhyContext,
): string {
  const what = cleanCopy(body || title);
  const story = `${title}. ${body}`;
  const specific = patternLine(title, body);
  const candidates: { line: string; grounded: boolean }[] = [
    { line: specific && tokenOverlap(specific, what) <= 0.6 ? specific : "", grounded: false },
    { line: factLine(title, body, companies, ctx), grounded: true },
  ];
  for (const candidate of candidates) {
    const out = cleanCopy(candidate.line);
    if (!out || tokenOverlap(out, what) > 0.6 || !allowed(out, story)) continue;
    if (/the watch item is/i.test(out) || isStockHedge(out) || restatesSummaryNumbers(out, what) || grammarProblem(out)) continue;
    if (copiesBodySentence(out, body) || copiesBodySentence(out, title)) continue;
    if (candidate.grounded && ungroundedTerms(out, story).length) continue;
    if (candidate.grounded && tokenOverlap(out, title) > 0.6) continue;
    return out;
  }
  return "";
}

function normLine(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Identical lines are too generic to keep. Both copies are cleared, and the headline is not pasted on. */
export function uniqueWhys<T extends { title: string; why: string }>(items: T[]): void {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    if (!item.why.trim()) continue;
    const key = normLine(item.why);
    const list = groups.get(key) ?? [];
    list.push(item);
    groups.set(key, list);
  }
  for (const list of groups.values()) {
    if (list.length > 1) for (const item of list) item.why = "";
  }
}

/**
 * One Groq call for the day's lines, only when GROQ_API_KEY is set.
 * A line that copies the summary is discarded and the rule-based line stays.
 * The daily job and CI have no key, so they keep the rule-based lines.
 */
export async function polishWhys(items: { id: string; title: string; body: string; why: string; sector?: string }[]): Promise<void> {
  // FAST_FIRST_BUILD: a new subject's first build keeps the plain lines; the next refresh polishes them.
  if (process.env.FAST_FIRST_BUILD || (!process.env.GROQ_API_KEY && !process.env.XAI_API_KEY) || !items.length) return;
  try {
    const { PROVIDERS, chat } = await import("./llm.ts");
    const res = await chat(process.env.XAI_API_KEY ? PROVIDERS.xai() : PROVIDERS.groq(), {
      temperature: 0.2,
      json: true,
      messages: [
        { role: "system", content: `Write one so-what sentence per story for ${rules().why.audience}: who buys, what changes, who benefits. Do not paraphrase the lede. Return JSON {"lines":[{"id":"...","why":"..."}]}.` },
        { role: "user", content: JSON.stringify(items.map((i) => ({ id: i.id, title: i.title, sector: i.sector, body: i.body.slice(0, 420) }))) },
      ],
    });
    const parsed = JSON.parse(res.content) as { lines?: { id: string; why: string }[] };
    for (const row of parsed.lines ?? []) {
      const item = items.find((i) => i.id === row.id);
      const why = cleanCopy(row.why ?? "");
      if (item && why && tokenOverlap(why, item.body) <= 0.6) item.why = why;
    }
  } catch (err) {
    console.warn(`Why-line model skipped: ${err instanceof Error ? err.message : err}`);
  }
}
