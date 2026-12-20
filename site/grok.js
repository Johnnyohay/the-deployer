/* Grok helpers, shared by the hub and every subject's pages.
   Each action builds a short prompt from what the page already knows and opens it in Grok
   (grok.com/?q=…), so it runs on the visitor's own Grok account: nothing is billed to the hub.
   Prompts stay small on purpose (a few hundred words at most) and ask for short answers.

   Subject pages get a "Grok" button (bottom right) with: ask with context, what's new since the
   brief, who to follow, a daily Grok task, prep for a conversation, and debate a theme.
   Pages add their own: story → "What's X saying?", lesson → "Quiz me" / "Explain simply". */
window.GROK = (() => {
  const MAX = 1800; // characters per prompt: enough context, few tokens, safe in a URL
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const cut = (s, n) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

  function open(prompt) {
    const text = cut(prompt, MAX);
    navigator.clipboard?.writeText(text).catch(() => {});
    window.open("https://grok.com/?q=" + encodeURIComponent(text), "_blank", "noopener");
  }

  /* What the subject is about, from its published data (fetched once, only when asked). */
  let ctxP;
  function context() {
    const get = (f) => fetch("api/v1/" + f, { cache: "no-cache" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    ctxP ??= Promise.all([get("all.json"), get("learn.json")]).then(([all, learn]) => {
      const p = all?.pack || {}, brief = all?.briefs?.[0];
      return {
        name: p.name || document.title, domain: p.domain || "", owner: p.tagline || "",
        themes: (all?.sectors || []).slice(0, 10).map((s) => ({ name: s.name, state: s.state, money: s.money })),
        brief: brief ? { date: brief.date, items: (brief.stories || []).slice(0, 5).map((s) => s.h) } : null,
        goal: learn?.goal || "", level: learn?.level || "",
      };
    });
    return ctxP;
  }
  const about = (c) => `Subject: ${c.name}${c.domain ? ` (${c.domain})` : ""}.` + (c.goal ? ` My goal: ${cut(c.goal, 200)}${c.level ? ` (${c.level})` : ""}.` : "");
  const themes = (c) => c.themes.length ? ` Themes I follow: ${c.themes.map((t) => t.name).join(", ")}.` : "";
  const headlines = (c) => c.brief ? ` My brief of ${c.brief.date}: ${c.brief.items.map((h) => cut(h, 110)).join(" | ")}.` : "";

  /* The prompts, one per action. Short instructions, explicit length limits. */
  const P = {
    ask: (c, q) => `${about(c)}${themes(c)}${headlines(c)}\n\n${q || "Using live news and X, what are the 3 most important things happening in this subject right now, and why do they matter for my goal?"}\nAnswer in under 200 words, plainly, with sources.`,
    since: (c) => `${about(c)}${headlines(c)}\n\nWhat important news broke on this subject AFTER ${c.brief?.date || "this morning"} that my brief doesn't have? Check X and the web. Up to 5 bullets: what happened, why it matters, link. Say so if nothing important happened.`,
    follow: (c, what) => `${what ? `I want to follow and learn about: ${cut(what, 400)}.` : about(c) + themes(c)}\n\nWho is worth following on X for this, and which newsletters, sites with RSS feeds, and YouTube channels are best? Prefer active, expert, primary sources over aggregators. Give 8 X accounts (handle + one line why) and up to 6 other sources (name + URL). No filler.`,
    task: (c) => `Every morning, check X and the web for the most important new developments on: ${c.name}${c.domain ? ` (${c.domain})` : ""}.${themes(c)}${c.goal ? ` I care because: ${cut(c.goal, 160)}.` : ""} Send me the top 3: one line each on what happened and why it matters, with a link. Skip anything minor or repeated from yesterday.`,
    prep: (c) => `${about(c)}${themes(c)}${headlines(c)}\n\nPrep me for a conversation (interview or meeting) about this subject this week: 5 talking points with recent facts or numbers, 3 questions they may ask me with strong short answers, and 2 smart questions I can ask. Under 300 words. Check X and news for anything from the last few days.`,
    debate: (c, t) => `${about(c)}\nTheme: ${t.name}.${t.state ? ` Current view: ${cut(t.state, 300)}` : ""}${t.money ? ` Winners and losers: ${cut(t.money, 200)}` : ""}\n\nArgue the strongest case AGAINST this view, using evidence and what credible people on X are saying. Then tell me in 2 lines what would change your mind. Under 250 words.`,
    story: (c, s) => `Story: "${cut(s.h, 200)}"${s.src ? ` (${s.src}, ${s.date || ""})` : ""}.${s.what ? ` Summary: ${cut(s.what, 300)}` : ""}\nContext: I follow ${c.name}.\n\nWhat are credible people on X saying about this? Give the main reactions and disagreements, anything insiders add that the article doesn't, and whether it's being overhyped. 5 bullets max, with handles.`,
    quiz: (c, m) => `${about(c)}\nLesson: ${m.title}. Goal: ${cut(m.goal, 160)}.${m.terms?.length ? ` Key terms: ${m.terms.slice(0, 8).join(", ")}.` : ""}${m.lesson ? ` Lesson text: ${cut(m.lesson, 700)}` : ""}\n\nQuiz me: ask ONE question at a time (mix recall and "explain why"), wait for my answer, correct me briefly, then the next. 5 questions, getting harder. Start now with question 1.`,
    explain: (c, m) => `${about(c)}\nExplain "${m.title}" to me like I'm new to it: ${cut(m.goal, 160)}.${m.terms?.length ? ` Cover: ${m.terms.slice(0, 6).join(", ")}.` : ""} Use one concrete real-world example from this year and one analogy. Under 200 words.`,
  };

  async function run(kind, arg) { open(P[kind](await context(), arg)); }

  /* The daily task can't be created by a link: show its text with Copy and the steps. */
  async function showTask() {
    const text = P.task(await context());
    const d = document.createElement("div");
    d.className = "grok-modal";
    d.innerHTML = `<div class="grok-card" role="dialog" aria-modal="true" aria-label="Daily Grok task">
      <b>A daily Grok agent for this subject</b>
      <p>Grok runs it every morning on your account and sends you the top 3 developments.</p>
      <ol><li>Copy the instructions below.</li><li>In Grok, open <b>Tasks</b> → <b>New task</b>, paste them, and set it to <b>daily</b>.</li></ol>
      <textarea readonly>${esc(text)}</textarea>
      <div class="grok-row"><button class="g-copy">Copy and open Grok</button><button class="g-close">Close</button></div></div>`;
    document.body.appendChild(d);
    d.querySelector(".g-copy").onclick = () => { navigator.clipboard?.writeText(text).catch(() => {}); window.open("https://grok.com/", "_blank", "noopener"); d.querySelector(".g-copy").textContent = "Copied ✓"; };
    d.querySelector(".g-close").onclick = () => d.remove();
    d.onclick = (e) => { if (e.target === d) d.remove(); };
  }

  async function chooseTheme() {
    const c = await context();
    if (!c.themes.length) return run("debate", { name: c.name });
    const d = document.createElement("div");
    d.className = "grok-modal";
    d.innerHTML = `<div class="grok-card" role="dialog" aria-modal="true" aria-label="Debate a theme"><b>Which view should Grok argue against?</b>
      <div class="grok-list">${c.themes.map((t, i) => `<button data-i="${i}">${esc(t.name)}</button>`).join("")}</div>
      <div class="grok-row"><button class="g-close">Close</button></div></div>`;
    document.body.appendChild(d);
    d.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { d.remove(); open(P.debate(c, c.themes[+b.dataset.i])); }));
    d.querySelector(".g-close").onclick = () => d.remove();
    d.onclick = (e) => { if (e.target === d) d.remove(); };
  }

  /* Styles and the floating menu (subject pages only). */
  function styles() {
    if (document.getElementById("grok-css")) return;
    const s = document.createElement("style");
    s.id = "grok-css";
    s.textContent = `.grok-fab{position:fixed;right:18px;bottom:18px;z-index:60;font:600 14px/1 Inter,system-ui,sans-serif}
.grok-fab>button{display:flex;gap:8px;align-items:center;padding:12px 16px;border-radius:999px;border:0;background:#111;color:#fff;cursor:pointer;box-shadow:0 6px 20px rgba(0,0,0,.25)}
.grok-fab>button:hover{background:#2a2a2a}
.grok-menu{position:absolute;right:0;bottom:52px;width:290px;background:#fff;color:#111;border:1px solid #e5e5e5;border-radius:14px;box-shadow:0 12px 36px rgba(0,0,0,.18);padding:6px;display:none}
.grok-fab.open .grok-menu{display:block}
.grok-menu button,.grok-btn{display:block;width:100%;text-align:left;padding:10px 12px;border:0;background:none;border-radius:10px;cursor:pointer;font:500 14px/1.3 Inter,system-ui,sans-serif;color:inherit}
.grok-menu button:hover{background:#f3f3f3}
.grok-menu small{display:block;color:#666;font-weight:400;font-size:12.5px;margin-top:2px}
.grok-menu .foot{padding:8px 12px 6px;color:#888;font-size:11.5px;font-weight:400;border-top:1px solid #eee;margin-top:4px}
.grok-btn{display:inline-flex;width:auto;gap:6px;align-items:center;margin:6px 6px 0 0;padding:8px 12px;border:1px solid #d6d6d6;background:#fff;color:#111;font-size:13.5px}
.grok-btn:hover{background:#111;color:#fff;border-color:#111}
.grok-modal{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.4);display:grid;place-items:center;padding:16px}
.grok-card{background:#fff;color:#111;border-radius:16px;max-width:520px;width:100%;padding:20px;font:15px/1.5 Inter,system-ui,sans-serif;box-shadow:0 20px 60px rgba(0,0,0,.3)}
.grok-card p,.grok-card ol{margin:8px 0;color:#444}
.grok-card textarea{width:100%;min-height:120px;margin:8px 0;padding:10px;border:1px solid #ddd;border-radius:10px;font:13px/1.45 ui-monospace,monospace;resize:vertical}
.grok-row{display:flex;gap:8px;justify-content:flex-end;margin-top:8px}
.grok-row button,.grok-list button{padding:9px 14px;border-radius:10px;border:1px solid #ddd;background:#fff;cursor:pointer;font:500 14px Inter,system-ui,sans-serif}
.grok-row .g-copy{background:#111;color:#fff;border-color:#111}
.grok-list{display:grid;gap:6px;margin:10px 0;max-height:50vh;overflow:auto}.grok-list button{text-align:left}
.grok-list button:hover{background:#f3f3f3}`;
    document.head.appendChild(s);
  }
  const X = `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 3h4.6l4.6 6.4L17.6 3H21l-7.1 8.3L21.4 21h-4.6l-5-6.9L5.7 21H2.3l7.6-8.8z"/></svg>`;
  function menu() {
    styles();
    const items = [
      ["ask", "Ask Grok about this subject", "With your themes, brief and goal already filled in"],
      ["since", "What's new since this brief?", "News and X posts after this morning's run"],
      ["follow", "Who should I follow?", "X accounts, newsletters and channels for this subject"],
      ["prep", "Prep me for a conversation", "Talking points, likely questions, recent numbers"],
      ["debate", "Debate a theme", "Grok argues against one of this subject's views"],
      ["task", "Set up a daily Grok agent", "Top 3 developments every morning, on your Grok"],
    ];
    const f = document.createElement("div");
    f.className = "grok-fab";
    f.innerHTML = `<div class="grok-menu" role="menu">${items.map(([k, t, s]) => `<button role="menuitem" data-g="${k}">${t}<small>${s}</small></button>`).join("")}<div class="foot">Opens in Grok, on your own Grok account.</div></div>
      <button aria-haspopup="menu" aria-expanded="false">${X} Grok</button>`;
    document.body.appendChild(f);
    const toggle = f.querySelector(":scope>button");
    toggle.onclick = () => { const o = f.classList.toggle("open"); toggle.setAttribute("aria-expanded", o); };
    f.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => {
      f.classList.remove("open");
      const k = b.dataset.g;
      k === "task" ? showTask() : k === "debate" ? chooseTheme() : run(k);
    }));
    document.addEventListener("click", (e) => { if (!f.contains(e.target)) f.classList.remove("open"); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { f.classList.remove("open"); document.querySelector(".grok-modal")?.remove(); } });
  }
  /* An inline button for page-specific actions (story, lesson). */
  const button = (label, attrs) => (styles(), `<button type="button" class="grok-btn" ${attrs}>${X} ${esc(label)}</button>`);

  return { open, run, context, prompts: P, menu, button, showTask, styles };
})();
// Subject pages (they have api/v1) get the menu; the hub's home page loads this only for "who to follow".
if (!document.documentElement.dataset.hub) {
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => GROK.menu());
  else GROK.menu();
}
