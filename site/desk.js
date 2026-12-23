/* Shared by the site's pages: reads the site settings (topic/*.yaml, published as
   api/v1/config.json) and draws the tab switcher. Pages work with built-in defaults
   when the settings can't load. */
window.DESK = window.ANU = (() => {
  // This build's version (from desk.js?v=…). Tab links carry it, so after a publish a click loads
  // the new page instead of one the browser kept (GitHub Pages lets browsers keep pages 10 minutes).
  const VER = (() => { try { return new URL(document.currentScript.src).searchParams.get("v") || ""; } catch { return ""; } })();
  const withV = (href) => {
    if (!VER || !href || /^(https?:|mailto:|#)/.test(href)) return href;
    const [p, h] = href.split("#");
    return `${p || "./"}${p.includes("?") ? "&" : "?"}v=${VER}${h ? "#" + h : ""}`;
  };
  const FALLBACK = {
    desks: [
      { id: "news", label: "Today", page: "./", enabled: true },
      { id: "docs", label: "Docs", page: "docs.html", enabled: true },
    ],
    flags: {},
  };
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  let cached;
  async function config() {
    cached ??= fetch("api/v1/config.json", { cache: "no-cache" })
      .then((r) => (r.ok ? r.json() : FALLBACK))
      .catch(() => FALLBACK);
    return cached;
  }
  /** A flag is on unless the config sets it to false. */
  const flag = (cfg, name) => cfg.flags?.[name] !== false;
  function renderDesks(el, cfg, current) {
    el.innerHTML =
      (cfg.desks || FALLBACK.desks)
        .filter((d) => d.enabled !== false)
        .map((d) => `<a href="${esc(d.page)}"${d.id === current ? ' aria-current="page"' : ""}>${esc(d.label)}</a>`)
        .join("") + `<a class="ask" href="app/">Ask ${esc(cfg.site?.name || "")} →</a>`;
  }
  // One top bar on every page: back to the hub, the subject, marked tabs (extra ones in a
  // "More" dropdown), and Ask. The pages' own older navs are hidden by theme.css.
  function topBar(cfg) {
    if (document.querySelector(".tbar")) return;
    const file = location.pathname.split("/").pop() || "./";
    const desks = (cfg.desks || FALLBACK.desks).filter((d) => d.enabled !== false);
    const base = (pg) => (pg || "").split("#")[0] || "./";
    const home = (f) => f === "./" || f === "index.html";
    const same = (d) => base(d.page) === file || home(file) && home(base(d.page));
    // Two tabs can open the same page (e.g. desk.html and desk.html#sectors): the hash picks one.
    const curDesk = desks.find((d) => same(d) && location.hash && d.page.endsWith(location.hash)) || desks.find((d) => same(d) && !d.page.includes("#")) || desks.find(same);
    let curNow = curDesk;
    const isCur = (d) => d === curNow;
    const SHOW = 4, main = desks.slice(0, SHOW), rest = desks.slice(SHOW);
    const a = (d) => `<a href="${esc(withV(d.page))}"${isCur(d) ? ' aria-current="page"' : ""}>${esc(d.label)}</a>`;
    const name = cfg.site?.name || "";
    const bar = document.createElement("header");
    bar.className = "tbar";
    bar.innerHTML = `<div class="in">${cfg.hub ? `<a class="back" href="${withV("../")}">← ${esc(cfg.hub.name || "All subjects")}</a>` : ""}
      <a class="brand" href="${withV("./")}"><i>${esc(name.slice(0, 1).toUpperCase())}</i>${esc(name)}</a>
      <nav class="tabs-r" aria-label="Pages"><span class="tmark" aria-hidden="true"></span>${main.map(a).join("")}${rest.length ? `<div class="tmore${rest.some(isCur) ? " cur" : ""}"><button type="button" aria-haspopup="true" aria-expanded="false">More</button><div class="menu" role="menu">${rest.map(a).join("")}</div></div>` : ""}</nav>
      </div><div class="tprog"></div>`;
    document.body.prepend(bar);
    const ban = document.querySelector(".banner");
    if (ban) ban.innerHTML = ban.innerHTML.replace(/\s*\/\/\s*/g, " · ");
    const nav = bar.querySelector(".tabs-r"), pill = bar.querySelector(".tmark"), more = bar.querySelector(".tmore");
    const place = (el) => { if (!el) { pill.style.width = "0"; return; } pill.style.left = el.offsetLeft + "px"; pill.style.width = el.offsetWidth + "px"; };
    let cur = nav.querySelector(':scope>a[aria-current="page"]');
    pill.style.transition = "none"; place(cur); requestAnimationFrame(() => (pill.style.transition = ""));
    addEventListener("resize", () => place(cur));
    document.fonts?.ready.then(() => place(cur));
    // Mark the tab that matches the address now (pages switch views in place, by the part after #).
    const links = [...bar.querySelectorAll(".tabs-r a[href], .tmore .menu a[href]")];
    const remark = () => {
      const hit = links.find((l) => { const u = new URL(l.href); return u.pathname === location.pathname && u.hash && u.hash === location.hash; })
        || links.find((l) => { const u = new URL(l.href); return u.pathname === location.pathname && !u.hash; });
      links.forEach((l) => (l === hit ? l.setAttribute("aria-current", "page") : l.removeAttribute("aria-current")));
      more?.classList.toggle("cur", !!hit && !!hit.closest(".tmore"));
      cur = hit && !hit.closest(".tmore") ? hit : null; place(cur);
    };
    addEventListener("hashchange", remark);
    // A tab on the page you're already on switches the view at once, every time, without a reload.
    bar.addEventListener("click", (e) => {
      const l = e.target.closest("a[href]");
      if (!l || !links.includes(l) || e.metaKey || e.ctrlKey || e.shiftKey) return;
      const u = new URL(l.href);
      if (u.pathname !== location.pathname || !u.hash) return;
      e.preventDefault();
      more?.classList.remove("open");
      if (location.hash !== u.hash) history.pushState(null, "", u.hash);
      dispatchEvent(new HashChangeEvent("hashchange"));
      scrollTo({ top: 0 });
    });
    if (more) {
      const btn = more.querySelector("button");
      const set = (o) => { more.classList.toggle("open", o); btn.setAttribute("aria-expanded", String(o)); };
      btn.addEventListener("click", (e) => { e.stopPropagation(); set(!more.classList.contains("open")); });
      document.addEventListener("click", () => set(false));
      document.addEventListener("keydown", (e) => e.key === "Escape" && set(false));
    }
    // A thin progress line while the page loads its data.
    const pr = bar.querySelector(".tprog");
    requestAnimationFrame(() => (pr.style.width = "70%"));
    const done = () => { pr.style.width = "100%"; setTimeout(() => (pr.style.opacity = "0"), 450); };
    document.readyState === "complete" ? setTimeout(done, 250) : addEventListener("load", done);
  }
  // Draw an empty bar at once (no jump when the settings arrive), then fill it.
  const shell = () => { if (document.querySelector(".tbar,.tbar-shell")) return; const sh = document.createElement("div"); sh.className = "tbar tbar-shell"; sh.innerHTML = '<div class="in" style="height:57px"></div><div class="tprog" style="width:40%"></div>'; document.body.prepend(sh); };
  document.body ? shell() : document.addEventListener("DOMContentLoaded", shell);
  config().then((cfg) => { document.querySelector(".tbar-shell")?.remove(); topBar(cfg); });
  // "Ask" goes to Grok, with the question and the subject's context (the separate Ask app is retired).
  document.addEventListener("click", (e) => {
    const a = e.target.closest('a[href^="app/"]');
    if (!a || !window.GROK) return;
    e.preventDefault();
    const q = new URL(a.getAttribute("href"), location.href).searchParams.get("q") || "";
    window.GROK.run("ask", q);
  });
  return { config, flag, renderDesks, esc };
})();
