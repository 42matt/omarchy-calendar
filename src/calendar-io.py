#!/usr/bin/python3
"""File access for the calendar: one JSON request on stdin, one JSON reply on
stdout. Run by Service.qml as `python3 -I calendar-io.py <command>`.

  info    the system's time zone rules and the country its clock is set to
  scan    the .ics files of every calendar, if anything changed
  write   create, replace or delete .ics files, all or nothing
  pick    the desktop's file picker (xdg-desktop-portal)
  read    one file to import
  save    one exported file
  holidays  a country's public holidays for one year, from date.nager.at
  kind    whether a typed path is a file or a folder
"""
import hashlib
import json
import os
import re
import stat
import sys
import tempfile
import time
import urllib.request

MAX_FILE = 1024 * 1024            # one event's file in a folder
MAX_CALENDAR = 20 * 1024 * 1024   # a whole calendar in one file
MAX_TOTAL = 64 * 1024 * 1024
MAX_FILES = 20000
ZONEINFO = "/usr/share/zoneinfo"


class Failure(Exception):
    pass


def info(_request):
    zones = {}
    for folder, dirs, names in os.walk(ZONEINFO):
        if folder == ZONEINFO:
            dirs[:] = [d for d in dirs if d not in ("posix", "right")]
        for name in names:
            path = os.path.join(folder, name)
            try:
                with open(path, "rb") as f:
                    data = f.read()
            except OSError:
                continue
            if data[:4] != b"TZif":
                continue
            rule = data.rstrip(b"\n").rsplit(b"\n", 1)[-1]
            if 0 < len(rule) < 80 and rule.isascii():
                zones[os.path.relpath(path, ZONEINFO)] = rule.decode("ascii")

    country = ""
    local = os.path.realpath("/etc/localtime")
    if local.startswith(ZONEINFO + "/"):
        local = os.path.relpath(local, ZONEINFO)
        try:
            with open(os.path.join(ZONEINFO, "zone.tab"), encoding="utf-8") as f:
                for line in f:
                    parts = line.rstrip("\n").split("\t")
                    if len(parts) >= 3 and parts[2] == local:
                        country = parts[0]
        except OSError:
            pass
    return {"zones": zones, "country": country}


def ics_files(source):
    """(path, stat) for each file of a calendar, or None when it is missing."""
    path = source["path"]
    if not source.get("folder"):
        try:
            found = os.stat(path)
        except OSError:
            return None
        return [(path, found)] if stat.S_ISREG(found.st_mode) else None
    try:
        with os.scandir(path) as entries:
            out = []
            for entry in entries:
                if entry.name.startswith(".") or not entry.name.lower().endswith(".ics"):
                    continue
                try:
                    if entry.is_file():
                        out.append((entry.path, entry.stat()))
                except OSError:
                    continue
            return sorted(out, key=lambda item: item[0])
    except OSError:
        return None


def scan(request):
    digest = hashlib.sha256()
    missing, skipped, wanted = [], 0, []
    for source in request["sources"]:
        digest.update(json.dumps(source, sort_keys=True).encode())
        files = ics_files(source)
        if files is None:
            # The plugin's own folder does not exist before the first event.
            if not source.get("own"):
                missing.append(source["id"])
            digest.update(b"missing")
            continue
        limit = MAX_FILE if source.get("folder") else MAX_CALENDAR
        for path, found in files:
            digest.update(f"{path}\0{found.st_size}\0{found.st_mtime_ns}\0{found.st_ino}\n".encode("utf-8", "surrogateescape"))
            if found.st_size > limit or len(wanted) >= MAX_FILES:
                skipped += 1
            else:
                wanted.append((source["id"], path, limit))
    signature = digest.hexdigest()
    if signature == request.get("signature"):
        return {"same": True, "signature": signature}

    out, total = [], 0
    for source_id, path, limit in wanted:
        try:
            with open(path, "rb") as f:
                data = f.read(limit + 1)
            text = data.decode("utf-8")
            path.encode("utf-8")
        except (OSError, UnicodeError):
            skipped += 1
            continue
        total += len(data)
        if len(data) > limit or total > MAX_TOTAL:
            skipped += 1
            continue
        out.append({"source": source_id, "path": path, "text": text})
    return {"same": False, "signature": signature, "files": out, "missing": missing, "skipped": skipped}


