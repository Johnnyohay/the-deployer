#!/usr/bin/env bash
# Builds every hub in hubs/ into _site/ (one folder per hub, and a list of hubs at the top).
# Used by publish.yml and by the request job, which deploys a new subject itself.
set -uo pipefail
cd "$(git rev-parse --show-toplevel)"
mkdir -p _site
list=""
for d in hubs/*/; do
  h=$(basename "$d")
  if [ -f "$d/hub.yaml" ]; then
    (cd "$d" && deployer hub site) || { echo "::error::Couldn't build $h"; continue; }
  elif [ -f "$d/topic/topic.yaml" ]; then
    (cd "$d" && deployer build-api && deployer build-app) || { echo "::error::Couldn't build $h"; continue; }
  else continue; fi
  cp -R "$d/public" "_site/$h"
  name=$( (sed -n 's/^name:[[:space:]]*//p' "$d/hub.yaml" 2>/dev/null; sed -n 's/^  name:[[:space:]]*//p' "$d/topic/site.yaml" 2>/dev/null) | head -1 | tr -d '"')
  list="$list<li><a href=\"$h/\">${name:-$h}</a></li>"
done
# "Run it on your computer": the page the README's QR code opens.
mkdir -p _site/run && cp site/run.html _site/run/index.html && cp site/run-qr.svg _site/run/
printf '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>The Deployer</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:640px;margin:60px auto;padding:0 20px;color:#111}a{color:#4f46e5;font-weight:600;font-size:18px}li{margin:8px 0}</style></head><body><h1>The Deployer</h1><p>Hubs running here:</p><ul>%s</ul></body></html>\n' "$list" > _site/index.html
