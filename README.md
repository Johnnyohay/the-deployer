# The Deployer

## Run it on your computer (no cloning)

**Option 1: one command.** Install [Node.js 22+](https://nodejs.org/en/download), then paste this in Terminal (Mac, Linux) or PowerShell (Windows):

```bash
npx -y github:Johnnyohay/the-deployer start
```

The first run downloads about 1 GB (the engine and its parts); later runs start in seconds. Your hub opens at http://localhost:4567. When asked, paste a free AI key from [console.groq.com/keys](https://console.groq.com/keys) (it stays on your computer), or run [Ollama](https://ollama.com) for no key at all. The hub lives in `~/the-deployer-hub`; press Ctrl+C to stop, run the same command to start again.

**Option 2: in your browser, nothing to install.** [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/Johnnyohay/the-deployer?quickstart=1)

**On your phone? Scan this** to open the step-by-step page ([johnnyohay.github.io/the-deployer/run](https://johnnyohay.github.io/the-deployer/run/)):

<a href="https://johnnyohay.github.io/the-deployer/run/"><img src="docs/run-qr.svg" alt="QR code: open the Run The Deployer page" width="180"></a>

---

One hub, many subjects. You say what you want to follow and learn ("how the semiconductor supply chain works", "retail, supply chain and geopolitics", anything); the Deployer adds it to your hub as its own desk, an ANU for that subject: a brief every morning from the sources you chose, themes with summaries rewritten from the news, the names that matter, the numbers, a learning path built from your own documents, videos, and answers to your questions. It refreshes itself every day and changes when you ask in plain words. No code, and no new repo per subject.

**One repo runs everything:** the engine, and every hub as a folder in `hubs/`, each with its own site at `https://<owner>.github.io/the-deployer/<hub>/`. A new hub is a new folder, not a new repo.

## How it works

```
 Hub home page: "Learn something new"
        │
        ▼  phase 1  draft    what the subject is made of: themes, keywords, kinds of names, its words, Ask
        ▼  phase 2  sources  every feed, Google News search, YouTube channel and data series it can find,
        │                    each checked against this week's news → a checklist
   you tick what you want, then Build
        ▼  phase 3  build    writes subjects/<id>/ from your choices
        │
 every morning, per subject, each phase its own step:
   collect → videos → data → documents → curator + lessons   ──►  hub site: home + /<id>/ for each subject
```

- **A subject is a pack** (`subjects/<id>/`): `topic/topic.yaml` is its ontology (scope, themes, story types, kinds of names, the site's words, the brief, Ask, the learning goal), `sources.yaml`, `videos.yaml` and `series.yaml` are the sources you ticked, `library/` holds your documents, `data/` what it collected.
- **`deployer hub`** (`src/hub.ts`): `propose` (phases 1-2), `build-subject` (phase 3), `remove`, `resolve`, `list`, and `site`, which builds the home page and every subject's pages, API and Ask app into one site.
- **Phases run on their own**: `deployer init --phase draft|sources|build`, then `deployer collect | videos | series | library | curate | learn | build-api --pack subjects/<id>`. `deployer daily` runs them all for one subject.
- **`deployer change`** turns a plain request into specific edits to one subject; **`deployer answer-issue`** answers an Ask from one subject's data and documents.
- **AI:** Groq with a free `GROQ_API_KEY` (recommended), Gemini (`GEMINI_API_KEY`), any OpenAI-compatible service, or with no key a small open model (Ollama) running locally or inside the GitHub job.

## Running it on your computer

```bash
npm ci
alias deployer="npx tsx $PWD/src/cli.ts"
mkdir ~/my-hub && cd ~/my-hub && deployer hub init
deployer hub propose --from-file request.md          # phases 1-2: writes proposal.md (a checklist)
deployer hub build-subject <id> --choose proposal.md # phase 3, after ticking
deployer daily --pack subjects/<id>                  # each morning (or one phase: collect, curate…)
deployer hub site                                    # the whole hub into public/
deployer serve --pack subjects/<id>                  # Ask one subject at http://localhost:8787
```

`npx tsx src/cli.ts` lists every command. Without an AI key it uses Ollama (`brew install ollama && ollama pull qwen3.5:9b`).

## Visitors without a GitHub account

Anyone with the hub's link can add a subject from its page; nothing needs a GitHub account or key.

```
 hub page ──POST /learn, /build──►  relay (Cloudflare Worker, free)  ◄──GET /queue every 5 s──  inbox.yml (GitHub Actions)
                                    keeps the queue and each request's                            starts web-learn / web-build /
                                    key hash (a Durable Object)                                   web-daily in subjects.yml
 hub page ◄── progress: requests/<id>.json through GitHub's API ── written by those jobs
```

- **Your subjects** are the ones added from that browser (kept in it); the rest show under *Explore this hub*. The hub's owner opens the hub once with `#owner` to mark their browser.
- A subject added from the web is refreshed every morning only after its owner signs in with Google (`googleClientId` in hub.yaml); until then it keeps the week it was built with.
- **Set it up** (once): `npx wrangler login`, then in a hub's folder `deployer relay [--google-client-id <id>]`, commit its hub.yaml and push. One relay serves every hub. Cloudflare's free plan is enough (no card).
- Times: about 70 s until the sources are ready, about 75 s from Build to the subject's page with this week's news.

## Grok

**Grok does the work.** With the secret `XAI_API_KEY` set, Grok (xAI) is the first AI for every task: drafting a subject and finding its sources, the curator (brief, theme summaries, names, glossary), lessons, Ask and the fact check. Every task uses `grok-4-1-fast-non-reasoning` (`XAI_MODEL`; `XAI_SMART_MODEL` puts a bigger model on drafting, the curator and Ask). Each run may use at most `XAI_MAX_TOKENS` Grok tokens (150,000 by default); after that, or if Grok is down, Groq (free) answers. Set a monthly spending limit in the xAI console as the second stop. Without the key, Groq does everything.

**Grok for readers.** Every subject page has a Grok menu (ask with context, what's new since the brief, who to follow, conversation prep, debate a theme, a daily Grok task), stories have *What's X saying?* and lessons *Quiz me* / *Explain it simply*. Each one opens Grok with a short prompt (about 100-320 tokens) built from the subject's data (`site/grok.js`), on the visitor's own Grok account: the hub never calls Grok's paid API.

## Hubs

| Folder | What it is | Site |
|---|---|---|
| `hubs/learning-hub/` | A hub of subjects: `hub.yaml`, `subjects/<id>/` (one pack each), `requests/` (web requests) | [/learning-hub/](https://johnnyohay.github.io/the-deployer/learning-hub/) |

- **A new hub of subjects:** `mkdir hubs/<name> && cd hubs/<name> && deployer hub init`, commit, push. The next publish puts it at `/<name>/`.
- **The workflows** (`.github/workflows/`) serve every hub: `daily` (11:00 UTC hubs of subjects, 14:00 UTC single-desk hubs), `subjects` (Learn/Change/Remove issues and web requests), `inbox` (collects web requests from the relay), `ask`, `publish` (builds every hub into one site), `ci`. Each job runs inside `hubs/<hub>/` with the engine from the same commit (`.github/actions/setup`).
- **Changing the engine** is a push: CI tests it, and the next publish or refresh uses it. Nothing to tag or copy.
- **Secret:** `GROQ_API_KEY` (free, console.groq.com) for drafting, the curator, lessons and Ask; without it a small model runs inside each job (slower).

## In this repo

| Folder | What's in it |
|---|---|
| `src/` | The engine: wizard, change, collector, curator, AI layer, source discovery, JSON API, Ask agent |
| `site/`, `app/` | The hub's home page (`hub.html`), each subject's pages and the Ask app, all drawn from the packs |
| `hubs/` | Every hub this repo runs, with its subjects, settings and data |
| `.github/` | The workflows and request forms for every hub, and the shared setup step |
| `relay/` | The relay for visitors without GitHub (Cloudflare Worker), deployed by `deployer relay` |
| `.github/actions/setup` | Shared setup step: readies this engine (same commit) and an AI |
| `packs/anu-defense-housing` | A frozen copy of ANU's pack for the golden test (ANU itself lives in Johnnyohay/anu) |
| `test/golden` | Recorded feeds and ANU's own output: `npm test` checks the engine still does exactly what ANU does |
