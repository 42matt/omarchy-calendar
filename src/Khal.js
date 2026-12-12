.pragma library
.import "Dates.js" as Dates
.import "Markup.js" as Markup

// Running khal and reading what it prints.
//
// khal renders dates with the user's own [locale] formats and has no
// machine-readable timestamp field. `khal printformats` shows how those
// formats render one fixed moment (Saturday 2013-12-21 21:45), which is enough
// to turn each format back into a parser.

var MONTHS = ["january", "february", "march", "april", "may", "june", "july",
  "august", "september", "october", "november", "december"]

var MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July",
  "August", "September", "October", "November", "December"]

var SAMPLE_DATE_TOKENS = [
  ["2013", "(\\d{4})", "Y"],
  ["December", "([A-Za-z]+)", "B"],
  ["Saturday", "[A-Za-z]+", ""],
  ["Dec", "([A-Za-z]+)", "B"],
  ["Sat", "[A-Za-z]+", ""],
  ["12", "(\\d{1,2})", "m"],
  ["21", "(\\d{1,2})", "d"],
  ["13", "(\\d{2})", "y"]
]

var SAMPLE_TIME_TOKENS = [
  ["21", "(\\d{1,2})", "H"],
  ["09", "(\\d{1,2})", "I"],
  ["9", "(\\d{1,2})", "I"],
  ["45", "(\\d{2})", "M"],
  ["00", "(\\d{2})", "S"],
  ["PM", "([AaPp][Mm])", "p"],
  ["pm", "([AaPp][Mm])", "p"]
]

function escapeRegex(text) {
  return text.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&")
}

// Turn a rendered sample into { regex, fields }. Tokens are matched longest
// first at each position so "2013" wins over "13" and "December" over "Dec".
function compileSample(sample, tokens) {
  var pattern = ""
  var fields = []
  var i = 0
  while (i < sample.length) {
    var matched = null
    for (var t = 0; t < tokens.length; t++) {
      var tok = tokens[t][0]
      if (sample.substr(i, tok.length) !== tok) continue
      if (!matched || tok.length > matched[0].length) matched = tokens[t]
    }
    if (matched) {
      pattern += matched[1]
      if (matched[2]) fields.push(matched[2])
      i += matched[0].length
    } else {
      var ch = sample.charAt(i)
      pattern += /\s/.test(ch) ? "\\s*" : escapeRegex(ch)
      i++
    }
  }
  return { regex: new RegExp("^\\s*" + pattern + "\\s*$"), fields: fields }
}

function parseFormats(text) {
  var lines = String(text || "").split("\n")
  var samples = {}
  for (var i = 0; i < lines.length; i++) {
    var m = lines[i].match(/^\s*([a-z]+):\s?(.*)$/)
    if (m) samples[m[1]] = m[2]
  }
  if (!samples.longdateformat || !samples.timeformat) return null
  var time = compileSample(samples.timeformat, SAMPLE_TIME_TOKENS)
  var date = compileSample(samples.longdateformat, SAMPLE_DATE_TOKENS)
  var result = {
    date: date,
    time: time,
    // Kept to write dates back in the same format; see formatKhalDate.
    longdate: samples.longdateformat,
    // Show times the way the user's khal shows them.
    use24h: time.fields.indexOf("p") === -1,
    error: ""
  }
  // The parsers must read khal's own sample back as 2013-12-21 21:45. A
  // format they cannot follow (non-English month names, localized AM/PM
  // markers) fails here, loudly, rather than dropping events or shifting
  // them by twelve hours.
  var d = parseDate(samples.longdateformat, date, new Date(2013, 11, 21).getTime())
  var t = parseTime(samples.timeformat, time)
  if (!d || d.year !== 2013 || d.month !== 12 || d.day !== 21)
    result.error = "Unsupported khal date format \"" + samples.longdateformat + "\". Set longdateformat = %Y-%m-%d in khal's [locale] section."
  else if (!t || t.hour !== 21 || t.minute !== 45)
    result.error = "Unsupported khal time format \"" + samples.timeformat + "\". Set timeformat = %H:%M in khal's [locale] section."
  return result
}