def put(path, text):
    """Replaces a file in one step, keeping its permissions."""
    folder = os.path.dirname(path)
    handle, temporary = tempfile.mkstemp(prefix=".calendar-", dir=folder)
    try:
        with os.fdopen(handle, "wb") as f:
            f.write(text.encode("utf-8"))
            f.flush()
            os.fsync(f.fileno())
        if os.path.exists(path):
            os.chmod(temporary, stat.S_IMODE(os.stat(path).st_mode))
        os.replace(temporary, path)
    except BaseException:
        if os.path.exists(temporary):
            os.unlink(temporary)
        raise


def current(path):
    try:
        with open(path, "rb") as f:
            return f.read()
    except FileNotFoundError:
        return None


def write(request):
    """Each write names the text it replaces. If any file is not what it was,
    nothing is written: something else, such as a sync, changed it."""
    roots = [os.path.realpath(r) for r in request["roots"]]
    own = os.path.realpath(request["own"])
    writes = request["writes"]
    if any(os.path.realpath(os.path.dirname(w["path"])) == own for w in writes):
        os.makedirs(own, mode=0o700, exist_ok=True)
    for change in writes:
        path = change["path"]
        if os.path.realpath(os.path.dirname(path)) not in roots or not path.endswith(".ics") or os.path.islink(path):
            raise Failure("That file is not in one of your calendars.")
        old = change["old"]
        if current(path) != (None if old is None else old.encode("utf-8")):
            raise Failure("The calendar changed on disk in the meantime. Try again.")
    done = []
    try:
        for change in writes:
            if change["text"] is None:
                os.unlink(change["path"])
            else:
                put(change["path"], change["text"])
            done.append(change)
    except OSError as error:
        for change in reversed(done):
            try:
                if change["old"] is None:
                    os.unlink(change["path"])
                else:
                    put(change["path"], change["old"])
            except OSError:
                pass
        raise Failure(f"Could not save: {error.strerror}") from error
    return {}


def pick(request):
    import gi
    gi.require_version("Gio", "2.0")
    from gi.repository import Gio, GLib

    bus = Gio.bus_get_sync(Gio.BusType.SESSION, None)
    token = f"omarchy_calendar_{os.getpid()}"
    sender = bus.get_unique_name()[1:].replace(".", "_")
    handle = f"/org/freedesktop/portal/desktop/request/{sender}/{token}"
    loop, result = GLib.MainLoop(), {}

    def answered(_bus, _sender, _path, _interface, _signal, parameters):
        code, values = parameters.unpack()
        uris = values.get("uris") or []
        if code == 0 and uris:
            result["path"] = Gio.File.new_for_uri(uris[0]).get_path()
        loop.quit()

    def vanished(*_):
        result["error"] = "The file picker closed unexpectedly."
        loop.quit()

    bus.signal_subscribe("org.freedesktop.portal.Desktop", "org.freedesktop.portal.Request", "Response",
                         handle, None, Gio.DBusSignalFlags.NONE, answered)
    options = {"handle_token": GLib.Variant("s", token), "modal": GLib.Variant("b", False)}
    kind = request["kind"]
    calendars = ("Calendars (.ics)", [(0, "*.ics"), (0, "*.ICS"), (1, "text/calendar")])
    if kind == "folder":
        options["directory"] = GLib.Variant("b", True)
    else:
        options["filters"] = GLib.Variant("a(sa(us))", [calendars, ("All files", [(0, "*")])])
    if kind == "save":
        options["current_name"] = GLib.Variant("s", request.get("name", "calendar.ics"))
    try:
        bus.call_sync("org.freedesktop.portal.Desktop", "/org/freedesktop/portal/desktop",
                      "org.freedesktop.portal.FileChooser", "SaveFile" if kind == "save" else "OpenFile",
                      GLib.Variant("(ssa{sv})", ("", request["title"], options)), None,
                      Gio.DBusCallFlags.NONE, 30000, None)
    except GLib.Error as error:
        raise Failure("The file picker is not available. Type the path instead.") from error
    Gio.bus_watch_name_on_connection(bus, "org.freedesktop.portal.Desktop", Gio.BusNameWatcherFlags.NONE, None, vanished)
    loop.run()
    if "error" in result:
        raise Failure(result["error"])
    return {"path": result.get("path") or ""}


