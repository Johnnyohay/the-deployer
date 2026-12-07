# The Deployer

One hub, many subjects. You say what you want to follow and learn ("how the semiconductor supply chain works", "retail, supply chain and geopolitics", anything); the Deployer adds it to your hub as its own desk, an ANU for that subject: a brief every morning from the sources you chose, themes with summaries rewritten from the news, the names that matter, the numbers, a learning path built from your own documents, videos, and answers to your questions. It refreshes itself every day and changes when you ask in plain words. No code, and no new repo per subject.

**For users:** start from the template, **[the-deployer-template](https://github.com/Johnnyohay/the-deployer-template)**: one repo is your whole hub.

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

## In this repo

| Folder | What's in it |
|---|---|
| `src/` | The engine: wizard, change, collector, curator, AI layer, source discovery, JSON API, Ask agent |
| `site/`, `app/` | The hub's home page (`hub.html`), each subject's pages and the Ask app, all drawn from the packs |
| `template/` | The hub repo a user gets: request forms (Learn, Change, Ask, Remove) and workflows (subjects, daily, ask); published as the-deployer-template |
| `.github/actions/setup` | Shared setup step every user workflow calls: installs this engine at the same version and an AI |
| `packs/anu-defense-housing` | ANU as a pack, with its own hand-made pages in `site/` |
| `test/golden` | Recorded feeds and ANU's own output: `npm test` checks the engine still does exactly what ANU does |