// The reverse of parseDate: render a day the way khal's longdateformat would,
// by swapping each field of the sample for the same field of `ms`. khal only
// reads dates on the command line in the user's own formats, so this is how
// a range starting on an arbitrary day gets asked for.
function formatKhalDate(ms, sample) {
  var d = new Date(ms)
  var values = {
    "2013": String(d.getFullYear()),
    "December": MONTH_NAMES[d.getMonth()],
    "Saturday": Dates.WEEKDAYS[d.getDay()],
    "Dec": MONTH_NAMES[d.getMonth()].substr(0, 3),
    "Sat": Dates.WEEKDAYS[d.getDay()].substr(0, 3),
    "12": Dates.pad(d.getMonth() + 1),
    "21": Dates.pad(d.getDate()),
    "13": Dates.pad(d.getFullYear() % 100)
  }
  var text = String(sample || "")
  var out = ""
  var i = 0
  while (i < text.length) {
    var matched = ""
    for (var t = 0; t < SAMPLE_DATE_TOKENS.length; t++) {
      var tok = SAMPLE_DATE_TOKENS[t][0]
      if (text.substr(i, tok.length) === tok && tok.length > matched.length) matched = tok
    }
    if (matched) {
      out += values[matched]
      i += matched.length
    } else {
      out += text.charAt(i)
      i++
    }
  }
  return out
}

function monthFromName(name) {
  var n = String(name).toLowerCase()
  for (var i = 0; i < MONTHS.length; i++) {
    if (MONTHS[i] === n || MONTHS[i].substr(0, 3) === n.substr(0, 3)) return i + 1
  }
  return 0
}

// `reference` (ms) picks the year for formats that leave it out: the one that
// puts the date nearest to it.
function parseDate(text, compiled, reference) {
  var m = String(text || "").match(compiled.regex)
  if (!m) return null
  var y = 0, mo = 0, d = 0
  for (var i = 0; i < compiled.fields.length; i++) {
    var v = m[i + 1]
    switch (compiled.fields[i]) {
    case "Y": y = parseInt(v, 10); break
    case "y": y = 2000 + parseInt(v, 10); break
    case "m": mo = parseInt(v, 10); break
    case "B": mo = monthFromName(v); break
    case "d": d = parseInt(v, 10); break
    }
  }
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null
  if (!y) {
    var ref = new Date(reference || Date.now())
    y = ref.getFullYear()
    var gap = new Date(y, mo - 1, d).getTime() - ref.getTime()
    if (gap > 182 * 86400000) y--
    else if (gap < -182 * 86400000) y++
  }
  return { year: y, month: mo, day: d }
}

function parseTime(text, compiled) {
  var m = String(text || "").match(compiled.regex)
  if (!m) return null
  var h = -1, min = 0, pm = null
  for (var i = 0; i < compiled.fields.length; i++) {
    var v = m[i + 1]
    switch (compiled.fields[i]) {
    case "H": case "I": h = parseInt(v, 10); break
    case "M": min = parseInt(v, 10); break
    case "S": break
    case "p": pm = v.toLowerCase() === "pm"; break
    }
  }
  if (h < 0) return null
  if (pm !== null) h = (h % 12) + (pm ? 12 : 0)
  if (h > 23 || min > 59) return null
  return { hour: h, minute: min }
}

function toMs(date, time) {
  return new Date(date.year, date.month - 1, date.day,
    time ? time.hour : 0, time ? time.minute : 0, 0, 0).getTime()
}

// Fields requested from `khal list --json`.
var JSON_FIELDS = ["uid", "title", "calendar", "calendar-color", "location",
  "all-day", "start-date-long", "start-time", "end-date-long", "end-time",
  "description", "url", "organizer", "status", "repeat-pattern"]

// Run khal through sh: Quickshell's Process never reports an exit when the
// binary itself is missing, but sh exits 127, which the service can show.
var KHAL_WRAPPER = ["sh", "-c", "command -v khal >/dev/null 2>&1 || exit 127; exec khal \"$@\"", "khal"]

function khalArgs(args) {
  return KHAL_WRAPPER.concat(args)
}

