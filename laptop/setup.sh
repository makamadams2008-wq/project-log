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
UNIT="$HOME/.config/systemd/user/project-log.service"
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
remove_hooks() { # the first version used Git hooks
  [ -f "$DEST/hooks" ] || return 0
  while IFS= read -r h; do
    [ -f "$h" ] || continue
    sed -i "/^$START\$/,/^$END\$/d" "$h"
    # Delete the hook file if nothing but the first line is left
    if ! tail -n +2 "$h" | grep -q '[^[:space:]]'; then rm -f "$h"; fi
  done < "$DEST/hooks"
  rm -f "$DEST/hooks"
}

if [ "${1:-}" = "--remove" ]; then
  gnome remove
  remove_hooks
  systemctl --user disable --now project-log.service 2>/dev/null || true
  rm -rf "$DEST" "$DESKTOP" "$UNIT"
  systemctl --user daemon-reload || true
  echo "Removed. Your notes and tickets are still on GitHub."; exit 0
fi

mkdir -p "$DEST" "$(dirname "$DESKTOP")"
install -m 755 "$SRC/watch.py" "$SRC/open.sh" "$DEST/"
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

remove_hooks
rm -f "$DEST/commit-hook.sh" "$DEST/notify.py"
touch "$DEST/projects"
for project in "$@"; do
  if ! git -C "$project" rev-parse --git-dir >/dev/null 2>&1; then echo "Not a Git project: $project"; continue; fi
  project="$(realpath "$project")"
  grep -qxF "$project" "$DEST/projects" || echo "$project" >> "$DEST/projects"
done
[ -s "$DEST/projects" ] || exit 0

if ! /usr/bin/python3 -c 'from gi.repository import Gio' 2>/dev/null; then
  echo "The commit prompt needs one more thing. Run this, then run setup again:  sudo apt install python3-gi"; exit 1
fi
mkdir -p "$(dirname "$UNIT")"
cat > "$UNIT" <<EOF
[Unit]
Description=Project Log commit prompt
PartOf=graphical-session.target
After=graphical-session.target

[Service]
ExecStart=/usr/bin/python3 "%h/.local/share/project-log/watch.py"
Restart=on-failure
RestartSec=5
KillMode=process

[Install]
WantedBy=graphical-session.target
EOF
systemctl --user daemon-reload
systemctl --user enable project-log.service 2>/dev/null
systemctl --user restart project-log.service
sleep 2
if systemctl --user is-active --quiet project-log.service; then
  echo "The commit prompt is on for:"; sed 's/^/  /' "$DEST/projects"
  /usr/bin/python3 "$DEST/watch.py" --hello && echo "A test notification should be on your screen now."
else
  echo "The commit prompt didn't start. Details:"; journalctl --user -u project-log.service -n 15 --no-pager; exit 1
fi
