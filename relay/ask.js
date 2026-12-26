// Answers a subject page's questions on the page itself: the page sends the question, what the
// subject is about and its most relevant stored stories; for "what's new" and story questions the
// relay also reads fresh Bing News results. The AI answers from those, citing them as [n].
// Cloudflare Workers AI (free, no key) answers, or Grok if the relay ever gets an XAI_API_KEY.
import { CF_MODEL, parseFeed } from "./draft.js";

const cut = (s, n) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };
const LEN = { ask: 220, since: 220, follow: 220, prep: 320, debate: 260, story: 220, quiz: 160, explain: 220 };

async function bing(q, n = 8) {
  try {
    const r = await fetch(`https://www.bing.com/news/search?q=${encodeURIComponent(q)}&format=rss&setlang=en-US`, { headers: { "user-agent": "Mozilla/5.0 (compatible; TheDeployer/1.0)" }, signal: AbortSignal.timeout(5000) });
    if (!r.ok) return [];
    const xml = await r.text();
    const src = [...xml.matchAll(/<News:Source>([^<]*)<\/News:Source>/g)].map((m) => m[1]);
    return parseFeed(xml).slice(0, n).map((x, i) => ({ ...x, source: src[i] || "Bing News" }));
  } catch { return []; }
}

async function chat(env, messages, maxTokens) {
  if (env.XAI_API_KEY) {
    const res = await fetch("https://api.x.ai/v1/chat/completions", {
      method: "POST", headers: { authorization: `Bearer ${env.XAI_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ model: env.XAI_MODEL || "grok-4-1-fast-non-reasoning", temperature: 0.3, max_tokens: maxTokens, messages }),
      signal: AbortSignal.timeout(30000),
    });
    if (!res.ok) throw new Error(`Grok answered ${res.status}`);
    return { text: (await res.json()).choices?.[0]?.message?.content || "", by: "Grok" };
  }
  const out = await env.AI.run(env.CF_MODEL || CF_MODEL, { messages, max_tokens: maxTokens, temperature: 0.3 });
  return { text: typeof out?.response === "string" ? out.response : "", by: env.AI_LABEL || "Cloudflare AI (Llama 3.3)" };
}

export async function answer(env, body) {
  const kind = LEN[body.kind] ? body.kind : "ask";
  const subject = { name: cut(body.subject?.name, 80), domain: cut(body.subject?.domain, 160), goal: cut(body.subject?.goal, 240) };
  const q = cut(body.q, 1500);
  if (!q) throw new Error("Ask something.");
  // Sources: the page's own stories, plus fresh news when the question is about what's new.
  const sources = (Array.isArray(body.stories) ? body.stories : []).slice(0, 14).map((s) => ({
    title: cut(s.title, 200), link: /^https?:\/\//.test(s.link || "") ? s.link : "", source: cut(s.source, 60), date: cut(s.date, 10), summary: cut(s.summary, 260),
  })).filter((s) => s.title);
  // Up to 3 searches (the page sends the subject and its top themes), newest first.
  const searches = (Array.isArray(body.search) ? body.search : [body.search]).map((x) => cut(x, 120)).filter(Boolean).slice(0, 3);
  const fresh = kind === "since" || kind === "story"
    ? (await Promise.all(searches.map((x) => bing(x, kind === "since" ? 6 : 5)))).flat().sort((a, b) => b.date - a.date).slice(0, 12)
    : [];
  const seen = new Set(sources.map((s) => s.link));
  for (const f of fresh) if (!seen.has(f.link)) { seen.add(f.link); sources.push({ title: f.title, link: f.link, source: f.source, date: f.date ? new Date(f.date).toISOString().slice(0, 10) : "", summary: f.summary, fresh: true }); }
  const list = sources.map((s, i) => `[${i + 1}]${s.fresh ? " NEW" : ""} ${s.title} (${s.source || "news"}${s.date ? ", " + s.date : ""})${s.summary ? ": " + s.summary : ""}`).join("\n");
  const today = new Date().toISOString().slice(0, 10);
  const system = `You are the assistant on a learning page about ${subject.name}${subject.domain ? ` (${subject.domain})` : ""}.${subject.goal ? ` The reader's goal: ${subject.goal}.` : ""}
Today is ${today}. Sources marked NEW were just found in a live news search; the others are from the page. Don't write the word NEW in your answer.
Answer in plain language for a curious reader, in under ${LEN[kind]} words. Use short paragraphs or "- " bullets; **bold** at most a few key words; no headings.
Base facts on the numbered sources below and cite them like [2]. If the sources don't cover something, you may use general knowledge, but say so, and never invent numbers, quotes, dates, links or account handles. Never mention a "knowledge cutoff": the NEW sources are today's news. If you can't answer well, say what's missing. For a follow-up question, answer only it, without repeating your earlier answer.
${cut(body.context, 2500) ? `What the page knows: ${cut(body.context, 2500)}\n` : ""}Sources:\n${list || "(none)"}`;
  // Follow-ups: answer the new question; don't repeat the earlier answer.
  const history = (Array.isArray(body.history) ? body.history : []).slice(-6)
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content).map((m) => ({ role: m.role, content: cut(m.content, 1500) }));
  const { text, by } = await chat(env, [{ role: "system", content: system }, ...history, { role: "user", content: q }], Math.round(LEN[kind] * 2.2));
  if (!text.trim()) throw new Error("No answer came back.");
  return { answer: text.trim(), sources: sources.map(({ title, link, source, date, fresh }) => ({ title, link, source, date, fresh: !!fresh })), by };
}