function khalListArgs(days) {
  var args = KHAL_WRAPPER.concat(["list"])
  for (var i = 0; i < JSON_FIELDS.length; i++) args.push("--json", JSON_FIELDS[i])
  args.push("--day-format", "", "today", Math.max(1, days) + "d")
  return args
}

// Events from `startMs` for `days` days, for browsing months other than the
// one the agenda covers.
function khalRangeArgs(startMs, days, formats) {
  var args = KHAL_WRAPPER.concat(["list"])
  for (var i = 0; i < JSON_FIELDS.length; i++) args.push("--json", JSON_FIELDS[i])
  args.push("--day-format", "", formatKhalDate(startMs, formats.longdate), Math.max(1, days) + "d")
  return args
}

// khal prints one JSON array per day that has events. Multi-day events repeat
// on every day they touch, so dedupe on uid + start.
function parseEvents(text, formats) {
  if (!formats) return []
  var out = []
  var seen = {}
  var lines = String(text || "").split("\n")
  for (var l = 0; l < lines.length; l++) {
    var line = lines[l].trim()
    if (line.charAt(0) !== "[") continue
    var rows
    try { rows = JSON.parse(line) } catch (e) { continue }
    for (var r = 0; r < rows.length; r++) {
      var ev = normalizeEvent(rows[r], formats)
      if (!ev || seen[ev.key]) continue
      seen[ev.key] = true
      out.push(ev)
    }
  }
  out.sort(function(a, b) {
    return a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.title.localeCompare(b.title)
  })
  return out
}

// Every event is read again each minute, so no field is kept at any length.
var MAX_TITLE = 500
var MAX_LOCATION = 1000
var MAX_URL = 2048

function normalizeEvent(row, formats) {
  if (!row) return null
  var allDay = String(row["all-day"]) === "True"
  var sd = parseDate(row["start-date-long"], formats.date)
  if (!sd) return null
  var st = allDay ? null : parseTime(row["start-time"], formats.time)
  if (!allDay && !st) return null
  var ed = parseDate(row["end-date-long"], formats.date) || sd
  var et = allDay ? null : parseTime(row["end-time"], formats.time)
  var start = toMs(sd, st)
  // khal reports an all-day event's last day inclusively; end at midnight after it.
  var end = allDay ? toMs(ed, null) + 86400000 : (et ? toMs(ed, et) : start)
  if (end < start) end = start
  var uid = String(row.uid || "")
  var calendar = String(row.calendar || "")
  var url = String(row.url || "").trim()
  var title = Markup.bounded(row.title || "(untitled)", MAX_TITLE)
  return {
    // Events without a UID are told apart by what they show.
    key: calendar + "|" + (uid || title + "|" + end) + "|" + start,
    uid: uid,
    title: title,
    calendar: calendar,
    color: qmlColor(row["calendar-color"]),
    location: Markup.bounded(row.location, MAX_LOCATION),
    // Cleaned only when the event is expanded; see Details.eventDetails.
    description: Markup.bounded(row.description, Markup.MAX_DESCRIPTION),
    url: url.length > MAX_URL ? "" : url,
    organizer: parseOrganizer(row.organizer),
    status: String(row.status || "").toUpperCase(),
    repeating: String(row["repeat-pattern"] || "").trim() !== "",
    allDay: allDay,
    start: start,
    end: end
  }
}

// khal reports colors as #RRGGBB or #RRGGBBAA; QML reads 8 digits as #AARRGGBB.
function qmlColor(value) {
  var c = String(value || "").trim()
  if (/^#[0-9A-Fa-f]{6}$/.test(c)) return c
  if (/^#[0-9A-Fa-f]{8}$/.test(c)) return "#" + c.substr(7, 2) + c.substr(1, 6)
  return ""
}

// khal renders ORGANIZER as "Name (email)" or just "email".
function parseOrganizer(value) {
  var text = String(value || "").trim()
  if (!text) return null
  var person = { name: "", email: text }
  var open = text.lastIndexOf("(")
  if (open !== -1 && text.charAt(text.length - 1) === ")") {
    var email = text.slice(open + 1, -1).trim()
    if (email.indexOf("@") > 0) person = { name: text.slice(0, open).trim(), email: email }
  }
  if (person.name === person.email) person.name = ""
  return person
}
