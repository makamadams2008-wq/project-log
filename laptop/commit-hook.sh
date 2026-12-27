#!/bin/sh
# Started in the background after a commit. Gathers the details and asks for a notification.
sha="$1"
dir="$(dirname "$0")"
gitdir="$(git rev-parse --absolute-git-dir)" || exit 0
[ -d "$gitdir/rebase-merge" ] || [ -d "$gitdir/rebase-apply" ] && exit 0   # no prompts during a rebase
title="$(git log -1 --format=%s "$sha")"
body="$(git log -1 --format=%b "$sha")"
branch="$(git symbolic-ref --short -q HEAD)"
remote="$(git remote get-url origin 2>/dev/null)" || exit 0
files="$(git -c core.quotePath=false diff-tree --no-commit-id --name-only -r --root "$sha")"

# Apps installed as Flatpaks (GitHub Desktop, for one) run hooks in a sandbox, so step outside it.
host=""
[ -n "$FLATPAK_ID" ] && host="flatpak-spawn --host"
# Snap apps such as VS Code leave settings behind that break system programs.
exec $host env -u GTK_PATH -u GTK_EXE_PREFIX -u GIO_MODULE_DIR -u GDK_PIXBUF_MODULE_FILE -u GDK_PIXBUF_MODULEDIR \
  -u GSETTINGS_SCHEMA_DIR -u LD_LIBRARY_PATH -u LOCPATH -u PYTHONHOME -u PYTHONPATH \
  /usr/bin/python3 "$dir/notify.py" "$sha" "$title" "$branch" "$remote" "$files" "$body"
