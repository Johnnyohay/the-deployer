import { getBrief, getSector, overview, searchUpdates, upcomingEvents } from "../../src/kb.ts";
import { searchPapers } from "../../src/papers.ts";
import type { Desk } from "../../src/store.ts";
import type { Api, AskEvent, AskRequest, CompanyDetail, Meta, Paper, SectorDetail } from "./api.ts";

// The Ask app for the static GitHub Pages build (VITE_STATIC=1). Browsing (sectors, companies,
// briefs, papers) runs in the page from the site's JSON API. Nothing is saved on the
// device, and nothing here costs money. Asking is off until a free model is connected.

const DATA_URL = import.meta.env.VITE_DATA_URL ?? new URL("../api/v1/all.json", location.href).href;
const SOURCES = { data: { label: "My data only", papers: false }, papers: { label: "Data + AI papers", papers: true } } as const;

let deskPromise: Promise<Desk> | null = null;
function loadDesk(): Promise<Desk> {
  deskPromise ??= fetch(DATA_URL, { cache: "no-store" }).then(async (res) => {
    if (!res.ok) throw new Error(`Couldn't load the data (${res.status})`);
    return (await res.json()) as Desk;
  });
  deskPromise.catch(() => (deskPromise = null));
  return deskPromise;
}

const NO_MODEL =
  "Asking isn't available on this page: right now there's no AI model that's free, online and needs no account. Everything else here (briefs, themes, names, research papers) works.";

// The site's settings (api/v1/config.json, next to the data): in a hub they name the GitHub repo
// and this subject, so a question can go to the repo's Ask, answered there for free.
let configPromise: Promise<{ hub?: { repo?: string; subject?: string } | null } | null> | null = null;
const siteConfig = () =>
  (configPromise ??= fetch(new URL("../api/v1/config.json", location.href).href, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null));

/** On the website there is no model in the page: the question goes to GitHub, where the hub's Ask answers it. */
async function* ask(body: AskRequest, _signal: AbortSignal): AsyncGenerator<AskEvent> {
  const hub = (await siteConfig())?.hub;
  if (!hub?.repo) {
    yield { event: "error", data: { message: NO_MODEL } };
    return;
  }
  const q = body.question.trim();
  const url = `https://github.com/${hub.repo}/issues/new?template=3-ask.yml&title=${encodeURIComponent(`Ask: ${q.slice(0, 200)}`)}&subject=${encodeURIComponent(hub.subject ?? "")}&question=${encodeURIComponent(q)}`;
  yield { event: "start", data: { conversationId: "" } };
  yield {
    event: "text",
    data: {
      text: `This page has no AI of its own, so your question is answered on GitHub, from everything this subject has collected (news, data, your documents), with sources and a fact-check.\n\n[Send this question to GitHub →](${url})\n\nGitHub opens with the question filled in: press **Create**. The answer arrives as a comment, in about 10 minutes (2-3 with an AI key on the hub).`,
    },
  };
  yield { event: "done", data: { stopReason: "end_turn", refusalCategory: null } };
}

export const browserApi: Api = {
  async meta(): Promise<Meta> {
    const desk = await loadDesk();
    return {
      overview: overview(desk) as Meta["overview"],
      sectors: [...desk.sectors].sort((a, b) => a.order - b.order),
      companies: desk.companies
        .map((c) => ({ id: String(c.id), name: String(c.name), sectors: (c.sectors as string[]) ?? [], type: String(c.type) }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      modes: desk.pack.ask.modes.map(({ id, label, suggest }) => ({ id, label, suggest })),
        pack: { name: desk.pack.name, tagline: desk.pack.tagline, domain: desk.pack.domain, vocab: desk.pack.vocab },
      sources: Object.entries(SOURCES).map(([id, s]) => ({ id, label: s.label })),
      semantic: false,
      engine: { engine: "github", model: "GitHub", label: "your hub on GitHub (free; answers arrive as a comment)", web: false },
      checker: null,
      brief: getBrief(desk) as Meta["brief"],
      upcoming: upcomingEvents(desk, { days: 60 }) as Meta["upcoming"],
    };
  },
  sector: async (id) => getSector(await loadDesk(), id) as SectorDetail,
  async company(id) {
    const desk = await loadDesk();
    const company = desk.companies.find((c) => c.id === id);
    if (!company) throw new Error("Unknown company");
    return { ...company, updates: searchUpdates(desk, { company: String(company.name), limit: 12 }).updates } as unknown as CompanyDetail;
  },
  papers: (q, limit = 5) => searchPapers(q, { limit }) as Promise<Paper[]>,
  grokPrompt: () => Promise.reject(new Error(NO_MODEL)),
  verify: () => Promise.reject(new Error("The fact-check is included in the reply on GitHub.")),
  reset: async () => new Response(null),
  ask,
};
