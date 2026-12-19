/**
 * The pack's sorting and writing rules (topic.yaml: sectors, story types, brief, why), compiled
 * once. The brief, why-line and classify modules read them from here, so they hold no subject's
 * words of their own. Until a pack is loaded (useTopic), every list is empty.
 */
import { compileRule, toRegExp, type Matcher, type Topic } from "./topic.ts";

export type Test = (title: string, text: string) => boolean;

export interface SectorSpec {
  id: string;
  name: string;
  priority: number;
  rules: { re: RegExp; title: number; body: number }[];
  short?: string;
  shortAlt?: { re: RegExp; label: string };
  soWhat: string;
}

interface Capture { re: RegExp; nth: number }
export interface Template { all: Test[]; none: Test[]; needs: string[]; group?: string; captures: Record<string, Capture>; text: string }

export interface Rules {
  sectors: SectorSpec[];
  types: [string, RegExp][];
  typeFrom: "text" | "title";
  defaultType: string;
  weights: Record<string, number>;
  noise: RegExp | null;
  stories: number;
  brief: {
    titleFrom: "fixed" | "lead";
    title: string;
    properNouns: Set<string>;
    titleFixes: { re: RegExp; replace: string }[];
    furniture: RegExp;
    filler: Test[];
    adjust: { points: number; all: Test[]; none: Test[] }[];
    events: { key: string; all: Test[]; none: Test[]; episode?: RegExp }[];
    sameDay: RegExp[];
    gists: { all: Test[]; none: Test[]; text: string }[];
    videos?: { topic?: string; names: string[]; ignore: Set<string> };
  };
  why: {
    fallback: "sector" | "none";
    audience: string;
    copyFixes: { re: RegExp; replace: string }[];
    actors: { re: RegExp; name: string }[];
    buyers: { re: RegExp; name: string }[];
    programs?: RegExp[];
    forbidden: { word: RegExp; inStory: RegExp }[];
    lines: Template[];
    drafts: Template[];
  };
}

function matcher(m: Matcher, where: string): Test {
  if (typeof m === "string") {
    const re = toRegExp(m, where);
    return (_title, text) => re.test(text);
  }
  const re = toRegExp(m.pattern, where, m.caseSensitive);
  return m.where === "title" ? (title) => re.test(title) : (_title, text) => re.test(text);
}

const tests = (list: Matcher[], where: string) => list.map((m) => matcher(m, where));

function template(t: { all: Matcher[]; none: Matcher[]; needs: string[]; group?: string; captures: Record<string, string | { pattern: string; nth: number }>; text: string }, where: string): Template {
  const captures = Object.fromEntries(Object.entries(t.captures).map(([name, c]) => {
    const { pattern, nth } = typeof c === "string" ? { pattern: c, nth: 1 } : c;
    return [name, { re: toRegExp(pattern, `${where} capture ${name}`), nth }];
  }));
  return { all: tests(t.all, where), none: tests(t.none, where), needs: t.needs, group: t.group, captures, text: t.text };
}

/** True when every `all` test passes and no `none` test does. */
export const when = (w: { all: Test[]; none: Test[] }, title: string, text: string) =>
  w.all.every((f) => f(title, text)) && !w.none.some((f) => f(title, text));

/** Group 1 of the capture's nth match in the text, or "". */
export function captured(c: Capture, text: string): string {
  if (c.nth === 1) return c.re.exec(text)?.[1] ?? "";
  const re = new RegExp(c.re.source, c.re.flags.includes("g") ? c.re.flags : c.re.flags + "g");
  return [...text.matchAll(re)][c.nth - 1]?.[1] ?? "";
}

/** Fills {name} slots; a [[…]] part is dropped when any slot inside it is empty. */
export function fill(text: string, vars: Record<string, string>): string {
  const slot = /\{(\w+)\}/g;
  const optional = text.replace(/\[\[(.*?)\]\]/g, (_m, inner: string) =>
    [...inner.matchAll(slot)].every((m) => vars[m[1]]) ? inner : "");
  return optional.replace(slot, (_m, name: string) => vars[name] ?? "");
}

