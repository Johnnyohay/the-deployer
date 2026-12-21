#!/usr/bin/env bash
# Releases a change to the engine, everywhere it runs:
#   1. tests, then pushes main and moves the tags hubs install from (v0, next)
#   2. publishes template/ as the-deployer-template (what new hubs start from)
#   3. with --hub <owner>/<repo> [--ref next|v0]: copies the template's workflows into that hub
#   4. with --relay: redeploys that hub's relay (needs `npx wrangler login` once)
# Usage: npm run release -- [--hub Johnnyohay/learning-hub --ref next] [--relay]
set -euo pipefail
cd "$(dirname "$0")/.."
HUB=""; REF="v0"; RELAY=""
while [ $# -gt 0 ]; do case "$1" in --hub) HUB="$2"; shift 2 ;; --ref) REF="$2"; shift 2 ;; --relay) RELAY=1; shift ;; *) echo "Unknown: $1"; exit 1 ;; esac; done
TEMPLATE_REPO="${TEMPLATE_REPO:-Johnnyohay/the-deployer-template}"
WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT

[ -z "$(git status --porcelain)" ] || { echo "Commit your changes first."; exit 1; }
npm test
git push -q origin HEAD:main
git tag -f v0 >/dev/null && git tag -f next >/dev/null && git push -qf origin v0 next
echo "✓ engine pushed; v0 and next at $(git rev-parse --short HEAD)"

gh repo clone "$TEMPLATE_REPO" "$WORK/template" -- -q
rsync -a --delete --exclude .git template/ "$WORK/template/"
( cd "$WORK/template" && git add -A && { git diff --cached --quiet && echo "✓ template already current" || { git commit -qm "Sync from the engine ($(git -C "$OLDPWD" rev-parse --short HEAD))" && git push -q && echo "✓ template published"; }; } )

if [ -n "$HUB" ]; then
  gh repo clone "$HUB" "$WORK/hub" -- -q
  for f in template/.github/workflows/*.yml; do sed "s/setup@v0/setup@$REF/" "$f" > "$WORK/hub/.github/workflows/$(basename "$f")"; done
  ( cd "$WORK/hub" && git add -A .github/workflows && { git diff --cached --quiet && echo "✓ $HUB workflows already current" || { git commit -qm "Workflows from The Deployer ($REF)" && git push -q && echo "✓ $HUB workflows updated"; }; } )
  gh workflow run publish.yml -R "$HUB" >/dev/null && echo "✓ $HUB republishing"
  if [ -n "$RELAY" ]; then
    cid=$(gh api "repos/$HUB/contents/hub.yaml" -H 'accept: application/vnd.github.raw+json' | sed -n 's/^googleClientId:[[:space:]]*//p')
    npx tsx src/cli.ts relay --repo "$HUB" ${cid:+--google-client-id "$cid"}
  fi
fi
