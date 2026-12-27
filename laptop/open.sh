#!/usr/bin/env bash
# Opens Project Log in its own window. Optional first argument: the part after the address, such as "#new".
here="$(cd "$(dirname "$0")" && pwd)"
url="$(cat "$here/url")${1:-}"
for b in google-chrome google-chrome-stable chromium chromium-browser brave-browser microsoft-edge; do
  if command -v "$b" >/dev/null; then exec "$b" --app="$url"; fi
done
exec xdg-open "$url"
