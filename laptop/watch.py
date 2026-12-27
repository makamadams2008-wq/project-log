#!/usr/bin/python3
"""Watches your projects and shows "Write a note?" after each commit, whichever app made it.

A click opens a note about the commit. Ignoring it does nothing. It only reads Git's own
history file, so it can never slow down or block a commit.
"""
import base64, json, os, re, subprocess, sys
from gi.repository import Gio, GLib

HERE = os.path.dirname(os.path.abspath(__file__))
NAME, PATH = "org.freedesktop.Notifications", "/org/freedesktop/Notifications"


def git(folder, *args):
    r = subprocess.run(["git", "-C", folder, "-c", "core.quotePath=false", *args], capture_output=True, text=True, errors="replace")
    return r.stdout.strip() if r.returncode == 0 else ""


def repo_name(remote):
    m = re.search(r"github\.com[:/]+([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", remote)
    return f"{m[1]}/{m[2]}" if m else None


def description(body):
    """The commit's description, without the credit lines tools add at the end."""
    return re.sub(r"(\n*^(co-authored-by|signed-off-by):.*$)+\s*\Z", "", body, flags=re.I | re.M).strip()[:4000]


def link(repo, sha, title, body, branch, files):
    kept, size = [], 0
    for f in files:
        size += len(f.encode()) + 4
        if size > 12000:
            break
        kept.append(f)
    if len(kept) < len(files):
        kept.append(f"and {len(files) - len(kept)} more")
    data = {"repo": repo, "sha": sha, "title": title[:300], "body": description(body), "branch": branch, "files": kept}
    return "#c=" + base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=False).encode()).decode().rstrip("=")


def notify(bus, title, text, actions=()):
    args = GLib.Variant("(susssasa{sv}i)", ("Project Log", 0, os.path.join(HERE, "icon.png"), title, GLib.markup_escape_text(text),
                                             list(actions), {"desktop-entry": GLib.Variant("s", "project-log")}, -1))
    return bus.call_sync(NAME, PATH, NAME, "Notify", args, GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 10000, None)[0]


class Watcher:
    def __init__(self, bus):
        self.bus, self.links, self.monitors, self.read = bus, {}, [], {}
        bus.signal_subscribe(NAME, NAME, None, PATH, None, Gio.DBusSignalFlags.NONE, self.on_signal)

    def add(self, folder):
        gitdir = git(folder, "rev-parse", "--absolute-git-dir")
        if not gitdir:
            print("Not a Git project, skipped:", folder, flush=True)
            return
        log = os.path.join(gitdir, "logs", "HEAD")
        self.read[log] = os.path.getsize(log) if os.path.exists(log) else 0
        m = Gio.File.new_for_path(log).monitor_file(Gio.FileMonitorFlags.NONE, None)
        m.connect("changed", lambda *_: self.check(folder, log))
        self.monitors.append(m)
        print("Watching", folder, flush=True)

    def check(self, folder, log):
        try:
            size = os.path.getsize(log)
        except OSError:
            return
        start = self.read[log]
        if size < start:  # Git tidied the file
            self.read[log] = size
            return
        with open(log, "rb") as f:
            f.seek(start)
            new = f.read()
        new = new[: new.rfind(b"\n") + 1]  # whole lines only
        self.read[log] = start + len(new)
        for line in new.decode(errors="replace").splitlines():
            who, _, what = line.partition("\t")
            if re.match(r"commit( \(initial\))?: ", what):  # not pulls, merges, rebases or amended commits
                try:
                    self.prompt(folder, who.split(" ")[1])
                except Exception as e:
                    print("Couldn't show the prompt:", e, flush=True)

    def prompt(self, folder, sha):
        repo = repo_name(git(folder, "remote", "get-url", "origin"))
        if not repo:
            print("No GitHub address for", folder, flush=True)
            return
        title = git(folder, "log", "-1", "--format=%s", sha)
        files = [f for f in git(folder, "diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha).split("\n") if f]
        where = link(repo, sha, title, git(folder, "log", "-1", "--format=%b", sha), git(folder, "symbolic-ref", "--short", "-q", "HEAD"), files)
        n = notify(self.bus, "Write a note about this commit?", title, ["default", "Write note", "write", "Write note"])
        self.links[n] = where
        print("Prompted for", sha[:7], flush=True)

    def on_signal(self, _c, _s, _p, _i, signal, params):
        if signal == "ActionInvoked" and params[0] in self.links:
            subprocess.Popen([os.path.join(HERE, "open.sh"), self.links.pop(params[0])], start_new_session=True)
        elif signal == "NotificationClosed":
            GLib.timeout_add(1000, lambda: self.links.pop(params[0], None) and False)


def main():
    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    if sys.argv[1:] == ["--hello"]:
        notify(bus, "The commit prompt is on", "You'll see one like this after each commit.")
        return
    w = Watcher(bus)
    with open(os.path.join(HERE, "projects")) as f:
        for folder in f.read().splitlines():
            if folder:
                w.add(folder)
    GLib.MainLoop().run()


if __name__ == "__main__":
    main()
