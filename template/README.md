# My learning hub

One site for everything you want to follow and learn. Each subject gets its own desk, like a personal analyst: a brief every morning from the sources you chose, themes with up-to-date summaries, the names that matter, the numbers, a learning path built from your own documents, and answers to your questions. Built and kept up to date by [The Deployer](https://github.com/Johnnyohay/the-deployer). No code.

## Set up once (5 minutes)

1. **Make your hub:** click **Use this template → Create a new repository** at the top of this page. Make it **public** (GitHub Pages and Actions are free for public repos). This is the only repo you need, however many subjects you add.
2. **Switch on the site:** in your new repo, **Settings → Pages → Source: GitHub Actions**, then **Actions → Daily refresh → Run workflow**. Your hub's home page goes live at `https://<you>.github.io/<repo>/`.
3. **Optional, recommended: a free AI key.** Create one at [console.groq.com/keys](https://console.groq.com/keys) (free, no card), then **Settings → Secrets and variables → Actions → New repository secret**, named `GROQ_API_KEY`. Without it everything still works, with a small free model inside GitHub: slower to write (summaries and lessons take minutes, not seconds) and less sharp.

## Add a subject

On your hub's home page, fill in **Learn something new**: what you want to follow and learn, who it's for, where you're starting from, and (optionally) sources, channels and documents you trust.

1. **Propose:** GitHub opens with your answers filled in; press **Create**. The Deployer drafts the subject (its themes, the words it uses, how Ask should help you) and checks every source it can find against this week's news.
2. **Choose:** the request gets a checklist of sources (news, videos, data series), with how many stories each carried this week. Untick what you don't want and tick **Build**.
3. **Build:** the subject is written from your choices, its first refresh runs, and it appears on your hub.

## Every day after that

Each subject refreshes on its own every morning: news, videos, numbers, your documents, theme briefs, events, names and the next lessons. One subject (or one source) failing never stops the others. Every phase can also be run by hand, for one subject or all: **Actions → Daily refresh → Run workflow**.

## Change, ask, remove

From a subject's card on the home page, or **Issues → New issue**:
- **Change a subject:** in plain words ("also follow X", "drop Y", "go deeper on Z"), and add documents.
- **Ask:** a question about one subject; the answer arrives as a comment, with sources and a fact-check. The Ask page on the site sends your question here.
- **Remove a subject:** deletes it and everything it collected.

Settings are plain text in `subjects/<id>/topic/`; a mistake stops the build with a message naming the line, so the site never breaks.
