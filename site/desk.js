/* Shared by the site's pages: reads the site settings (topic/*.yaml, published as
   api/v1/config.json) and draws the tab switcher. Pages work with built-in defaults
   when the settings can't load. */
window.DESK = window.ANU = (() => {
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
  // In a hub, every page of a subject gets a thin bar back to the hub's home page.
  config().then((cfg) => {
    if (!cfg.hub || document.querySelector(".hubbar")) return;
    const bar = document.createElement("div");
    bar.className = "hubbar";
    bar.innerHTML = `<a href="../">← ${esc(cfg.hub.name || "All subjects")}</a><span>${esc(cfg.site?.name || "")}</span>`;
    bar.style.cssText = "display:flex;justify-content:space-between;gap:12px;padding:6px 16px;font:500 12.5px/1.4 'IBM Plex Mono',ui-monospace,monospace;background:#111;color:#eee";
    bar.querySelector("a").style.cssText = "color:#fff;text-decoration:none";
    document.body.prepend(bar);
  });
  return { config, flag, renderDesks, esc };
})();
