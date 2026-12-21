# ANU

My personal helper for several things, each on its own tab:

- **Defense:** learning about and keeping up with the defense-technology industry. Every morning a GitHub Action collects the latest articles from 12 defense news sources, sorts them into 20 sectors and writes a short headline brief.
- **Housing:** where to buy a US home to rent out. A map of about 900 metros with home values, rents, rental yield, cash flow at today's mortgage rate, trends, Zillow's forecast and the latest housing news.
- **Watch:** new Shorts and videos on defense and housing from YouTube channels I follow, in a grid or a swipe-through reel mode.
- **Docs:** the architecture and everything I can change after cloning, read live from the YAML config.

Everything is published as a website and a JSON API on GitHub Pages.

**Site:** https://johnnyohay.github.io/the-deployer/anu/ (tabs: `housing.html`, `videos.html`, `docs.html`)
**API:** https://johnnyohay.github.io/the-deployer/anu/api/v1/

Running it costs nothing: GitHub Actions and Pages are free for public repos, and the daily job uses no paid APIs.

## Runs on The Deployer

Since 2026-12-19 ANU has no code of its own. It runs on [The Deployer](https://github.com/Johnnyohay/the-deployer), the engine that builds ANU-style sites for any subject, and this repo holds only what is ANU's:

| Folder | What it is |
|---|---|
| `topic/` | What ANU follows and how it writes: sectors and their scoring rules, story types, the brief's ranking and filler rules, the why-it-matters templates (`topic.yaml`), the feeds (`sources.yaml`), tabs and housing settings (`site.yaml`), video channels and the wishlist |
| `site/` | ANU's own pages (brief, desk, docs, housing, videos); the build copies them over the engine's |
| `data/` | Everything collected: stories, briefs, housing, videos, feed health |

The workflows install the engine's `v0` tag. Locally, the npm scripts run the engine checkout next to this folder (`../the-deployer`).

## Customize it with YAML (`topic/`)

| File | What it controls |
|---|---|
| `topic/site.yaml` | Tabs and their order, feature flags, the housing map's starting view and budgets, rental-math defaults, ANU score weights, and **custom attributes** (new metro metrics written as formulas, e.g. `rent / price * 100`, that appear on the map, in the rankings, rolled up to states, and in Ask ANU) |
| `topic/videos.yaml` | YouTube channels for the Watch tab and their topics |
| `topic/requests.yaml` | A feature wishlist shown on the Docs tab; ask Claude Code to "build the planned requests" |

Apply changes with `npm run build:api` (it checks the files and stops with a clear message on a mistake). The Docs tab lists every option.

## Housing and videos

```bash
npm run housing        # Zillow Research (ZHVI, ZORI, forecast, inventory), Freddie Mac rates, housing news → data/housing/
npm run videos         # YouTube channel feeds from topic/videos.yaml → data/videos.json
npm --prefix ../the-deployer run deployer -- housing-coords --pack "$PWD"   # one time: map positions for metros
```

Both run in the daily Action after the defense collector; if a source is down, the previous day's data stays. Cash flow uses flat assumptions (25% down, the current 30-year rate, 45% of rent for costs), adjustable on the page and in `topic/site.yaml`. Metro numbers are averages; it's research support, not investment advice. Videos are embedded from YouTube, never downloaded; TikTok and Instagram aren't collected because they offer no public feeds and don't allow scraping.

Free lookups: `npm run kb -- housing`, `metros --sort grossYield --largest 100`, `metro "Cleveland"`, `housing-news rents --state FL`, `videos drones --shorts 1`. Ask ANU has matching tools and two new modes (Housing: where to buy, Something to watch).
## How the daily update works (`npm run collect`)

1. **Collect** (the engine's `src/collect.ts`, with the feeds in `topic/sources.yaml`): reads RSS feeds from Breaking Defense, DefenseScoop, Defense News, The War Zone, Air & Space Forces, USNI News, SpaceNews, GovConWire, Defense One, the Department of War, Defence Blog and ExecutiveGov, keeping articles from the last 3 days. C4ISRNET is skipped because those headlines already arrive via Defense News. CSIS's RSS file is a 2016 archive, so it is skipped too. GovConWire is read through its Feedburner URL because the site's own feed returns 403.
2. **Sort**: scored keyword rules tag each article with sectors (AI, drones, space, missile defense, counter-drone, minerals, policy…) and a type (contract, funding, policy, deal…). A type is left off when the headline doesn't support one. Personnel moves and other noise are dropped; duplicates are removed by URL and headline.
3. **Brief**: if there's no brief for today yet, it picks the five strongest stories across different sectors (deals, contracts and policy first), writes a "why it matters" from that story's actor, program and figure (or leaves it off when the sector match is weak), titles the brief from the lead story, adds the next date on the calendar, and an idea to build. Each run records per-feed item counts in `data/feed-health.json` and flags a feed that has been empty, stale, or only a duplicate for several days.
4. **Publish** (the engine's `build-api`): writes `public/api/v1/`, commits `data/`, and deploys `public/` to GitHub Pages.

Runs daily at 14:00 UTC (9:00 New York time in winter, 10:00 in summer). Run it by hand with `gh workflow run "Daily brief"`.

## API

| Endpoint | Contents |
|---|---|
| `brief/latest.json` | Today's morning brief |
| `brief/<YYYY-MM-DD>.json` | A past brief |
| `briefs.json` | Index of all briefs |
| `updates.json` | Every sourced update, newest first |
| `sectors.json` | The 20 sector briefs |
| `catalysts.json` | Upcoming dated events |
| `companies.json`, `research.json`, `ideas.json` | Directory, library, build ideas |
| `all.json` | Everything above in one file (what the site loads) |

## Local use

```bash
npm ci
npm run collect        # fetch news, add updates, write today's brief if missing
npm run build:api      # rebuild public/api/v1 from data/
npx serve public       # view the site locally
```

`DESK_DATE=YYYY-MM-DD` sets the date; `LOOKBACK_DAYS=N` changes how far back it reads (default 3).

## Ask ANU online, free (GitHub only)

Everything runs on GitHub, for free, with nothing to install, no extra accounts, no keys and no payments:

1. Open **https://johnnyohay.github.io/the-deployer/anu/app/** (or "Ask ANU →" on the site), pick your focus in the dropdowns and type a question.
2. ANU opens a pre-filled GitHub issue titled "Ask ANU: …". Click **Submit new issue**.
3. Within about a minute, `.github/workflows/ask.yml` answers in a comment, and the answer also appears in the app. Reply on the issue to ask a follow-up.

Each reply has the answer, sources with links, a **second-opinion fact-check** by a different model (every claim marked supported, not in evidence or contradicted, plus a 0-100 score), and a ready-made prompt to paste into **free Grok** (grok.com) for an independent check.

The models are **GitHub Models**, free with any GitHub account and called with the workflow's built-in token (`permissions: models: read`). The free tier allows a limited number of requests per day; if it runs out, ANU says so and works again the next day. The data comes from this repo, and nothing is stored on your device.

## Running ANU on your own computer (optional)

An agent that answers questions and gives advice using everything stored in `data/`. **It's free by default:** answers come from an open-source model running on your own computer through [Ollama](https://ollama.com), with no account, no API key and nothing sent to a paid service.

```bash
brew install ollama && brew services start ollama   # one time: install and run Ollama in the background
ollama pull qwen3.5:9b                              # one time: download the model (7.6 GB)
npm run app                                         # builds the UI and opens http://localhost:8787
```

A good answer takes 30–60 seconds on an Apple M-series Mac ("Quick" depth is faster). Use a different local model with `OLLAMA_MODEL=qwen3.5:27b npm run app` (smarter, slower, needs more memory). Small local models can still get details wrong, so check the evidence list under each answer.

**Optional, paid:** if you ever set `ANTHROPIC_API_KEY`, ANU switches to Claude, which is stronger and adds web search. Force either with `ANU_ENGINE=ollama` or `ANU_ENGINE=claude`.

- **Focus panel (dropdowns):** what you want (Teach me, What's new, Advise me, Company deep dive, Compare), sector, company, time range, answer depth (Quick / Standard / Deep), and research sources (your data, + AI research papers; + web with Claude).
- **Suggested questions** change with your focus; today's brief stories are one click away.
- **Conversation:** answers stream in, show which lookups ANU made, and list the evidence (dated, sourced updates) behind each answer. Follow-up questions keep the context; "New conversation" starts fresh.
- **Context panel:** the selected sector's state, money, watch list, upcoming events, companies and latest news, or the selected company's profile, all read straight from `data/` with no API cost.

The Ask app's code is the engine's (`../the-deployer/app/`).

**Command line:** `npm run ask -- "What should I build in counter-drone?"`, or `npm run ask` for a conversation (same free local model; `--web` works only with Claude).

**Free lookups (no API key):** `npm run kb -- <overview|updates|sector|companies|events|research|ideas|brief|semantic|related|papers> [query] [--sector id] …` prints JSON from `data/` (and Hugging Face Papers).

**In Claude Code:** `.claude/agents/anu.md` defines a `anu` subagent that answers from the same data through `npm run kb`, using your Claude Code plan instead of the API. Ask Claude Code to "use the anu agent" in this repo.

### Hugging Face models (free, run locally)

- **Semantic search** with [`bge-small-en-v1.5`](https://huggingface.co/Xenova/bge-small-en-v1.5): ANU finds updates, companies, research and ideas by meaning, so "cheap ways to stop drone swarms" finds microwave and interceptor stories with none of those words. Keyword and meaning scores are blended in update search, and `semantic_search` / `related_updates` are extra agent tools. Vectors are cached in `.hf-cache/` and only new items are embedded.
- **Company tagging** with [`bert-base-NER`](https://huggingface.co/Xenova/bert-base-NER): the daily collector tags the companies each story mentions (matched to the directory's spelling; governments, militaries and publishers are filtered out). `npm run enrich` backfills stored updates.
- **Research papers** from [Hugging Face Papers](https://huggingface.co/papers): the `search_papers` tool and the sector panel pull recent arXiv research on the technology behind a trend. Pick the sources in the app's "Research sources" dropdown.

The models run on your CPU through `@huggingface/transformers` (ONNX). The first run downloads about 150 MB of weights; no Hugging Face account or key is needed (set `HF_TOKEN` only if you hit rate limits on Papers search).

How it works (in the engine): `src/kb.ts` holds the read-only queries; `src/hf.ts` and `src/semantic.ts` run the Hugging Face models; `src/anu.ts` gives them as tools to the local Ollama model (or to Claude Opus 5.5 via the SDK's tool runner when a key is set); `src/server.ts` streams answers to the React app in `app/`.

## Optional: Claude-written briefs (`npm run daily:claude`)

The engine's `src/daily.ts` and `src/pipeline.ts` research the news with Claude and web search and write richer briefs. That uses the paid Claude API (`ANTHROPIC_API_KEY`), so it is **not** part of the daily job. If a Claude-written brief exists for a date, the free collector leaves it alone.

## The Claude-hosted version

`public/index.html` is the same page published as a Claude artifact. Inside Claude it reads and writes the artifact's own database and offers Ask and a private notebook. Elsewhere it reads `api/v1/all.json` and is read-only.
