#!/usr/bin/python3
"""Shows "Write a note?" after a commit. A click opens a note about it. Ignoring it does nothing."""
import base64, json, os, re, subprocess, sys

HERE = os.path.dirname(os.path.abspath(__file__))
WAIT = 4 * 3600  # seconds the notification stays clickable


def repo_name(remote):
    m = re.search(r"github\.com[:/]+([\w.-]+)/([\w.-]+?)(?:\.git)?/?$", remote)
    return f"{m[1]}/{m[2]}" if m else None


def description(body):
    """The commit's description, without the credit lines tools add at the end."""
    return re.sub(r"(\n*^(co-authored-by|signed-off-by):.*$)+\s*\Z", "", body, flags=re.I | re.M).strip()[:4000]


def link(sha, title, branch, repo, files, body):
    names = [f for f in files.split("\n") if f]
    kept, size = [], 0
    for f in names:
        size += len(f.encode()) + 4
        if size > 12000:
            break
        kept.append(f)
    if len(kept) < len(names):
        kept.append(f"and {len(names) - len(kept)} more")
    data = {"repo": repo, "sha": sha, "title": title[:300], "branch": branch, "files": kept, "body": description(body)}
    return "#c=" + base64.urlsafe_b64encode(json.dumps(data, ensure_ascii=False).encode()).decode().rstrip("=")


def main():
    sha, title, branch, remote, files, body = sys.argv[1:7]
    repo = repo_name(remote)
    if not repo:
        return
    import gi
    from gi.repository import Gio, GLib

    bus = Gio.bus_get_sync(Gio.BusType.SESSION)
    loop = GLib.MainLoop()
    path, name = "/org/freedesktop/Notifications", "org.freedesktop.Notifications"
    state = {"id": None}

    def on_signal(_c, _s, _p, _i, signal, params):
        if params[0] != state["id"]:
            return
        if signal == "ActionInvoked":
            subprocess.Popen([os.path.join(HERE, "open.sh"), link(sha, title, branch, repo, files, body)], start_new_session=True)
        if signal in ("ActionInvoked", "NotificationClosed"):
            loop.quit()

    bus.signal_subscribe(name, name, None, path, None, Gio.DBusSignalFlags.NONE, on_signal)
    icon = os.path.join(HERE, "icon.png")
    text = GLib.markup_escape_text(title)
    hints = {"desktop-entry": GLib.Variant("s", "project-log")}
    args = GLib.Variant("(susssasa{sv}i)", ("Project Log", 0, icon, "Write a note about this commit?", text,
                                             ["default", "Write note", "write", "Write note"], hints, -1))
    state["id"] = bus.call_sync(name, path, name, "Notify", args, GLib.VariantType("(u)"), Gio.DBusCallFlags.NONE, 10000, None)[0]
    GLib.timeout_add_seconds(WAIT, loop.quit)
    loop.run()


if __name__ == "__main__":
    main()
