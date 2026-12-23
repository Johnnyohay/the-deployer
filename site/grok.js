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
        updates: (all?.updates || []).slice(-400),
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

  /* ---------- Answers on the page (the hub's relay answers; "Open in Grok" stays as an option) ---------- */
  let relayP;
  const relay = () => (relayP ??= fetch("api/v1/config.json", { cache: "no-cache" }).then((r) => r.json()).then((c) => c?.hub?.relay || "").catch(() => ""));
  const words = (t) => String(t || "").toLowerCase().match(/[a-z0-9]{4,}/g) || [];
  // The stories most related to the question: shared words, newer first.
  function pick(c, q, n = 12, first) {
    const want = new Set(words(q));
    const scored = c.updates.map((u, i) => {
      const w = words(`${u.title} ${u.body || ""}`);
      let hit = 0; for (const x of new Set(w)) if (want.has(x)) hit++;
      return { u, score: hit * 3 + i / c.updates.length };
    }).sort((a, b) => b.score - a.score).slice(0, n).map(({ u }) => ({ title: u.title, summary: u.why || u.body, source: u.src?.t, date: u.d, link: u.src?.u }));
    return first ? [first, ...scored.filter((x) => x.title !== first.title)].slice(0, n) : scored;
  }
  const ctxText = (c) => `${c.goal ? `Reader's goal: ${c.goal}. ` : ""}${c.themes.length ? `Themes: ${c.themes.map((t) => t.name + (t.state ? ` (${cut(t.state, 140)})` : "")).join("; ")}. ` : ""}${c.brief ? `Today's brief (${c.brief.date}): ${c.brief.items.join(" | ")}.` : ""}`;
  /* What each action asks, in the reader's words (shown in the panel), plus searches for fresh news. */
  function question(kind, c, arg) {
    const brief = c.brief?.date || "this morning";
    switch (kind) {
      case "since": return { label: "What's new since this brief?", q: `What is the latest news on this subject that my brief of ${brief} doesn't have yet? Up to 5 bullets: what happened, why it matters.`, search: [c.domain || c.name, ...c.themes.slice(0, 2).map((t) => t.name)].filter(Boolean) };
      case "follow": return { label: "Who should I follow?", q: "Which publications, newsletters, YouTube channels and experts are worth following to learn this subject? Group them, one line on why each. Only name ones you are sure exist; say which come from the sources above." };
      case "prep": return { label: "Prep me for a conversation", q: "Prep me for a conversation about this subject this week: 5 talking points with recent facts from the sources, 3 questions they may ask me with short answers, and 2 smart questions I can ask." };
      case "debate": return { label: `Debate: ${arg.name}`, q: `Theme: ${arg.name}.${arg.state ? ` Current view: ${cut(arg.state, 300)}` : ""} Argue the strongest case against this view, with evidence from the sources. Then 2 lines on what would change your mind.` };
      case "story": return { label: cut(arg.h, 90), q: `Story: "${arg.h}"${arg.what ? ` (${cut(arg.what, 300)})` : ""}. What's the context, what do other outlets add, and why does it matter? Is it overhyped?`, search: [cut(arg.h, 110)], first: { title: arg.h, summary: arg.what, source: arg.src, date: arg.date } };
      case "quiz": return { label: `Quiz me: ${arg.title}`, q: `Quiz me on the lesson "${arg.title}" (${cut(arg.goal, 160)})${arg.terms?.length ? `, key terms: ${arg.terms.slice(0, 8).join(", ")}` : ""}. Ask ONE question at a time, wait for my answer, correct me briefly, then ask the next. 5 questions, getting harder. Start with question 1 only.` };
      case "explain": return { label: `Explain simply: ${arg.title}`, q: `Explain "${arg.title}" to me like I'm new to it: ${cut(arg.goal, 160)}.${arg.terms?.length ? ` Cover: ${arg.terms.slice(0, 6).join(", ")}.` : ""} One real example from the sources and one analogy.` };
      default: return { label: arg || "What matters most right now?", q: arg || "What are the 3 most important things happening in this subject right now, and why do they matter for me?" };
    }
  }
  const md = (t, sources) => esc(t)
    .replace(/\*\*(.+?)\*\*/g, "<b>$1</b>")
    .replace(/\[(\d+(?:\s*,\s*\d+)*)\]/g, (m, list) => list.split(/\s*,\s*/).map((n) => { const x = sources[+n - 1]; return x ? `<a class="gp-cite" href="${esc(x.link || "#")}" target="_blank" rel="noopener" title="${esc(x.title)}">${n}</a>` : ""; }).join(""))
    .split(/\n+/).map((l) => /^\s*[-•*]\s+/.test(l) ? `<li>${l.replace(/^\s*[-•*]\s+/, "")}</li>` : `<p>${l}</p>`).join("")
    .replace(/(<li>.*?<\/li>)+/g, (m) => `<ul>${m}</ul>`);

  let panel;
  async function run(kind, arg) {
    if (kind === "task") return showTask();
    panel?.remove();
    panel = document.createElement("aside");
    panel.className = "gp";
    panel.setAttribute("aria-label", "Answers");
    panel.innerHTML = `<header><b>${X} Ask</b><span>${esc(document.querySelector(".tbar .brand")?.lastChild?.textContent || "")}</span><button class="gp-x" aria-label="Close">✕</button></header>
      <div class="gp-log"></div>
      <form class="gp-f"><input name="q" placeholder="Ask a follow-up…" autocomplete="off"><button aria-label="Send">↑</button></form>
      <div class="gp-foot"><span class="gp-by"></span><a class="gp-grok" href="#">Open in Grok ↗</a></div>`;
    document.body.appendChild(panel);
    requestAnimationFrame(() => panel.classList.add("on"));
    const log = panel.querySelector(".gp-log"), history = [];
    log.innerHTML = `<div class="gp-a gp-wait"><i></i><i></i><i></i><span>Opening…</span></div>`;
    const me = panel, close = () => { me.classList.remove("on"); setTimeout(() => me.remove(), 250); };
    me.querySelector(".gp-x").onclick = close;
    const c = await context(), Q = question(kind, c, arg);
    log.innerHTML = "";
    panel.querySelector(".gp-grok").onclick = (e) => { e.preventDefault(); open(P[kind] ? P[kind](c, arg) : P.ask(c, history.at(-2)?.content || Q.q)); };
    async function ask(label, q, extra = {}) {
      log.insertAdjacentHTML("beforeend", `<div class="gp-q">${esc(label)}</div><div class="gp-a gp-wait"><i></i><i></i><i></i><span>Reading ${extra.search ? "the latest news and " : ""}this subject's stories…</span></div>`);
      log.scrollTop = log.scrollHeight;
      const box = log.lastElementChild, t0 = performance.now();
      let out;
      try {
        const url = await relay();
        if (!url) throw new Error("This hub has no relay, so answers open in Grok.");
        const r = await fetch(url.replace(/\/$/, "") + "/ask", { method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(45000),
          body: JSON.stringify({ kind, q, search: extra.search, subject: { name: c.name, domain: c.domain, goal: c.goal }, context: ctxText(c), stories: pick(c, `${q} ${label}`, 12, extra.first), history }) });
        out = await r.json();
        if (r.status === 429) throw new Error(out.error || "Too many questions at once. Try again in a minute.");
        if (out.off || out.failed) throw new Error(out.reason || out.failed || "Answers are off right now.");
      } catch (err) {
        box.className = "gp-a gp-err";
        box.innerHTML = `<p>${esc(err.name === "TimeoutError" ? "That took too long." : err.message)} You can still <a href="#" class="gp-alt">open it in Grok ↗</a>.</p>`;
        box.querySelector(".gp-alt").onclick = (e) => { e.preventDefault(); open(P.ask(c, q)); };
        return;
      }
      out.answer = out.answer.replace(/\s*[\[(]NEW[\])]/g, "").replace(/\bNEW:\s*/g, "");
      history.push({ role: "user", content: q }, { role: "assistant", content: out.answer });
      const src = out.sources || [];
      const used = [...new Set([...out.answer.matchAll(/\[(\d+(?:\s*,\s*\d+)*)\]/g)].flatMap((m) => m[1].split(/\s*,\s*/).map(Number)))].filter((n) => src[n - 1]);
      box.className = "gp-a";
      box.innerHTML = md(out.answer, src) + (used.length ? `<div class="gp-src"><small>Sources</small>${used.map((n) => { const x = src[n - 1]; return `<a href="${esc(x.link || "#")}" target="_blank" rel="noopener"><span>${n}</span>${esc(cut(x.title, 90))}<em>${esc(x.source || "")}${x.date ? " · " + esc(x.date) : ""}${x.fresh ? " · new" : ""}</em></a>`; }).join("")}</div>` : "");
      panel.querySelector(".gp-by").textContent = `Answered by ${out.by} in ${((performance.now() - t0) / 1000).toFixed(1)} s`;
      log.scrollTop = box.offsetTop - 12;
    }
    panel.querySelector(".gp-f").onsubmit = (e) => {
      e.preventDefault();
      const inp = e.target.q, q = inp.value.trim();
      if (!q) return;
      inp.value = "";
      ask(q, q);
    };
    ask(Q.label, Q.q, { search: Q.search, first: Q.first });
    setTimeout(() => panel.querySelector(".gp-f input").focus({ preventScroll: true }), 300);
  }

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
    d.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { d.remove(); run("debate", c.themes[+b.dataset.i]); }));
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
.grok-fab.g-on .grok-menu{display:block}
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
.grok-list button:hover{background:#f3f3f3}
.gp{position:fixed;top:12px;right:12px;bottom:12px;width:min(440px,calc(100vw - 24px));z-index:90;display:flex;flex-direction:column;background:#fff;color:#0B0F17;border:1px solid #E5E7EB;border-radius:18px;box-shadow:0 24px 60px rgba(11,15,23,.18);font:14.5px/1.55 Inter,system-ui,sans-serif;transform:translateX(24px);opacity:0;transition:transform .25s ease,opacity .25s ease}
.gp.on{transform:none;opacity:1}
.gp header{display:flex;align-items:center;gap:10px;padding:14px 16px;border-bottom:1px solid #EEF0F3}
.gp header b{display:flex;gap:7px;align-items:center;font-weight:650}.gp header span{color:#6B7280;font-size:13px;flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.gp-x{border:0;background:#F3F4F6;width:30px;height:30px;border-radius:50%;cursor:pointer;color:#374151}.gp-x:hover{background:#E5E7EB}
.gp-log{flex:1;overflow:auto;padding:14px 16px;display:flex;flex-direction:column;gap:10px}
.gp-q{align-self:flex-end;max-width:85%;background:#0B0F17;color:#fff;padding:9px 13px;border-radius:14px 14px 4px 14px;font-weight:500}
.gp-a{background:#F7F8FA;border:1px solid #EEF0F3;padding:12px 14px;border-radius:14px 14px 14px 4px;animation:gpIn .3s ease}
.gp-a p{margin:0 0 8px}.gp-a p:last-child{margin:0}.gp-a ul{margin:4px 0 8px;padding-left:18px}.gp-a li{margin:4px 0}
.gp-cite{display:inline-grid;place-items:center;min-width:17px;height:17px;margin:0 1px;padding:0 4px;border-radius:9px;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:600;text-decoration:none;vertical-align:2px}
.gp-cite:hover{background:#2563EB;color:#fff}
.gp-src{margin-top:10px;padding-top:10px;border-top:1px solid #E5E7EB;display:grid;gap:6px}.gp-src small{color:#6B7280;font-weight:600;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em}
.gp-src a{display:grid;grid-template-columns:20px 1fr;column-gap:8px;color:#111827;text-decoration:none;font-size:13px;line-height:1.35}
.gp-src a span{grid-row:span 2;display:grid;place-items:center;width:20px;height:20px;border-radius:50%;background:#DBEAFE;color:#1D4ED8;font-size:11px;font-weight:600}
.gp-src a em{font-style:normal;color:#6B7280;font-size:12px}.gp-src a:hover{color:#2563EB}
.gp-wait{display:flex;align-items:center;gap:5px;color:#6B7280;font-size:13px}.gp-wait span{margin-left:6px}
.gp-wait i{width:7px;height:7px;border-radius:50%;background:#2563EB;animation:gpDot 1s infinite ease-in-out}.gp-wait i:nth-child(2){animation-delay:.15s}.gp-wait i:nth-child(3){animation-delay:.3s}
.gp-err{background:#FEF2F2;border-color:#FECACA}.gp-err a{color:#B91C1C}
.gp-f{display:flex;gap:8px;padding:12px 16px 6px;border-top:1px solid #EEF0F3}
.gp-f input{flex:1;padding:11px 14px;border:1px solid #E5E7EB;border-radius:12px;font:inherit;outline:none}.gp-f input:focus{border-color:#2563EB;box-shadow:0 0 0 3px #DBEAFE}
.gp-f button{width:42px;border:0;border-radius:12px;background:#2563EB;color:#fff;font-size:17px;cursor:pointer}.gp-f button:hover{background:#1D4ED8}
.gp-foot{display:flex;justify-content:space-between;gap:8px;padding:4px 16px 12px;font-size:12px;color:#9CA3AF}.gp-foot a{color:#6B7280}.gp-foot a:hover{color:#0B0F17}
@keyframes gpDot{0%,80%,100%{transform:scale(.5);opacity:.4}40%{transform:scale(1);opacity:1}}
@keyframes gpIn{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}
@media (max-width:600px){.gp{top:auto;height:82vh;right:8px;left:8px;bottom:8px;width:auto}}`;
    document.head.appendChild(s);
  }
  const X = `<svg width="15" height="15" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M3 3h4.6l4.6 6.4L17.6 3H21l-7.1 8.3L21.4 21h-4.6l-5-6.9L5.7 21H2.3l7.6-8.8z"/></svg>`;
  function menu() {
    styles();
    const items = [
      ["ask", "Ask about this subject", "What matters most right now, with sources"],
      ["since", "What's new since this brief?", "A live news search, summed up"],
      ["follow", "Who should I follow?", "X accounts, newsletters and channels for this subject"],
      ["prep", "Prep me for a conversation", "Talking points, likely questions, recent numbers"],
      ["debate", "Debate a theme", "The strongest case against one of this subject's views"],
      ["task", "Set up a daily Grok agent", "Top 3 developments every morning, on your Grok"],
    ];
    const f = document.createElement("div");
    f.className = "grok-fab";
    f.innerHTML = `<div class="grok-menu" role="menu">${items.map(([k, t, s]) => `<button role="menuitem" data-g="${k}">${t}<small>${s}</small></button>`).join("")}<div class="foot">Answers here, from this subject's news. Each answer can also open in Grok.</div></div>
      <button aria-haspopup="menu" aria-expanded="false">${X} Grok</button>`;
    document.body.appendChild(f);
    const toggle = f.querySelector(":scope>button");
    toggle.onclick = () => { const o = f.classList.toggle("g-on"); toggle.setAttribute("aria-expanded", o); };
    f.querySelectorAll("[data-g]").forEach((b) => (b.onclick = () => {
      f.classList.remove("g-on");
      const k = b.dataset.g;
      k === "task" ? showTask() : k === "debate" ? chooseTheme() : run(k);
    }));
    document.addEventListener("click", (e) => { if (!f.contains(e.target)) f.classList.remove("g-on"); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") { f.classList.remove("g-on"); document.querySelector(".grok-modal")?.remove(); document.querySelector(".gp .gp-x")?.click(); } });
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