def read(request):
    path = os.path.expanduser(request["path"])
    try:
        if not os.path.isfile(path):
            raise Failure("There is no such file.")
        with open(path, "rb") as f:
            data = f.read(MAX_CALENDAR + 1)
    except OSError as error:
        raise Failure(f"Could not read the file: {error.strerror}") from error
    if len(data) > MAX_CALENDAR:
        raise Failure("That file is too big to import.")
    return {"text": data.decode("utf-8", "replace")}


def save(request):
    path = os.path.expanduser(request["path"])
    if not path.lower().endswith(".ics"):
        path += ".ics"
        if os.path.exists(path):
            raise Failure(f"{os.path.basename(path)} already exists.")
    try:
        put(path, request["text"])
    except OSError as error:
        raise Failure(f"Could not save: {error.strerror}") from error
    return {"path": path}


HOLIDAY_URL = "https://date.nager.at/api/v3/PublicHolidays/{year}/{country}"
HOLIDAY_AGE = 60 * 86400


def holiday_list(data, year):
    """The fields the calendar shows, checked: this comes from the internet."""
    out = []
    for item in json.loads(data)[:200]:
        date, name = item.get("date"), item.get("localName") or item.get("name")
        if "Public" not in (item.get("types") or []) or not isinstance(name, str):
            continue
        if not isinstance(date, str) or not re.fullmatch(rf"{year}-\d\d-\d\d", date):
            continue
        out.append({"date": date, "name": name[:200], "everywhere": item.get("global") is not False})
    return out


def holidays(request):
    country, year = request["country"], int(request["year"])
    if not re.fullmatch(r"[A-Z]{2}", country) or not 1975 <= year <= 2075:
        return {"holidays": []}
    cache = os.path.join(request["folder"], f"{country}-{year}.json")
    saved = None
    try:
        with open(cache, encoding="utf-8") as f:
            saved = json.load(f)
        if time.time() - os.stat(cache).st_mtime < HOLIDAY_AGE:
            return {"holidays": saved}
    except (OSError, ValueError):
        pass
    try:
        with urllib.request.urlopen(HOLIDAY_URL.format(year=year, country=country), timeout=20) as answer:
            found = holiday_list(answer.read(1024 * 1024), year)
    except (OSError, ValueError, AttributeError, TypeError) as error:
        if saved is not None:
            return {"holidays": saved, "stale": True}
        raise Failure("Could not load holidays. They will be tried again later.") from error
    os.makedirs(request["folder"], mode=0o700, exist_ok=True)
    put(cache, json.dumps(found, ensure_ascii=False))
    return {"holidays": found}


def kind(request):
    """What a typed path is, with ~ expanded."""
    path = os.path.realpath(os.path.expanduser(request["path"]))
    return {"path": path, "folder": os.path.isdir(path), "file": os.path.isfile(path)}


COMMANDS = {"info": info, "scan": scan, "write": write, "pick": pick, "read": read, "save": save,
            "holidays": holidays, "kind": kind}


def main():
    try:
        request = json.loads(sys.stdin.buffer.read() or b"{}")
        reply = COMMANDS[sys.argv[1]](request)
        reply["ok"] = True
    except Failure as error:
        reply = {"ok": False, "error": str(error)}
    except OSError as error:
        reply = {"ok": False, "error": error.strerror or str(error)}
    sys.stdout.write(json.dumps(reply))


if __name__ == "__main__":
    main()
