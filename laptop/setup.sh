#!/usr/bin/env bash
# Sets up Project Log on this laptop. No sudo needed, and it is safe to run again.
#   bash setup.sh                     the app, dock icon and shortcut
#   bash setup.sh "/path/to/project"  the same, plus the commit prompt for that project
#   bash setup.sh --remove            takes it all off again
set -euo pipefail
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST="$HOME/.local/share/project-log"
DESKTOP="$HOME/.local/share/applications/project-log.desktop"
URL="${PROJECT_LOG_URL:-https://makamadams2008-wq.github.io/project-log/}"
KEY="${PROJECT_LOG_KEY:-<Control><Alt>n}"
START="# >>> project-log >>>"; END="# <<< project-log <<<"

gnome() { # add|remove: dock icon and keyboard shortcut
  command -v gsettings >/dev/null || return 0
  /usr/bin/python3 - "$1" "$DEST/open.sh" "$KEY" <<'PY'
import ast, json, subprocess, sys
mode, cmd, key = sys.argv[1:]
def g(*a): return subprocess.run(["gsettings", *a], capture_output=True, text=True)
def edit(schema, k, item):
    r = g("get", schema, k)
    if r.returncode: return print(f"Couldn't set {'the dock icon' if k == 'favorite-apps' else 'the keyboard shortcut'}: this isn't a GNOME desktop.")
    now = ast.literal_eval(r.stdout.strip().removeprefix("@as "))
    new = [x for x in now if x != item] if mode == "remove" else now + [item] * (item not in now)
    if new != now: g("set", schema, k, str(new))
edit("org.gnome.shell", "favorite-apps", "project-log.desktop")
media = "org.gnome.settings-daemon.plugins.media-keys"
path = "/org/gnome/settings-daemon/plugins/media-keys/custom-keybindings/project-log/"
one = f"{media}.custom-keybinding:{path}"
if mode == "add":
    for k, v in (("name", "New project note"), ("command", f"'{cmd}' '#new'"), ("binding", key)): g("set", one, k, json.dumps(v))
edit(media, "custom-keybindings", path)
if mode == "remove": g("reset-recursively", one)
PY
}
strip_hook() { [ -f "$1" ] && sed -i "/^$START\$/,/^$END\$/d" "$1" || true; }

if [ "${1:-}" = "--remove" ]; then
  gnome remove
  if [ -f "$DEST/hooks" ]; then
    while IFS= read -r h; do
      strip_hook "$h"
      # Delete the hook file if nothing but the first line is left
      if [ -f "$h" ] && ! tail -n +2 "$h" | grep -q '[^[:space:]]'; then rm -f "$h"; fi
    done < "$DEST/hooks"
  fi
  rm -rf "$DEST" "$DESKTOP"
  echo "Removed. Your notes and tickets are still on GitHub."; exit 0
fi

mkdir -p "$DEST" "$(dirname "$DESKTOP")"
install -m 755 "$SRC/commit-hook.sh" "$SRC/notify.py" "$SRC/open.sh" "$DEST/"
install -m 644 "$SRC/../docs/assets/icon-512.png" "$DEST/icon.png"
printf '%s' "${URL%/}/" > "$DEST/url"
host="${URL#*://}"; host="${host%/}"
cat > "$DESKTOP" <<EOF
[Desktop Entry]
Type=Application
Name=Project Log
Comment=Project notes and tickets
Exec="$DEST/open.sh"
Icon=$DEST/icon.png
Categories=Utility;
StartupWMClass=chrome-${host/\//__}_-Default
EOF
gnome add
echo "Project Log is installed. Look for it in the dock, and press Ctrl+Alt+N for a new note."

/usr/bin/python3 -c 'from gi.repository import Gio' 2>/dev/null || echo "The commit prompt also needs:  sudo apt install python3-gi"

for project in "$@"; do
  if ! git -C "$project" rev-parse --git-dir >/dev/null 2>&1; then echo "Not a Git project: $project"; continue; fi
  hook="$(cd "$project" && realpath -m "$(git rev-parse --git-path hooks)")/post-commit"
  mkdir -p "$(dirname "$hook")"
  [ -f "$hook" ] || printf '#!/bin/sh\n' > "$hook"
  if ! head -1 "$hook" | grep -Eq '^#!.*(ba|da|z)?sh([[:space:]]|$)'; then
    echo "Skipped $project: it has a post-commit hook that isn't a shell script."; continue
  fi
  strip_hook "$hook"
  block="$(mktemp)"
  printf '%s\n' "$START" \
    '[ -x "$HOME/.local/share/project-log/commit-hook.sh" ] && setsid "$HOME/.local/share/project-log/commit-hook.sh" "$(git rev-parse HEAD)" >/dev/null 2>&1 </dev/null &' \
    "$END" > "$block"
  sed -i "1r $block" "$hook"; rm -f "$block"
  chmod +x "$hook"
  touch "$DEST/hooks"; grep -qxF "$hook" "$DEST/hooks" || echo "$hook" >> "$DEST/hooks"
  echo "Commit prompt is on for: $project"
done
