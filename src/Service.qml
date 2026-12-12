import QtQuick
import Quickshell
import Quickshell.Io
import "Agenda.js" as Agenda
import "Dates.js" as Dates
import "Details.js" as Details
import "Holidays.js" as Holidays

// Headless calendar service. Keeps the calendar's .ics files loaded, answers
// what happens when, saves changes, and sends a desktop notification shortly
// before each timed event. Files are read and written by calendar-io.py, and
// parsed in a worker thread (worker.mjs), so neither holds up the shell.
//
// The bar widget reads `events` from here and pushes its settings in through
// configure(); the panel asks for months through loadMonth() and changes
// events through saveEvent() and removeEvent().
Item {
  id: root

  property var manifest: null
  property var shell: null

  // Settings. The bar widget's shell.json entry overrides these; without the
  // widget in the bar, the defaults apply.
  property int leadMinutes: 10
  property bool notifications: true
  property int agendaDays: 7
  property int syncIntervalMinutes: 15
  property string syncCommand: ""
  property string timeFormat: "Match clock"
  property string clockFormat: ""
  property string mapsProvider: "OpenStreetMap"
  property string holidayCountry: ""

  property bool syncAvailable: true
  property bool syncing: false
  property string syncError: ""
  // Held false for the first seconds so the bar widget can deliver the
  // user's settings before anything is notified or synced.
  property bool settled: false
  property string lastError: ""
  property string holidayError: ""
  property double lastRefresh: 0
  property double lastSync: 0
  property var notified: ({})

  readonly property bool use24h: Dates.resolveUse24h(timeFormat, clockFormat)
  readonly property string home: Quickshell.env("HOME")
  readonly property string stateDir: (Quickshell.env("XDG_STATE_HOME") || (home + "/.local/state")) + "/omarchy-calendar"
  readonly property string dataDir: (Quickshell.env("XDG_DATA_HOME") || (home + "/.local/share")) + "/omarchy-calendar"

  // ---------------------------------------------------------------- calendars

  // Files and folders linked from elsewhere: [{ path, folder }].
  property var links: []
  property bool linksReady: false
  property var missing: []
  readonly property var linkColors: ["#6fa8dc", "#8fbf6a", "#d9a05b", "#b58ad6", "#5bbfb5", "#d98ab0"]

  // Every calendar. A linked folder can be changed; a linked file is a copy
  // of something else, such as a phone's export, so it is only read.
  readonly property var sources: [{ id: "own", name: "Personal", path: dataDir + "/events", folder: true, own: true, editable: true, color: "" }]
    .concat(links.map(function(link, i) {
      return {
        id: "link:" + link.path, name: link.path.replace(/\/+$/, "").replace(/^.*\//, "").replace(/\.ics$/i, ""),
        path: link.path, folder: link.folder, own: false, editable: link.folder, color: linkColors[i % linkColors.length]
      }
    }))
  readonly property var editableSources: sources.filter(function(s) { return s.editable })

  // ---------------------------------------------------------------- events

  property var storeEvents: []
  property var holidayYears: ({})
  property double agendaFrom: 0
  property double agendaTo: 0
  readonly property var events: Holidays.merge(storeEvents, Holidays.eventsBetween(holidayYears, holidayCountry, agendaFrom, agendaTo))

  // Events for months browsed in the panel, keyed "yyyy-MM", each stored as
  // { generation, events }. Bumping rangeGeneration marks every month stale
  // without dropping it, so the grid keeps its dots while a month reloads.
  property var monthEvents: ({})
  property int rangeGeneration: 0

  // The last change, while it can still be undone: { label, writes }.
  property var undoable: null
  property bool saving: false

  // The country this computer's clock is set to, as a suggestion.
  property string localCountry: ""

  function clampInt(value, fallback, min, max) {
    var n = parseInt(value, 10)
    if (isNaN(n)) n = fallback
    return Math.max(min, Math.min(max, n))
  }

  function configure(settings) {
    var s = settings || {}
    leadMinutes = clampInt(s.leadMinutes, 10, 0, 240)
    notifications = s.notifications === undefined ? true : !!s.notifications
    agendaDays = clampInt(s.agendaDays, 7, 1, 60)
    syncIntervalMinutes = clampInt(s.syncIntervalMinutes, 15, 0, 1440)
    timeFormat = String(s.timeFormat || "Match clock")
    clockFormat = String(s.format || "")
    mapsProvider = String(s.mapsProvider || "OpenStreetMap")
    holidayCountry = /^[A-Z]{2}$/.test(s.holidayCountry || "") ? s.holidayCountry : ""
    syncCommand = String(s.syncCommand || "")
    // Nothing syncs or notifies until the user's settings are in.
    if (!settled) {
      settled = true
      Qt.callLater(checkNotifications)
    }
  }

  onAgendaDaysChanged: _loadAgenda()

  // ---------------------------------------------------------------- files

  // Runs calendar-io.py. `done` gets its reply, or the raw text with `raw`.
  function io(command, request, done, raw) {
    ioProcess.createObject(root, {
      command: ["sh", "-c", "command -v python3 >/dev/null 2>&1 || exit 127; exec python3 -I \"$@\"", "calendar-io",
        Qt.resolvedUrl("calendar-io.py").toString().replace(/^file:\/\//, "").split("/").map(decodeURIComponent).join("/"), command],
      request: JSON.stringify(request), done: done, raw: !!raw, running: true
    })
  }

  Component {
    id: ioProcess

    Process {
      id: proc
      property string request: ""
      property var done: null
      property bool raw: false
      property string output: ""
      stdinEnabled: true
      onStarted: {
        write(request)
        stdinEnabled = false
      }
      stdout: StdioCollector {
        waitForEnd: true
        onStreamFinished: proc.output = text
      }
      onExited: function(exitCode) {
        var reply = { ok: false, error: exitCode === 127 ? "python3 is not installed." : "Reading the calendar failed (exit " + exitCode + ")." }
        if (exitCode === 0 && !proc.raw) {
          try { reply = JSON.parse(proc.output) } catch (e) { /* keeps the error */ }
        }
        proc.done(exitCode === 0 && proc.raw ? { ok: true, text: proc.output } : reply)
        proc.destroy()
      }
    }
  }

  // ---------------------------------------------------------------- worker

  property var _waiting: ({})
  property int _nextId: 0

  function ask(message, done) {
    message.id = ++_nextId
    _waiting[message.id] = { done: done, since: Date.now() }
    worker.sendMessage(message)
  }

  WorkerScript {
    id: worker
    source: "worker.mjs"
    onMessage: function(reply) {
      var entry = root._waiting[reply.id]
      delete root._waiting[reply.id]
      if (entry) entry.done(reply)
    }
  }

  // ---------------------------------------------------------------- loading

  property bool _scanning: false
  property bool _scanAgain: false
  property string _signature: ""
  // Run once the files as they are now have been read.
  property var _afterScan: []

  function refresh(done) {
    if (typeof done === "function") _afterScan = _afterScan.concat([done])
    if (!linksReady) return
    if (_scanning) {
      _scanAgain = true
      return
    }
    _scanning = true
    var current = sources, finishers = _afterScan
    _afterScan = []
    io("scan", { signature: _signature, sources: current.map(function(s) { return { id: s.id, path: s.path, folder: s.folder, own: s.own } }) }, function(scan) {
      if (!scan.ok) return _scanned(scan.error, finishers)
      ask({ op: "load", scan: scan.text, sources: current }, function(reply) {
        if (!reply.ok) return _scanned(reply.error, finishers)
        _signature = reply.signature
        if (!reply.same) {
          missing = reply.missing
          invalidateMonths()
        }
        _scanned("", finishers)
      })
    }, true)
  }

  function _scanned(error, finishers) {
    _scanning = false
    lastError = error
    if (!error) lastRefresh = Date.now()
    _loadAgenda(function() { for (var i = 0; i < finishers.length; i++) finishers[i]() })
    if (_scanAgain) {
      _scanAgain = false
      refresh()
    }
  }

  function _loadAgenda(done) {
    if (typeof Date.timeZoneUpdated === "function") Date.timeZoneUpdated()
    var from = Dates.startOfDay(Date.now()), to = new Date(from)
    to.setDate(to.getDate() + agendaDays)
    ask({ op: "query", from: from, to: to.getTime() }, function(reply) {
      if (reply.ok) {
        agendaFrom = from
        agendaTo = to.getTime()
        storeEvents = reply.events
        _loadHolidays(new Date(from).getFullYear())
        _loadHolidays(to.getFullYear())
        checkNotifications()
      } else lastError = reply.error
      if (done) done()
    })
  }

  // A refresh the user asked for.
  function reload() {
    _signature = ""
    refresh()
  }

  function refreshOnOpen() {
    invalidateMonths()
    refresh()
  }

  function invalidateMonths() {
    rangeGeneration++
  }

  property var _monthsAsked: ({})

  function loadMonth(year, month) {
    var key = Dates.monthKey(year, month), generation = rangeGeneration
    var entry = monthEvents[key]
    if (entry && entry.generation === generation || _monthsAsked[key] === generation) return
    _monthsAsked[key] = generation
    var range = Dates.monthRange(year, month), end = new Date(range.start)
    end.setDate(end.getDate() + range.days)
    _loadHolidays(new Date(range.start).getFullYear())
    _loadHolidays(end.getFullYear())
    ask({ op: "query", from: range.start, to: end.getTime() }, function(reply) {
      if (!reply.ok || generation !== rangeGeneration) return
      var next = ({})
      for (var k in monthEvents) next[k] = monthEvents[k]
      next[key] = { generation: generation, events: Holidays.merge(reply.events, Holidays.eventsBetween(holidayYears, holidayCountry, range.start, end.getTime())) }
      monthEvents = next
    })
  }

  // ---------------------------------------------------------------- holidays

  property var _holidaysAsked: ({})

  onHolidayCountryChanged: {
    _holidaysAsked = ({})
    holidayYears = ({})
    holidayError = ""
    invalidateMonths()
    _loadAgenda()
  }

  // Once per year and country; a failed request is tried again after an hour.
  function _loadHolidays(year) {
    var country = holidayCountry
    if (!country || _holidaysAsked[year] > Date.now() - 3600000) return
    _holidaysAsked[year] = Date.now()
    io("holidays", { country: country, year: year, folder: dataDir + "/holidays" }, function(reply) {
      if (country !== holidayCountry) return
      if (!reply.ok) {
        holidayError = reply.error
        return
      }
      holidayError = ""
      _holidaysAsked[year] = reply.stale ? Date.now() : Infinity
      if (JSON.stringify(holidayYears[year]) === JSON.stringify(reply.holidays)) return
      var next = ({})
      for (var y in holidayYears) next[y] = holidayYears[y]
      next[year] = reply.holidays
      holidayYears = next
      invalidateMonths()
    })
  }

  // ---------------------------------------------------------------- changes

  // Every `done` below gets an error message, empty when all went well.

  function _randomId() {
    var out = ""
    while (out.length < 24) out += Math.floor(Math.random() * 0x100000000).toString(16)
    return Date.now().toString(16) + "-" + out.slice(0, 24)
  }

  function _commit(reply, label, done) {
    if (!reply.ok) {
      saving = false
      done(reply.error)
      return
    }
    var writes = reply.writes
    if (writes.length === 0) {
      saving = false
      done("")
      return
    }
    io("write", { writes: writes, own: dataDir + "/events", roots: editableSources.map(function(s) { return s.path }) }, function(result) {
      if (result.ok) {
        undoable = label ? { label: label, writes: writes.map(function(w) { return { path: w.path, old: w.text, text: w.old } }) } : null
        undoTimer.restart()
      }
      // Finished once the change shows, so the next one starts from it.
      refresh(function() {
        saving = false
        done(result.ok ? "" : result.error)
      })
    })
  }

  // The form for an event; `one` is just this occurrence of a repeat.
  function readEvent(ref, one, done) {
    ask({ op: "read", ref: ref, one: one }, function(reply) { done(reply.ok ? "" : reply.error, reply.form || null) })
  }

  function saveEvent(ref, one, form, sourceId, done) {
    if (saving) return
    saving = true
    var message = ref
      ? { op: "update", ref: ref, one: one, form: form, now: Date.now() }
      : { op: "create", form: form, source: sourceId, newId: _randomId(), now: Date.now() }
    ask(message, function(reply) { _commit(reply, (ref ? "Changed “" : "Added “") + form.title + "”", done) })
  }

  function removeEvent(ev, one, done) {
    if (saving || !ev || !ev.ref) return
    saving = true
    ask({ op: "remove", ref: ev.ref, one: one, now: Date.now() }, function(reply) { _commit(reply, "Deleted “" + ev.title + "”", done) })
  }

  function undo(done) {
    if (saving || !undoable) return
    saving = true
    var writes = undoable.writes
    undoable = null
    _commit({ ok: true, writes: writes }, "", done)
  }

  Timer {
    id: undoTimer
    interval: 20000
    onTriggered: root.undoable = null
  }

  // ------------------------------------------------------- files from elsewhere

  // Asks for a file or folder: "open", "folder" or "save". `done` gets an
  // error and a path; both are empty when the picker was cancelled.
  function pick(kind, title, done) {
    io("pick", { kind: kind, title: title, name: "calendar.ics" }, function(reply) { done(reply.ok ? "" : reply.error, reply.path || "") })
  }

  function _plural(n, word) { return n + " " + word + (n === 1 ? "" : "s") }

  // `done` gets an error, and what happened in words.
  function importFile(path, done) {
    if (saving) return
    saving = true
    io("read", { path: path }, function(file) {
      if (!file.ok) {
        saving = false
        done(file.error, "")
        return
      }
      ask({ op: "import", file: file.text, source: "own" }, function(reply) {
        var parts = []
        if (reply.ok) {
          if (reply.added) parts.push(reply.added + " added")
          if (reply.updated) parts.push(reply.updated + " updated")
          if (reply.unchanged) parts.push(reply.unchanged + " already here")
          if (reply.kept) parts.push(reply.kept + " kept, as your version is newer")
          if (reply.skipped) parts.push(reply.skipped + " could not be read")
        }
        _commit(reply, reply.ok ? "Imported " + _plural(reply.added + reply.updated, "event") : "", function(error) {
          done(error, error ? "" : parts.length ? "Import: " + parts.join(", ") + "." : "There were no events in that file.")
        })
      })
    }, true)
  }

  function exportFile(path, done) {
    ask({ op: "export", source: "own" }, function(reply) {
      if (!reply.ok) return done(reply.error, "")
      io("save", { path: path, text: reply.text }, function(saved) {
        done(saved.ok ? "" : saved.error, saved.ok ? _plural(reply.events, "event") + " saved to " + saved.path.replace(/^.*\//, "") + "." : "")
      })
    })
  }

  function link(path, done) {
    io("kind", { path: path }, function(reply) {
      if (!reply.ok || (!reply.folder && !reply.file)) return done("There is no such file or folder.", "")
      for (var i = 0; i < sources.length; i++) if (sources[i].path === reply.path) return done("That calendar is already here.", "")
      _setLinks(links.concat([{ path: reply.path, folder: reply.folder }]))
      refresh(function() { done("", "") })
    })
  }

  function unlink(path) {
    _setLinks(links.filter(function(l) { return l.path !== path }))
    refresh()
  }

  function _setLinks(next) {
    links = next
    linksFile.setText(JSON.stringify(next, null, 2) + "\n")
  }

  FileView {
    id: linksFile
    path: root.dataDir + "/links.json"
    atomicWrites: true
    printErrors: false
    onLoaded: {
      var parsed = []
      try { parsed = JSON.parse(text()) } catch (e) { /* none */ }
      if (Array.isArray(parsed)) root.links = parsed.filter(function(l) { return l && typeof l.path === "string" && l.path.charAt(0) === "/" })
        .map(function(l) { return { path: l.path, folder: !!l.folder } })
      root._linksLoaded()
    }
    onLoadFailed: root._linksLoaded()
  }

  function _linksLoaded() {
    if (linksReady) return
    linksReady = true
    refresh()
  }

  // ---------------------------------------------------------------- details

  function details(ev) { return ev ? Details.eventDetails(ev, mapsProvider) : null }

  function openUrl(url) {
    if (Details.isOpenableUrl(url)) Quickshell.execDetached(["xdg-open", String(url)])
  }

  function copyText(text) {
    if (text) Quickshell.execDetached(["wl-copy", "--", String(text)])
  }

  // ---------------------------------------------------------------- notifications

  function checkNotifications() {
    if (!settled || !notifications) return
    var now = Date.now()
    var due = Agenda.dueNotifications(events, now, leadMinutes, notified)
    if (due.length === 0) return
    var next = Agenda.pruneNotified(notified, now)
    for (var i = 0; i < due.length; i++) {
      var ev = due[i]
      Quickshell.execDetached(["omarchy-notification-send", "--app-name", "Calendar",
        "-g", "󰃭", "-u", "normal", Agenda.notificationTitle(ev), Agenda.notificationBody(ev, now, root.use24h)])
      next[ev.key] = ev.start
    }
    notified = next
    notifiedFile.setText(JSON.stringify(next) + "\n")
  }

  // Remember notified events across shell restarts so a reload inside the
  // lead window does not repeat a notification. Loaded keys are merged in,
  // never replacing ones this session has already sent.
  FileView {
    id: notifiedFile
    path: root.stateDir + "/notified.json"
    atomicWrites: true
    printErrors: false
    onLoaded: {
      var parsed = {}
      try { parsed = JSON.parse(text()) || {} } catch (e) { parsed = {} }
      var next = ({})
      for (var k in parsed) next[k] = parsed[k]
      for (var j in root.notified) next[j] = root.notified[j]
      root.notified = next
    }
  }

  Process {
    // Private: both name calendars and events.
    command: ["sh", "-c", "mkdir -p -- \"$@\" && chmod 700 -- \"$@\"", "calendar-dirs", root.stateDir, root.dataDir]
    running: true
    onExited: {
      notifiedFile.reload()
      linksFile.reload()
    }
  }

  // ---------------------------------------------------------------- sync

  function sync() {
    if (syncing || syncCommand.trim() === "") return
    syncing = true
    // A sync that hangs (network stall, a password prompt nobody answers)
    // would otherwise block every later sync. timeout stops everything the
    // command started, not just the sh.
    syncProc.command = ["timeout", "--kill-after=10", "300", "sh", "-c", syncCommand]
    syncProc.running = true
  }

  Process {
    id: syncProc
    onExited: function(exitCode) {
      root.syncing = false
      if (exitCode === 127) {
        // The sync tool is not installed; stop trying until settings change.
        root.syncAvailable = false
        return
      }
      root.syncAvailable = true
      if (exitCode !== 0) {
        // timeout exits 124, or 137 when it had to kill the command.
        root.syncError = exitCode === 124 || exitCode === 137 ? "Sync timed out" : "Sync failed (exit " + exitCode + ")"
        return
      }
      root.syncError = ""
      root.lastSync = Date.now()
      root.refresh()
    }
  }

  onSyncCommandChanged: {
    syncAvailable = true
    syncError = ""
  }

  // ---------------------------------------------------------------- timers

  // Aligned to the top of each minute so notifications land on time. Also
  // notices calendar files changed by something else.
  Timer {
    id: minuteTimer
    interval: 60000 - (Date.now() % 60000) + 1000
    running: true
    repeat: true
    onTriggered: {
      interval = 60000 - (Date.now() % 60000) + 1000
      for (var id in root._waiting)
        if (Date.now() - root._waiting[id].since > 45000) root.lastError = "A calendar file is taking too long to read."
      root.refresh()
    }
  }

  // Fallback for a service running without its bar widget (defaults apply).
  Timer {
    interval: 30000
    running: !root.settled
    onTriggered: {
      root.settled = true
      root.checkNotifications()
    }
  }

  Timer {
    interval: Math.max(1, root.syncIntervalMinutes) * 60000
    running: root.settled && root.syncIntervalMinutes > 0 && root.syncAvailable && root.syncCommand.trim() !== ""
    repeat: true
    triggeredOnStart: true
    onTriggered: root.sync()
  }

  IpcHandler {
    target: "42matt.calendar"

    function refresh(): void { root.reload() }
    function sync(): void { root.sync() }
    function status(): string {
      return JSON.stringify({
        events: root.events.length,
        calendars: root.sources.length,
        missing: root.missing,
        months: Object.keys(root.monthEvents).sort(),
        holidays: Object.keys(root.holidayYears),
        syncing: root.syncing,
        lastSync: root.lastSync,
        lastRefresh: root.lastRefresh,
        error: root.lastError,
        holidayError: root.holidayError,
        syncError: root.syncError
      })
    }
  }

  Component.onCompleted: io("info", {}, function(reply) {
    if (!reply.ok) {
      lastError = reply.error
      return
    }
    localCountry = reply.country
    ask({ op: "zones", zones: reply.zones }, function() {
      invalidateMonths()
      refresh()
    })
  })
}