export function compile(topic: Topic | null): Rules {
  const b = topic?.brief;
  const w = topic?.why;
  const at = "topic/topic.yaml";
  return {
    sectors: (topic?.sectors ?? []).map((s) => ({
      id: s.id,
      name: s.name,
      priority: s.priority,
      rules: s.rules?.length
        ? s.rules.map((r, i) => ({ re: compileRule(r, `${at} sector "${s.id}" rule ${i + 1}`), title: r.title, body: r.body }))
        : [{ re: compileRule(s, `${at} sector "${s.id}"`), title: 4, body: 2 }],
      short: s.short,
      shortAlt: s.shortAlt ? { re: toRegExp(s.shortAlt.pattern, `${at} sector "${s.id}" shortAlt`), label: s.shortAlt.label } : undefined,
      soWhat: s.soWhat,
    })),
    types: (topic?.storyTypes ?? []).map((t) => [t.name, compileRule(t, `${at} story type "${t.name}"`)]),
    typeFrom: topic?.typeFrom ?? "text",
    defaultType: topic?.defaultType.name ?? "",
    weights: Object.fromEntries([...(topic?.storyTypes ?? []), ...(topic ? [topic.defaultType] : [])].map((t) => [t.name, t.weight])),
    noise: topic && (topic.noise.keywords.length || topic.noise.pattern || topic.noise.words) ? compileRule(topic.noise, `${at} noise`) : null,
    stories: b?.stories ?? 5,
    brief: {
      titleFrom: b?.titleFrom ?? "fixed",
      title: b?.title ?? "",
      properNouns: new Set((b?.properNouns ?? []).map((p) => p.toLowerCase())),
      titleFixes: (b?.titleFixes ?? []).map((f) => ({ re: new RegExp(f.pattern, "gi"), replace: f.replace })),
      furniture: toRegExp(`\\b(${b?.furniture ?? "full episode|headlines"})\\b.*$`, `${at} brief.furniture`),
      filler: tests(b?.filler ?? [], `${at} brief.filler`),
      adjust: (b?.adjust ?? []).map((a) => ({ points: a.points, all: tests(a.all, `${at} brief.adjust`), none: tests(a.none, `${at} brief.adjust`) })),
      events: (b?.events ?? []).map((e) => ({
        key: e.key, all: tests(e.all, `${at} brief.events`), none: tests(e.none, `${at} brief.events`),
        episode: e.episode ? toRegExp(e.episode, `${at} brief.events`) : undefined,
      })),
      sameDay: (b?.sameDay ?? []).map((p) => toRegExp(p, `${at} brief.sameDay`)),
      gists: (b?.gists ?? []).map((g) => ({ all: tests(g.all, `${at} brief.gists`), none: tests(g.none, `${at} brief.gists`), text: g.text })),
      videos: b?.videos ? { topic: b.videos.topic, names: b.videos.names.map((n) => n.toLowerCase()), ignore: new Set(b.videos.ignore.map((n) => n.toLowerCase())) } : undefined,
    },
    why: {
      fallback: w?.fallback ?? "sector",
      audience: w?.audience || topic?.audience || "the reader",
      copyFixes: (w?.copyFixes ?? []).map((f) => ({ re: new RegExp(f.pattern, "gi"), replace: f.replace })),
      actors: (w?.actors ?? []).map((a) => ({ re: toRegExp(a.pattern, `${at} why.actors`), name: a.name })),
      buyers: (w?.buyers ?? []).map((a) => ({ re: toRegExp(a.pattern, `${at} why.buyers`), name: a.name })),
      programs: w?.programs?.map((p) => toRegExp(p, `${at} why.programs`, true)),
      forbidden: (w?.forbidden ?? []).map((f) => ({ word: toRegExp(f.word, `${at} why.forbidden`), inStory: toRegExp(f.inStory, `${at} why.forbidden`) })),
      lines: (w?.lines ?? []).map((l, i) => template(l, `${at} why.lines ${i + 1}`)),
      drafts: (w?.drafts ?? []).map((d, i) => template(d, `${at} why.drafts ${i + 1}`)),
    },
  };
}

let current = compile(null);

/** Loads a pack's rules for every module that sorts, ranks or writes stories. */
export function useTopic(topic: Topic): void {
  current = compile(topic);
}

export const rules = (): Rules => current;
