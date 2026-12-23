/**
 * The fast first page of a new subject, made on Cloudflare the moment it is requested:
 * Grok drafts the subject (the same three calls and prompts as the wizard, from src/draft.ts),
 * then this week's stories come from the publications' own feeds. GitHub later builds the full
 * subject from this same draft and adds the Google News searches (Google blocks Cloudflare).
 */
import { z } from "zod/v4";
import { draftTasks } from "../src/draft.ts";

const strip = (v) =>
  Array.isArray(v) ? v.map(strip) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).filter(([k]) => k !== "$schema" && k !== "$id").map(([k, x]) => [k, strip(x)])) : v;

/**
 * One AI call that must return JSON matching the zod schema (retried with its problems).
 * Grok when the relay has an xAI key; otherwise Cloudflare's own AI (Workers AI): it runs on the
 * Cloudflare account, so no key is needed, within its free daily allowance.
 */
async function grok(env, task) {
  if (!env.XAI_API_KEY) return cfAi(env, task);
  const schema = strip(z.toJSONSchema(task.schema));
  const messages = [
    { role: "system", content: `${task.system}\n\nReply with one JSON object only, matching this JSON Schema:\n${JSON.stringify(schema)}` },
    { role: "user", content: task.user },
  ];
  let structured = true, tokens = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: { authorization: `Bearer ${env.XAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        model: env.XAI_MODEL || "grok-4-1-fast-non-reasoning", temperature: 0.3, messages,
        response_format: structured ? { type: "json_schema", json_schema: { name: "answer", schema } } : { type: "json_object" },
      }),
      signal: AbortSignal.timeout(40000),
    });
    if (res.status === 400 && structured) { structured = false; continue; } // schema refused: plain JSON
    if (!res.ok) throw new Error(`Grok answered ${res.status}`);
    const out = await res.json();
    tokens += out.usage?.total_tokens || 0;
    const content = out.choices?.[0]?.message?.content || "";
    let parsed;
    try { parsed = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)); } catch { messages.push({ role: "assistant", content }, { role: "user", content: "That was not valid JSON. Reply with the JSON object only." }); continue; }
    const r = task.schema.safeParse(parsed);
    if (r.success) return { data: r.data, tokens };
    messages.push({ role: "assistant", content }, { role: "user", content: `Fix these problems and reply with the whole corrected JSON object:\n${r.error.issues.slice(0, 12).map((i) => `- ${i.path.join(".") || "(top)"}: ${i.message}`).join("\n")}` });
  }
  throw new Error("Grok's answer didn't fit");
}

export const CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
async function cfAi(env, task) {
  const schema = strip(z.toJSONSchema(task.schema));
  const messages = [
    { role: "system", content: `${task.system}\n\nReply with one JSON object only, matching this JSON Schema:\n${JSON.stringify(schema)}` },
    { role: "user", content: task.user },
  ];
  let json = true;
  for (let attempt = 0; attempt < 3; attempt++) {
    let out;
    try {
      out = await env.AI.run(env.CF_MODEL || CF_MODEL, { messages, max_tokens: 4096, temperature: 0.3, ...(json ? { response_format: { type: "json_schema", json_schema: schema } } : {}) });
    } catch (err) {
      if (json) { json = false; continue; } // JSON mode refused: ask for plain JSON
      throw err;
    }
    const content = typeof out?.response === "string" ? out.response : JSON.stringify(out?.response ?? "");
    let parsed;
    try { parsed = typeof out?.response === "object" && out.response ? out.response : JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1)); }
    catch { messages.push({ role: "assistant", content }, { role: "user", content: "That was not valid JSON. Reply with the JSON object only." }); continue; }
    const r = task.schema.safeParse(parsed);
    if (r.success) return { data: r.data, tokens: out?.usage?.total_tokens || 0 };
    messages.push({ role: "assistant", content: JSON.stringify(parsed) }, { role: "user", content: `Fix these problems and reply with the whole corrected JSON object:\n${r.error.issues.slice(0, 12).map((i) => `- ${i.path.join(".") || "(top)"}: ${i.message}`).join("\n")}` });
  }
  throw new Error("Cloudflare AI's answer didn't fit");
}

const clean = (s) => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;|&#8217;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#\d+;/g, " ").replace(/\s+/g, " ").trim();
export function parseFeed(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(item|entry)\b[\s\S]*?<\/\1>/g)) {
    const x = m[0];
    const title = clean((x.match(/<title[^>]*>([\s\S]*?)<\/title>/) || [])[1]);
    const link = clean((x.match(/<link[^>]*>([\s\S]*?)<\/link>/) || [])[1]) || (x.match(/<link[^>]*href="([^"]+)"/) || [])[1] || "";
    const date = Date.parse(clean((x.match(/<(pubDate|updated|published|dc:date)>([\s\S]*?)<\/\1>/) || [])[2])) || 0;
    const summary = clean((x.match(/<(description|summary|content)[^>]*>([\s\S]*?)<\/\1>/) || [])[2]).slice(0, 260);
    if (title && /^https?:\/\//.test(link)) out.push({ title, link, date, summary });
  }
  return out;
}
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The request as the hub's GitHub form writes it (documents aside: those go to the library). */
export function requestText(f) {
  return [
    ["What do you want to follow and learn about?", f.what],
    ["Who is it for, and what do you want from it?", f.who],
    ["What do you want to be able to do, and where are you starting from?", f.goal],
    ["A name for this subject", f.name],
    ["Sources you already read or trust", f.sources],
    ["YouTube channels you like", f.youtube],
  ].map(([q, a]) => `### ${q}\n\n${a || "_No response_"}\n`).join("\n");
}

export async function makeDraft(env, fields) {
  const t0 = Date.now();
  const t = draftTasks(requestText(fields));
  const [frame, themes, sources] = await Promise.all([grok(env, t.frame), grok(env, t.themes), grok(env, t.sources).catch(() => null)]);
  const drafted = Date.now() - t0;
  // This week's stories from the feeds Grok named (at most 14 fetches, 6 s each).
  const pubs = (sources?.data.publications || []).filter((p) => /^https:\/\//.test(p.feed || "")).slice(0, 14);
  const week = Date.now() - 7 * 864e5;
  const listsP = Promise.all(pubs.map(async (p) => {
    try {
      const r = await fetch(p.feed, { headers: { "user-agent": "Mozilla/5.0 (compatible; TheDeployer/1.0)" }, signal: AbortSignal.timeout(6000) });
      return r.ok ? parseFeed(await r.text()).map((s) => ({ ...s, source: p.name })) : [];
    } catch { return []; }
  }));
  // A Bing News search per theme (Google News blocks Cloudflare; Bing answers it), so every
  // theme has stories even when the publications' feeds are wrong or quiet.
  // Bing answers plain searches well and OR searches badly: two plain ones per theme (its name and
  // its first keyword), at most 20 searches, so the first page stays under Cloudflare's 50 calls.
  const searches = themes.data.sectors.slice(0, 12).flatMap((sec, i) => [[sec.name, i], ...(i < 8 && sec.keywords[0] ? [[sec.keywords[0], i]] : [])]).slice(0, 20);
  const bingP = Promise.all(searches.map(async ([q, i]) => {
    try {
      const r = await fetch(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=en-US`, { headers: { "user-agent": "Mozilla/5.0 (compatible; TheDeployer/1.0)" }, signal: AbortSignal.timeout(6000) });
      if (!r.ok) return [];
      const xml = await r.text();
      const src = [...xml.matchAll(/<item>[\s\S]*?<\/item>/g)].map((m) => clean((m[0].match(/<News:Source>([\s\S]*?)<\/News:Source>/i) || [])[1]));
      return parseFeed(xml).map((x, n) => ({ ...x, source: src[n] || "Bing News", hint: i }));
    } catch { return []; }
  }));
  const [own, bing] = await Promise.all([listsP, bingP]);
  const lists = [...own, ...bing];
  const rules = themes.data.sectors.map((s) => new RegExp(`\\b(${s.keywords.map(esc).join("|")})(s|es)?\\b`, "i"));
  const seen = new Set(), stories = [];
  for (const s of lists.flat().filter((s) => !s.date || s.date >= week).sort((a, b) => b.date - a.date)) {
    const key = s.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    const m = rules.findIndex((r) => r.test(`${s.title} ${s.summary}`));
    const th = s.hint ?? m; // a Bing story belongs to the theme it was searched for
    stories.push({ ...s, theme: th });
  }
  const counts = themes.data.sectors.map((_, i) => stories.filter((s) => s.theme === i).length);
  // The page shows on-subject stories first; untagged ones only fill a thin week.
  const shown = [...stories.filter((s) => s.theme >= 0), ...stories.filter((s) => s.theme < 0)].slice(0, 40);
  return {
    at: Date.now(), ms: Date.now() - t0, draftMs: drafted, tokens: frame.tokens + themes.tokens + (sources?.tokens || 0),
    frame: frame.data, themes: themes.data, sourcesDraft: sources?.data || null,
    preview: {
      name: fields.name || frame.data.name, tagline: frame.data.tagline, domain: frame.data.domain, audience: frame.data.audience,
      themes: themes.data.sectors.map((s, i) => ({ name: s.name, soWhat: s.soWhat, count: counts[i] })),
      feeds: pubs.length + searches.length, feedsAnswered: lists.filter((l) => l.length).length, storiesWeek: stories.length,
      stories: shown.map(({ title, link, date, summary, source, theme }) => ({ title, link, date, summary, source, theme })),
    },
  };
}
