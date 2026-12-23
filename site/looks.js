/* Draws each subject's look (see looks.css): a large pattern behind the top of every page, and an
   illustration per story card, in the look's colours. Every drawing is generated from a seed (the
   subject's name, or the story), so it's the same on every visit and different for every story. */
window.LOOK = (() => {
  // ?look=atlas previews another look (it isn't saved).
  const asked = new URLSearchParams(location.search).get("look");
  if (asked && /^[a-z]+$/.test(asked)) document.documentElement.dataset.look = asked;
  const look = document.documentElement.dataset.look || "studio";
  const css = (v, d) => getComputedStyle(document.documentElement).getPropertyValue(v).trim() || d;
  const pal = () => ["--c1", "--c2", "--c3", "--c4", "--c5", "--c6"].map((v, i) => css(v, ["#2563EB", "#1E3A8A", "#64748B", "#93C5FD", "#0B0F17", "#CBD5E1"][i]));
  const rng = (seed) => {
    let h = 2166136261; for (const ch of String(seed)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
    return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296;
  };
  const f = (n) => n.toFixed(1);
  // A closed, gently wobbling loop around (cx, cy): contours, cells, islands.
  const blob = (r, cx, cy, rad, wob = 0.25, n = 9) => {
    const pts = Array.from({ length: n }, (_, i) => { const a = (i / n) * Math.PI * 2, k = rad * (1 - wob / 2 + r() * wob); return [cx + Math.cos(a) * k, cy + Math.sin(a) * k]; });
    let d = `M${f((pts[0][0] + pts[n - 1][0]) / 2)} ${f((pts[0][1] + pts[n - 1][1]) / 2)}`;
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; d += ` Q${f(p[0])} ${f(p[1])} ${f((p[0] + q[0]) / 2)} ${f((p[1] + q[1]) / 2)}`; }
    return d + "Z";
  };

  /* One drawing per look. W×H is the canvas; hero=true for the big header version. */
  const DRAW = {
    orbit(r, W, H, C, hero) {
      let g = `<defs><radialGradient id="og${W}" cx="70%" cy="30%" r="80%"><stop offset="0" stop-color="${C[3]}" stop-opacity=".45"/><stop offset="1" stop-color="${C[5]}" stop-opacity="0"/></radialGradient></defs><rect width="${W}" height="${H}" fill="url(#og${W})"/>`;
      for (let i = 0; i < (hero ? 90 : 26); i++) g += `<circle cx="${f(r() * W)}" cy="${f(r() * H)}" r="${f(0.6 + r() * 1.6)}" fill="${C[2]}" opacity="${f(0.25 + r() * 0.5)}"/>`;
      const cx = W * (0.55 + r() * 0.3), cy = H * (0.35 + r() * 0.4), pr = Math.min(W, H) * (hero ? 0.13 : 0.2);
      for (let i = 0; i < 4; i++) {
        const rx = pr * (1.8 + i * 1.1), ry = rx * (0.28 + r() * 0.12), tilt = -18 + r() * 14, t = r() * Math.PI * 2;
        g += `<g transform="rotate(${f(tilt)} ${f(cx)} ${f(cy)})"><ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="none" stroke="${C[i % 2 ? 1 : 0]}" stroke-width="${hero ? 1.8 : 1.3}" opacity=".85" ${hero ? 'class="flow"' : ""}/>
          <circle cx="${f(cx + Math.cos(t) * rx)}" cy="${f(cy + Math.sin(t) * ry)}" r="${f(2.5 + r() * 3)}" fill="${C[i % 2 ? 1 : 4]}"/></g>`;
      }
      g += `<circle cx="${f(cx)}" cy="${f(cy)}" r="${f(pr)}" fill="${C[0]}"/><circle cx="${f(cx - pr * 0.3)}" cy="${f(cy - pr * 0.3)}" r="${f(pr * 0.55)}" fill="#fff" opacity=".18"/>`;
      return g;
    },
    atlas(r, W, H, C, hero) {
      let g = "";
      const step = hero ? 60 : 36;
      for (let x = (r() * step) | 0; x < W; x += step) g += `<path d="M${x} 0 Q ${x + 14} ${H / 2} ${x} ${H}" stroke="${C[5]}" fill="none" stroke-width=".8"/>`;
      for (let y = step / 2; y < H; y += step) g += `<path d="M0 ${y} H${W}" stroke="${C[5]}" stroke-width=".8"/>`;
      for (let k = 0; k < (hero ? 4 : 2); k++) {
        const cx = hero ? W * (0.55 + r() * 0.42) : r() * W, cy = r() * H, base = Math.min(W, H) * (0.25 + r() * 0.25);
        for (let i = 6; i >= 1; i--) g += `<path d="${blob(r, cx, cy, base * (i / 6), 0.35, 11)}" fill="${i === 1 ? C[2] : "none"}" fill-opacity=".25" stroke="${i % 3 ? C[3] : C[1]}" stroke-width="${i % 3 ? 0.8 : 1.3}" opacity=".7"/>`;
      }
      const a = [r() * W * 0.4, H * (0.3 + r() * 0.5)], b = [W * (0.6 + r() * 0.35), H * (0.2 + r() * 0.5)];
      g += `<path d="M${f(a[0])} ${f(a[1])} Q ${f((a[0] + b[0]) / 2)} ${f(-H * 0.1)} ${f(b[0])} ${f(b[1])}" fill="none" stroke="${C[0]}" stroke-width="2" stroke-dasharray="5 6" ${hero ? 'class="flow"' : ""}/>`;
      g += `<circle cx="${f(a[0])}" cy="${f(a[1])}" r="5" fill="${C[0]}"/><circle cx="${f(b[0])}" cy="${f(b[1])}" r="5" fill="${C[1]}"/><circle cx="${f(b[0])}" cy="${f(b[1])}" r="11" fill="none" stroke="${C[1]}" opacity=".5"/>`;
      return g;
    },
    field(r, W, H, C, hero) {
      let g = `<rect width="${W}" height="${H}" fill="${C[5]}" opacity=".35"/>`;
      const sx = hero ? W * (0.7 + r() * 0.2) : W * (0.2 + r() * 0.6), sr = Math.min(W, H) * (hero ? 0.12 : 0.22);
      g += `<circle cx="${f(sx)}" cy="${f(H * 0.32)}" r="${f(sr)}" fill="${C[1]}" opacity=".85"/>`;
      const hills = 3;
      for (let k = 0; k < hills; k++) {
        const y0 = H * (0.45 + k * 0.17), amp = H * (0.08 + r() * 0.08), col = [C[3], C[0], C[2]][k];
        g += `<path d="M0 ${f(y0)} C ${f(W * 0.3)} ${f(y0 - amp)}, ${f(W * 0.6)} ${f(y0 + amp)}, ${W} ${f(y0 - amp * 0.4)} V${H} H0Z" fill="${col}" opacity="${f(0.55 + k * 0.15)}"/>`;
        for (let i = 1; i < 6; i++) { const y = y0 + i * (hero ? 10 : 6); g += `<path d="M0 ${f(y)} C ${f(W * 0.3)} ${f(y - amp)}, ${f(W * 0.6)} ${f(y + amp)}, ${W} ${f(y - amp * 0.4)}" fill="none" stroke="#fff" stroke-opacity=".28" stroke-width="1"/>`; }
      }
      return g;
    },
    current(r, W, H, C, hero) {
      let g = "";
      const n = hero ? 9 : 6;
      for (let i = 0; i < n; i++) {
        const y0 = H * (0.15 + (i / n) * 0.75), amp = H * (0.05 + r() * 0.12), per = W / (1 + r() * 2.5), ph = r() * per;
        let d = `M0 ${f(y0)}`;
        for (let x = 0; x <= W; x += 8) d += ` L${x} ${f(y0 + Math.sin(((x + ph) / per) * Math.PI * 2) * amp)}`;
        g += `<path d="${d}" fill="none" stroke="${C[i % 3 === 1 ? 1 : i % 3 === 2 ? 3 : 0]}" stroke-width="${i % 3 ? 1.2 : 2.2}" opacity="${f(0.35 + (i % 3 ? 0 : 0.4))}" ${hero && i % 3 === 0 ? 'class="flow"' : ""}/>`;
      }
      for (let i = 0; i < (hero ? 10 : 4); i++) { const x = r() * W, y = r() * H; g += `<circle cx="${f(x)}" cy="${f(y)}" r="4" fill="${C[1]}"/><circle cx="${f(x)}" cy="${f(y)}" r="10" fill="none" stroke="${C[1]}" opacity=".4"/>`; }
      return g;
    },
    ledger(r, W, H, C, hero) {
      let g = "";
      for (let y = 0; y < H; y += hero ? 40 : 21) g += `<path d="M0 ${y} H${W}" stroke="${C[5]}" stroke-width=".8"/>`;
      const n = hero ? 48 : 22, bw = W / n;
      let p = H * (0.4 + r() * 0.3), line = "";
      for (let i = 0; i < n; i++) {
        const o = p, c = Math.min(H * 0.88, Math.max(H * 0.12, o + (r() - 0.52) * H * 0.18)), hi = Math.min(o, c) - r() * H * 0.07, lo = Math.max(o, c) + r() * H * 0.07, up = c < o, x = i * bw + bw / 2;
        g += `<path d="M${f(x)} ${f(hi)} V${f(lo)}" stroke="${up ? C[0] : C[1]}" stroke-width="1"/><rect x="${f(x - bw * 0.3)}" y="${f(Math.min(o, c))}" width="${f(bw * 0.6)}" height="${f(Math.max(1.5, Math.abs(c - o)))}" fill="${up ? C[0] : C[1]}" opacity=".85"/>`;
        line += `${i ? "L" : "M"}${f(x)} ${f((o + c) / 2 - H * 0.12)} `;
        p = c;
      }
      g += `<path d="${line}" fill="none" stroke="${C[2]}" stroke-width="1.6" opacity=".6"/>`;
      return g;
    },
    pulse(r, W, H, C, hero) {
      let g = "";
      for (let i = 0; i < (hero ? 14 : 6); i++) {
        const cx = r() * W, cy = r() * H, rad = Math.min(W, H) * (0.08 + r() * (hero ? 0.12 : 0.2));
        g += `<path d="${blob(r, cx, cy, rad, 0.2, 8)}" fill="${[C[3], C[5], C[1]][i % 3]}" opacity="${f(0.25 + r() * 0.25)}"/><circle cx="${f(cx + rad * 0.15)}" cy="${f(cy - rad * 0.1)}" r="${f(rad * 0.28)}" fill="${C[i % 2 ? 2 : 0]}" opacity=".55"/>`;
      }
      const y = H * (0.45 + r() * 0.2);
      let d = `M0 ${f(y)}`;
      for (let x = 0; x < W;) { const gap = W * (0.12 + r() * 0.1); x += gap; d += ` L${f(x)} ${f(y)} L${f(x + 6)} ${f(y - H * 0.28)} L${f(x + 12)} ${f(y + H * 0.18)} L${f(x + 18)} ${f(y)}`; x += 18; }
      g += `<path d="${d}" fill="none" stroke="${C[0]}" stroke-width="2.2" stroke-linejoin="round" ${hero ? 'class="flow"' : ""}/>`;
      return g;
    },
    circuit(r, W, H, C, hero) {
      let g = "";
      const s = hero ? 28 : 18;
      for (let x = 0; x < W; x += s) for (let y = 0; y < H; y += s) if (r() < 0.5) g += `<circle cx="${x}" cy="${y}" r=".9" fill="${C[5]}"/>`;
      for (let i = 0; i < (hero ? 26 : 10); i++) {
        let x = Math.round((r() * W) / s) * s, y = Math.round((r() * H) / s) * s, d = `M${x} ${y}`;
        for (let k = 0; k < 4; k++) { if (k % 2) y += (r() < 0.5 ? -1 : 1) * s * (1 + ((r() * 3) | 0)); else x += s * (1 + ((r() * 4) | 0)); d += ` L${x} ${y}`; }
        const col = [C[0], C[1], C[2]][i % 3];
        g += `<path d="${d}" fill="none" stroke="${col}" stroke-width="${i % 3 === 2 ? 1 : 1.6}" opacity=".75" ${hero && i % 4 === 0 ? 'class="flow"' : ""}/><circle cx="${x}" cy="${y}" r="3.2" fill="#fff" stroke="${col}" stroke-width="1.6"/>`;
      }
      const cw = s * 3, cx = Math.round(((hero ? 0.6 + r() * 0.3 : r()) * (W - cw)) / s) * s, cy = Math.round((r() * (H - cw)) / s) * s;
      g += `<rect x="${cx}" y="${cy}" width="${cw}" height="${cw}" rx="3" fill="${C[2]}"/><rect x="${cx + 6}" y="${cy + 6}" width="${cw - 12}" height="${cw - 12}" rx="2" fill="none" stroke="${C[0]}"/>`;
      return g;
    },
    canvas(r, W, H, C, hero) {
      let g = `<rect width="${W}" height="${H}" fill="${C[5]}" opacity=".45"/>`;
      const n = hero ? 9 : 4;
      for (let i = 0; i < n; i++) {
        const x = r() * W, y = r() * H, s = Math.min(W, H) * (0.25 + r() * 0.45), col = C[[0, 1, 2, 3, 4][i % 5]], k = (r() * 4) | 0;
        if (k === 0) g += `<path d="M${f(x - s / 2)} ${f(y)} A ${f(s / 2)} ${f(s / 2)} 0 0 1 ${f(x + s / 2)} ${f(y)} Z" fill="${col}"/>`;
        else if (k === 1) g += `<rect x="${f(x)}" y="${f(y)}" width="${f(s * 0.7)}" height="${f(s * 0.4)}" fill="${col}" transform="rotate(${f(-15 + r() * 30)} ${f(x)} ${f(y)})"/>`;
        else if (k === 2) g += `<path d="M${f(x)} ${f(y - s / 2)} L${f(x + s / 2)} ${f(y + s / 2)} L${f(x - s / 2)} ${f(y + s / 2)}Z" fill="${col}"/>`;
        else g += `<circle cx="${f(x)}" cy="${f(y)}" r="${f(s / 3)}" fill="none" stroke="${col}" stroke-width="${f(s / 10)}"/>`;
      }
      return g;
    },
    arena(r, W, H, C, hero) {
      let g = "";
      for (let x = -H; x < W; x += hero ? 34 : 22) g += `<path d="M${x} ${H} L${x + H} 0" stroke="${C[5]}" stroke-width="${hero ? 10 : 7}" opacity=".5"/>`;
      const cx = W * (0.5 + r() * 0.3), cy = H * 0.55;
      for (let i = 0; i < 5; i++) { const rx = W * (0.18 + i * 0.07), ry = H * (0.22 + i * 0.07); g += `<ellipse cx="${f(cx)}" cy="${f(cy)}" rx="${f(rx)}" ry="${f(ry)}" fill="none" stroke="${i === 2 ? C[0] : C[1]}" stroke-width="${i === 2 ? 3 : 1}" opacity="${i === 2 ? 0.9 : 0.35}"/>`; }
      const o = hero ? W * 0.55 : 0;
      g += `<path d="M${f(o + W * 0.08 * (hero ? 0.5 : 1))} ${f(H * 0.75)} L${f(o + W * 0.38 * (hero ? 0.5 : 1))} ${f(H * 0.25)}" stroke="${C[0]}" stroke-width="${hero ? 16 : 10}" stroke-linecap="round" opacity=".9"/><path d="M${f(o + W * 0.14 * (hero ? 0.5 : 1))} ${f(H * 0.8)} L${f(o + W * 0.42 * (hero ? 0.5 : 1))} ${f(H * 0.33)}" stroke="${C[1]}" stroke-width="${hero ? 6 : 4}" stroke-linecap="round"/>`;
      return g;
    },
    terra(r, W, H, C, hero) {
      let g = `<circle cx="${f(W * (0.15 + r() * 0.7))}" cy="${f(H * 0.3)}" r="${f(Math.min(W, H) * (hero ? 0.09 : 0.15))}" fill="${C[4]}" opacity=".7"/>`.replace(/cx="[^"]+"/, (m) => hero ? `cx="${f(W * (0.72 + r() * 0.2))}"` : m);
      for (let k = 0; k < 4; k++) {
        const base = H * (0.45 + k * 0.15), col = [C[3], C[1], C[0], C[2]][k];
        let d = `M0 ${H} L0 ${f(base)}`;
        for (let x = 0; x <= W; x += W / (6 + k * 2)) d += ` L${f(x)} ${f(base - r() * H * (0.32 - k * 0.06))}`;
        g += `<path d="${d} L${W} ${H}Z" fill="${col}" opacity="${f(0.45 + k * 0.15)}" stroke-linejoin="round"/>`;
      }
      for (let i = 0; i < 3; i++) { const y = H * (0.1 + i * 0.07); g += `<path d="M${f(r() * W)} ${f(y)} q 6 -5 12 0 q 6 -5 12 0" fill="none" stroke="${C[2]}" stroke-width="1.3"/>`; }
      return g;
    },
    studio(r, W, H, C, hero) {
      let g = "";
      for (let i = 0; i < 5; i++) g += `<circle cx="${f(r() * W)}" cy="${f(r() * H * 1.4)}" r="${f(30 + r() * (hero ? 220 : 120))}" fill="${C[i % C.length]}" opacity="${f(0.08 + r() * 0.16)}"/>`;
      for (let i = 0; i < 3; i++) { const y = r() * H; g += `<path d="M0 ${f(y)} C ${W * 0.3} ${f(y - 40 + r() * 80)}, ${W * 0.6} ${f(y - 40 + r() * 80)}, ${W} ${f(r() * H)}" stroke="${C[0]}" stroke-width="1.5" fill="none" opacity=".5"/>`; }
      for (let i = 0; i < 14; i++) g += `<circle cx="${f(r() * W)}" cy="${f(r() * H)}" r="${f(1.5 + r() * 2.5)}" fill="${C[4]}" opacity=".35"/>`;
      return g;
    },
  };
  const draw = (seed, W, H, hero) => (DRAW[look] || DRAW.studio)(rng(seed), W, H, pal(), hero);

  /** A story card's illustration. */
  function art(seed, big) {
    const W = 600, H = big ? 140 : 96;
    return `<svg class="art" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${draw(look + seed, W, H, false)}</svg>`;
  }
  /** The header pattern, behind the top of the page. */
  function hero() {
    if (document.querySelector(".lk-hero")) return;
    const d = document.createElement("div");
    d.className = "lk-hero";
    const seed = document.title.split(":")[0];
    // Faded in from the right, so the page title and text on the left stay clear.
    d.innerHTML = `<svg viewBox="0 0 1440 380" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><defs><linearGradient id="lkf"><stop offset=".22" stop-color="#fff" stop-opacity=".06"/><stop offset=".62" stop-color="#fff" stop-opacity="1"/></linearGradient><mask id="lkm"><rect width="1440" height="380" fill="url(#lkf)"/></mask></defs><g mask="url(#lkm)">${draw(look + seed, 1440, 380, true)}</g></svg>`;
    document.body.prepend(d);
  }
  if (document.body) hero(); else document.addEventListener("DOMContentLoaded", hero);
  return { look, art, palette: pal };
})();
