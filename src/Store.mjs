import ICAL from "./vendor/ical.mjs"
import * as Recur from "./Recur.mjs"

// The calendar itself: .ics files in, events out, and the file changes that
// add, edit, delete and import events. No file access here; the caller reads
// and writes. Runs in a worker (worker.mjs), so nothing an invite contains can
// hold up the shell, and under node for the tests.
//
// Events this writes use times without a zone: 09:00 stays 09:00 across clock
// changes, and Fossify Calendar reads them in the phone's own zone.

const PRODID = "-//42matt//omarchy-calendar//EN"
const DAY = 86400
const MAX_OCCURRENCES = 20000
const MAX_TITLE = 500, MAX_LOCATION = 1000, MAX_DESCRIPTION = 8192, MAX_URL = 2048, MAX_GUESTS = 200

// Same as Markup.bounded, which a worker cannot import.
function bounded(value, max) {
  const text = String(value || "")
  if (text.length <= max) return text
  let end = max
  while (end > 0 && !/\s/.test(text.charAt(end))) end--
  if (end > 0) return text.slice(0, end) + " …"
  const code = text.charCodeAt(max - 1)
  return text.slice(0, code >= 0xD800 && code <= 0xDBFF ? max - 1 : max) + "…"
}

// ---------------------------------------------------------------- reading

// One VCALENDAR component holding everything in `text`. A line or event that
// cannot be read is left out rather than losing the whole file; `damaged`
// says so, and such a file is never written back.
export function parseCalendar(text) {
  text = String(text || "").replace(/^\ufeff/, "")
  try {
    const roots = ICAL.parse(text)
    const all = Array.isArray(roots[0]) ? roots : [roots]
    const first = new ICAL.Component(all[0])
    if (all.every(root => root[0] === "vcalendar")) {
      for (const extra of all.slice(1))
        for (const child of new ICAL.Component(extra).getAllSubcomponents()) first.addSubcomponent(child)
      return { cal: first, damaged: all.length > 1 }
    }
  } catch (e) { /* read what can be read, below */ }

  const cal = new ICAL.Component("vcalendar")
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n")
  let block = null, name = ""
  for (const line of lines) {
    if (!block) {
      const begin = line.match(/^BEGIN:(VEVENT|VTIMEZONE)\s*$/i)
      if (begin) { name = begin[1].toUpperCase(); block = [line.trim()] }
      else if (/^PRODID:/i.test(line)) cal.updatePropertyWithValue("prodid", line.slice(7).trim())
      continue
    }
    if (!/^[A-Za-z0-9-]+[;:]/.test(line)) continue
    block.push(line)
    if (line.trim().toUpperCase() !== "END:" + name) continue
    try { cal.addSubcomponent(new ICAL.Component(ICAL.parse(block.join("\r\n")))) } catch (e) { /* skip it */ }
    block = null
  }
  return { cal, damaged: true }
}

// A DATE or DATE-TIME as jCal text: { day, wall, isDate, utc }.
function readMoment(text) {
  const m = String(text || "").match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}):(\d{2})(Z?))?/)
  if (!m) return null
  const day = Recur.dayNumber(+m[1], +m[2], +m[3])
  const isDate = m[4] === undefined
  return { day, wall: day * DAY + (isDate ? 0 : +m[4] * 3600 + +m[5] * 60 + +m[6]), isDate, utc: m[7] === "Z" }
}

function jcalValues(prop) { return prop.jCal.slice(3) }

function propMoment(prop) {
  if (!prop) return null
  const moment = readMoment(jcalValues(prop)[0])
  if (moment) moment.tzid = prop.getParameter("tzid") || ""
  return moment
}

function textOf(vevent, name) {
  const value = vevent.getFirstPropertyValue(name)
  return value === null || value === undefined ? "" : String(value)
}

// Wall time on this computer, both ways.
function localMs(wall) {
  const day = Math.floor(wall / DAY), c = Recur.civil(day), s = wall - day * DAY
  return new Date(c.y, c.m - 1, c.d, Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60).getTime()
}

function localWall(ms) {
  const d = new Date(ms)
  return Recur.dayNumber(d.getFullYear(), d.getMonth() + 1, d.getDate()) * DAY
    + d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()
}

const UTC = [{ utc: -1e15, offset: 0, before: 0 }]

function isFossify(cal) {
  return /\/\/(Fossify|Simple Mobile Tools)\/\//.test(textOf(cal, "prodid"))
}

function pad(n, width) { return String(n).padStart(width || 2, "0") }

function dateText(day) {
  const c = Recur.civil(day)
  return pad(c.y, 4) + "-" + pad(c.m) + "-" + pad(c.d)
}

function momentText(wall, isDate, utc) {
  const day = Math.floor(wall / DAY), s = wall - day * DAY
  if (isDate) return dateText(day)
  return dateText(day) + "T" + pad(Math.floor(s / 3600)) + ":" + pad(Math.floor(s / 60) % 60) + ":" + pad(s % 60) + (utc ? "Z" : "")
}

function makeProperty(name, wall, isDate, tzid, utc) {
  return new ICAL.Property([name, tzid && !isDate && !utc ? { tzid } : {}, isDate ? "date" : "date-time", momentText(wall, isDate, utc)])
}

function setMoment(vevent, name, wall, isDate, tzid, utc) {
  vevent.removeAllProperties(name)
  vevent.addProperty(makeProperty(name, wall, isDate, tzid, utc))
}

// Fossify writes every timed event in UTC, even repeating ones, so a weekly
// 09:00 would move to 08:00 when the clocks change. It also writes the days
// left out of a repeat as bare dates. Both are put right here: the start
// becomes local time, as it was on the phone.
function fixFossify(vevent) {
  const startProp = vevent.getFirstProperty("dtstart")
  const start = propMoment(startProp)
  if (!start || start.isDate || !vevent.getFirstProperty("rrule")) return
  if (start.utc) {
    for (const name of ["dtstart", "dtend"]) {
      const moment = propMoment(vevent.getFirstProperty(name))
      if (moment && moment.utc) setMoment(vevent, name, localWall(moment.wall * 1000), false)
    }
  }
  const wall = propMoment(vevent.getFirstProperty("dtstart")).wall
  const skipped = []
  for (const prop of vevent.getAllProperties("exdate"))
    for (const value of jcalValues(prop)) { const moment = readMoment(value); if (moment) skipped.push(moment.day) }
  vevent.removeAllProperties("exdate")
  for (const day of skipped) vevent.addProperty(makeProperty("exdate", day * DAY + ((wall % DAY) + DAY) % DAY, false))
}

// "#RRGGBB" from the signed number Fossify stores colors as.
function fossifyColor(text) {
  if (!/^-?\d{1,10}$/.test(text)) return ""
  return "#" + ((parseInt(text, 10) >>> 0) & 0xffffff).toString(16).padStart(6, "0")
}

function person(prop) {
  return { name: bounded(prop.getParameter("cn"), 200), email: bounded(String(jcalValues(prop)[0] || "").replace(/^mailto:/i, "").trim(), 320) }
}

// A short, stable name for a UID (cyrb53).
export function hash(text) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    h1 = Math.imul(h1 ^ ch, 2654435761)
    h2 = Math.imul(h2 ^ ch, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (h2 >>> 0).toString(16).padStart(8, "0") + (h1 >>> 0).toString(16).padStart(8, "0")
}

export class StoreError extends Error {}

export function createStore() {
  let systemZones = {}     // name -> POSIX TZ text, then the built zone
  let sources = []         // { id, name, color, editable, path }
  let files = new Map()    // path -> { path, source, text, cal, damaged, entries }
  let clockSignature = ""

  // The zone for a TZID, or null for times to read on this computer's clock.
  // The system's data comes first: it is right for dates far from the event's.
  function zoneFor(cal, tzid, cache) {
    if (!tzid) return null
    if (cache[tzid] !== undefined) return cache[tzid]
    const known = systemZones[tzid] !== undefined ? systemZones[tzid] : systemZones[tzid.replace(/^.*\/([^/]+\/[^/]+)$/, "$1")]
    let zone = known ? Recur.posixZone(known) : null
    if (!zone) {
      for (const vtimezone of cal.getAllSubcomponents("vtimezone"))
        if (textOf(vtimezone, "tzid") === tzid) { zone = embeddedZone(vtimezone); break }
    }
    return cache[tzid] = zone
  }

  function embeddedZone(vtimezone) {
    const changes = []
    for (const part of vtimezone.getAllSubcomponents()) {
      const start = propMoment(part.getFirstProperty("dtstart"))
      const from = part.getFirstPropertyValue("tzoffsetfrom"), to = part.getFirstPropertyValue("tzoffsetto")
      if (!start || !from || !to) continue
      const ruleProp = part.getFirstProperty("rrule")
      const rule = ruleProp ? Recur.readRule(jcalValues(ruleProp)[0]) : null
      const until = rule && rule.until ? readMoment(rule.until) : null
      changes.push({ start: start.wall, from: from.toSeconds(), to: to.toSeconds(), rule, until: until ? until.wall : 0 })
      for (const prop of part.getAllProperties("rdate").slice(0, 400))
        for (const value of jcalValues(prop)) {
          const moment = readMoment(value)
          if (moment) changes.push({ start: moment.wall, from: from.toSeconds(), to: to.toSeconds(), rule: null })
        }
    }
    return changes.length ? Recur.buildZone(changes) : null
  }

  // ms for a wall time in an event's zone (null: this computer's).
  function toMs(wall, zone) { return zone ? Recur.wallToUtc(zone, wall) * 1000 : localMs(wall) }
  function toWall(ms, zone) { return zone ? ms / 1000 + Recur.offsetAtUtc(zone, ms / 1000) : localWall(ms) }

  function timing(cal, vevent, cache) {
    const start = propMoment(vevent.getFirstProperty("dtstart"))
    if (!start) return null
    const zone = start.utc ? UTC : start.isDate ? null : zoneFor(cal, start.tzid, cache)
    const end = propMoment(vevent.getFirstProperty("dtend"))
    let length = 0
    if (end) {
      if (start.isDate) length = end.wall - start.wall
      else {
        const endZone = end.utc ? UTC : zoneFor(cal, end.tzid, cache)
        length = (toMs(end.wall, endZone) - toMs(start.wall, zone)) / 1000
      }
    } else {
      const duration = vevent.getFirstPropertyValue("duration")
      if (duration && typeof duration.toSeconds === "function") length = duration.toSeconds()
    }
    if (start.isDate) length = Math.max(DAY, Math.ceil(length / DAY) * DAY)
    return { start, zone, length: Math.max(0, length) }
  }

  // What every occurrence of a VEVENT shares, and the list of its starts,
  // filled in as far ahead as anyone has asked to look.
  function readEntry(file, vevent, index, cache) {
    const when = timing(file.cal, vevent, cache)
    if (!when) return null
    const recurrence = vevent.getFirstProperty("recurrence-id")
    const entry = {
      file, vevent, index, when,
      uid: textOf(vevent, "uid").trim(),
      original: null, starts: [], more: null,
      repeating: false, info: null
    }
    if (recurrence) {
      const moment = propMoment(recurrence)
      if (!moment) return null
      const zone = moment.utc ? UTC : moment.isDate ? null : zoneFor(file.cal, moment.tzid, cache)
      entry.original = { ms: toMs(moment.wall, zone), day: moment.isDate ? moment.day : null }
      entry.repeating = true
    }
    entry.starts.push(when.start.wall)
    if (recurrence) return entry

    const rules = [], extra = []
    for (const prop of vevent.getAllProperties("rrule")) {
      const rule = Recur.readRule(jcalValues(prop)[0])
      if (rule) rules.push(rule)
    }
    for (const prop of vevent.getAllProperties("rdate")) {
      for (const value of jcalValues(prop)) {
        const moment = readMoment(Array.isArray(value) ? value[0] : value)
        if (moment) extra.push(moment.isDate ? moment.day * DAY + when.start.wall - when.start.day * DAY : moment.wall)
      }
    }
    entry.repeating = vevent.getFirstProperty("rrule") !== null || extra.length > 0
    if (rules.length) {
      entry.starts = []
      entry.more = repeatWalls(when, rules[0])
    }
    for (const wall of extra) if (entry.starts.indexOf(wall) === -1) entry.starts.push(wall)
    entry.skipped = { ms: {}, day: {} }
    for (const prop of vevent.getAllProperties("exdate")) {
      const tzid = prop.getParameter("tzid")
      for (const value of jcalValues(prop)) {
        const moment = readMoment(value)
        if (!moment) continue
        if (moment.isDate) entry.skipped.day[moment.day] = true
        else entry.skipped.ms[toMs(moment.wall, moment.utc ? UTC : zoneFor(file.cal, tzid, cache))] = true
      }
    }
    return entry
  }

  // The starts of a repeat as wall times, one per call; null at the end.
  function repeatWalls(when, rule) {
    const next = Recur.ruleDays(when.start.day, rule)
    const time = when.start.wall - when.start.day * DAY
    const until = rule.until ? readMoment(rule.until) : null
    let count = 0
    return function() {
      if (rule.count && count >= rule.count) return null
      if (count++ >= MAX_OCCURRENCES) return null
      const day = next()
      if (day === null) return null
      const wall = day * DAY + time
      if (until) {
        if (until.isDate || when.start.isDate) { if (day > until.day) return null }
        else if (until.utc ? toMs(wall, when.zone) > until.wall * 1000 : wall > until.wall) return null
      }
      return wall
    }
  }

  function extend(entry, toWallTime) {
    while (entry.more) {
      const last = entry.last
      if (last !== undefined && last > toWallTime) return
      const wall = entry.more()
      if (wall === null) { entry.more = null; return }
      entry.last = wall
      if (entry.starts.indexOf(wall) === -1 || entry.starts.length > 500) entry.starts.push(wall)
    }
  }

  function readEntries(file) {
    const cache = {}
    file.entries = []
    const vevents = file.cal.getAllSubcomponents("vevent")
    for (let i = 0; i < vevents.length; i++) {
      let entry = null
      try { entry = readEntry(file, vevents[i], i, cache) } catch (e) { /* unreadable: not shown */ }
      if (entry) file.entries.push(entry)
    }
    // Occurrences changed on their own replace the one they came from.
    const changed = {}
    for (const entry of file.entries) if (entry.original) (changed[entry.uid] || (changed[entry.uid] = [])).push(entry.original)
    for (const entry of file.entries) if (!entry.original) entry.replaced = changed[entry.uid] || []
  }

  function occurrences(entry, from, to) {
    const { when } = entry
    // A day either way covers any zone; exact times are checked below.
    if (entry.more) extend(entry, to / 1000 + 2 * DAY)
    const low = from / 1000 - when.length - 2 * DAY, high = to / 1000 + 2 * DAY
    const out = []
    for (const wall of entry.starts) {
      if (wall < low || wall > high) continue
      const start = toMs(wall, when.zone)
      const end = when.start.isDate ? localMs(wall + when.length) : start + when.length * 1000
      if (start >= to || Math.max(end, start + 1) <= from) continue
      if (entry.skipped) {
        const day = Math.floor(wall / DAY)
        if (entry.skipped.ms[start] || entry.skipped.day[day]) continue
        if (entry.replaced.some(o => o.ms === start || o.day === day)) continue
      }
      out.push({ start, end })
    }
    return out
  }

  function describe(entry) {
    if (entry.info) return entry.info
    const v = entry.vevent
    const url = textOf(v, "url").trim()
    const organizerProp = v.getFirstProperty("organizer")
    const organizer = organizerProp ? person(organizerProp) : null
    const attendees = []
    for (const prop of v.getAllProperties("attendee").slice(0, MAX_GUESTS)) {
      if (String(prop.getParameter("cutype") || "INDIVIDUAL").toUpperCase() !== "INDIVIDUAL") continue
      const guest = person(prop)
      guest.status = String(prop.getParameter("partstat") || "NEEDS-ACTION").toUpperCase()
      guest.organizer = !!organizer && guest.email.toLowerCase() === organizer.email.toLowerCase()
      attendees.push(guest)
    }
    return entry.info = {
      title: bounded(textOf(v, "summary").trim() || "(untitled)", MAX_TITLE),
      location: bounded(textOf(v, "location"), MAX_LOCATION),
      description: bounded(textOf(v, "description"), MAX_DESCRIPTION),
      url: url.length > MAX_URL ? "" : url,
      status: textOf(v, "status").toUpperCase(),
      color: fossifyColor(textOf(v, "x-fossify-color")) || fossifyColor(textOf(v, "x-fossify-category-color"))
        || fossifyColor(textOf(v, "x-smt-category-color")),
      organizer, attendees,
      conference: bounded(textOf(v, "x-microsoft-skypeteamsmeetingurl").trim(), MAX_URL)
    }
  }

  function sourceOf(file) { return sources.find(s => s.id === file.source) || null }

  // Times on this computer's clock change meaning when its time zone does.
  function checkClock() {
    if (typeof Date.timeZoneUpdated === "function") Date.timeZoneUpdated()
    const year = new Date().getFullYear()
    let signature = ""
    for (let m = 0; m < 12; m++) signature += new Date(year, m, 1).getTimezoneOffset() + " "
    if (clockSignature && signature !== clockSignature) files.forEach(readEntries)
    clockSignature = signature
  }

  // ------------------------------------------------------------- the store

  function load(nextSources, list) {
    checkClock()
    sources = nextSources
    const next = new Map()
    let damaged = 0
    for (const item of list) {
      let file = files.get(item.path)
      if (!file || file.text !== item.text || file.source !== item.source) {
        const parsed = parseCalendar(item.text)
        if (isFossify(parsed.cal)) for (const v of parsed.cal.getAllSubcomponents("vevent")) {
          try { fixFossify(v) } catch (e) { /* left as it is */ }
        }
        file = { path: item.path, source: item.source, text: item.text, cal: parsed.cal, damaged: parsed.damaged, entries: [] }
        readEntries(file)
      }
      if (file.damaged) damaged++
      next.set(item.path, file)
    }
    files = next
    return { files: files.size, damaged }
  }

  function query(from, to) {
    checkClock()
    const out = [], seen = {}
    files.forEach(file => {
      const source = sourceOf(file)
      if (!source) return
      for (const entry of file.entries) {
        for (const at of occurrences(entry, from, to)) {
          const info = describe(entry)
          const key = source.id + "|" + (entry.uid || info.title + "|" + at.end) + "|" + at.start
          if (seen[key]) continue
          seen[key] = true
          out.push({
            key, uid: entry.uid, title: info.title, calendar: source.name, color: info.color || source.color || "",
            location: info.location, description: info.description, url: info.url, status: info.status,
            repeating: entry.repeating, allDay: entry.when.start.isDate, start: at.start, end: at.end,
            ics: { conference: info.conference, url: info.url, description: "", organizer: info.organizer, attendees: info.attendees },
            editable: source.editable && !file.damaged,
            ref: { path: file.path, uid: entry.uid, index: entry.index, start: entry.original ? entry.original.ms : at.start, changed: !!entry.original }
          })
        }
      }
    })
    out.sort(compareEvents)
    return out
  }

  // ------------------------------------------------------------- changes

  function find(ref) {
    const file = files.get(ref.path)
    const entry = file && file.entries.find(e => e.index === ref.index && e.uid === ref.uid)
    if (!entry) throw new StoreError("That event has changed or is gone.")
    if (file.damaged || !sourceOf(file) || !sourceOf(file).editable) throw new StoreError("This calendar is read-only.")
    const master = entry.original ? file.entries.find(e => !e.original && e.uid === entry.uid) : entry
    return { file, entry, master }
  }

  // A change works on a copy, so a write that fails changes nothing here.
  function copyOf(file) { return new ICAL.Component(JSON.parse(JSON.stringify(file.cal.jCal))) }

  function finish(file, cal) {
    const left = cal.getAllSubcomponents("vevent").length + cal.getAllSubcomponents("vtodo").length
    return [{ path: file.path, old: file.text, text: left ? cal.toString() + "\r\n" : null }]
  }

  function nowWall(nowMs) { return Math.floor(nowMs / 1000) }

  function stamp(vevent, nowMs) {
    setMoment(vevent, "dtstamp", nowWall(nowMs), false, "", true)
    setMoment(vevent, "last-modified", nowWall(nowMs), false, "", true)
    const sequence = vevent.getFirstPropertyValue("sequence")
    if (sequence !== null) vevent.updatePropertyWithValue("sequence", (parseInt(sequence, 10) || 0) + 1)
  }

  function setText(vevent, name, value) {
    vevent.removeAllProperties(name)
    if (value) vevent.addPropertyWithValue(name, String(value))
  }

  // What the form shows. `one`: just this occurrence; otherwise the event the
  // repeat starts with.
  function read(ref, one) {
    const { entry, master } = find(ref)
    const source = one || !master ? entry : master
    const info = describe(source)
    const wall = source.when.start.wall
    const start = one ? (entry.original ? toMs(wall, source.when.zone) : ref.start) : toMs(wall, source.when.zone)
    const allDay = source.when.start.isDate
    return {
      title: textOf(source.vevent, "summary"), location: textOf(source.vevent, "location"),
      notes: textOf(source.vevent, "description"),
      allDay, start, end: allDay ? localMs(localWall(start) + source.when.length) : start + source.when.length * 1000,
      calendar: source.file.source, color: info.color,
      repeat: one || !master ? null : simpleRepeat(master)
    }
  }

  // The form's version of a repeat: { freq, interval, days, until, count }, or
  // custom when the rule says more than the form can.
  function simpleRepeat(entry) {
    const props = entry.vevent.getAllProperties("rrule")
    if (props.length === 0) return entry.vevent.getFirstProperty("rdate") ? { freq: "custom" } : { freq: "" }
    const raw = jcalValues(props[0])[0], rule = Recur.readRule(raw)
    const custom = { freq: "custom" }
    if (!rule || props.length > 1 || entry.vevent.getFirstProperty("rdate")) return custom
    const start = Recur.civil(entry.when.start.day)
    if (rule.byyearday.length || rule.bysetpos.length) return custom
    if (rule.bymonthday.length && (rule.freq === "DAILY" || rule.freq === "WEEKLY" || rule.bymonthday.join() !== String(start.d))) return custom
    if (rule.bymonth.length && (rule.freq !== "YEARLY" || rule.bymonth.join() !== String(start.m))) return custom
    if (rule.byday.length && (rule.freq !== "WEEKLY" || rule.byday.some(b => b.nth))) return custom
    const until = rule.until ? readMoment(rule.until) : null
    return {
      freq: rule.freq, interval: rule.interval, count: rule.count,
      days: rule.byday.length ? rule.byday.map(b => b.weekday) : rule.freq === "WEEKLY" ? [Recur.weekday(entry.when.start.day)] : [],
      until: until ? localMs(Math.floor((until.utc ? localWall(until.wall * 1000) : until.wall) / DAY) * DAY) : 0
    }
  }

  function applyRepeat(vevent, repeat, startWall, isDate) {
    if (!repeat || repeat.freq === "custom") return
    vevent.removeAllProperties("rrule")
    vevent.removeAllProperties("rdate")
    if (!repeat.freq) return
    const rule = { freq: repeat.freq }
    if (repeat.interval > 1) rule.interval = repeat.interval
    if (repeat.freq === "WEEKLY") {
      // The first event is always one of its own repeats.
      const days = repeat.days.slice(), first = Recur.weekday(Math.floor(startWall / DAY))
      if (days.indexOf(first) === -1) days.push(first)
      rule.byday = days.sort((a, b) => (a + 6) % 7 - (b + 6) % 7).map(d => Recur.WEEKDAYS[d])
    }
    if (repeat.count > 0) rule.count = repeat.count
    else if (repeat.until > 0) {
      const day = Math.floor(localWall(repeat.until) / DAY)
      rule.until = momentText(isDate ? day * DAY : day * DAY + DAY - 1, isDate, false)
    }
    vevent.addProperty(new ICAL.Property(["rrule", {}, "recur", rule]))
  }

  function applyText(vevent, form) {
    setText(vevent, "summary", form.title)
    setText(vevent, "location", form.location)
    setText(vevent, "description", form.notes)
  }

  // Start and end from the form, in the zone the event already had. A changed
  // repeat drags the days it skips along with it.
  function applyTimes(vevent, when, form) {
    const allDay = !!form.allDay
    const keepZone = !allDay && !when.start.isDate && (when.zone || when.start.utc)
    const zone = keepZone ? when.zone : null, tzid = keepZone ? when.start.tzid : "", utc = !!keepZone && when.start.utc
    const start = toWall(form.start, zone), end = toWall(Math.max(form.end, form.start), zone)
    setMoment(vevent, "dtstart", allDay ? Math.floor(start / DAY) * DAY : start, allDay, tzid, utc)
    vevent.removeAllProperties("duration")
    setMoment(vevent, "dtend", allDay ? Math.max(Math.ceil(end / DAY), Math.floor(start / DAY) + 1) * DAY : end, allDay, tzid, utc)
    return { start, zone, tzid, utc, allDay }
  }

  function moveOccurrences(components, when, after) {
    const shift = Math.floor(after.start / DAY) - when.start.day
    const time = after.allDay ? 0 : after.start - Math.floor(after.start / DAY) * DAY
    for (const vevent of components) {
      for (const name of ["exdate", "recurrence-id"]) {
        const days = []
        for (const prop of vevent.getAllProperties(name)) {
          for (const value of jcalValues(prop)) {
            const moment = readMoment(value)
            if (!moment) continue
            // As a day in the event's own zone, whatever zone it was written in.
            const own = moment.isDate || moment.utc === when.start.utc ? moment.day
              : Math.floor(toWall(toMs(moment.wall, moment.utc ? UTC : when.zone), when.zone) / DAY)
            days.push(own + shift)
          }
        }
        vevent.removeAllProperties(name)
        for (const day of days) vevent.addProperty(makeProperty(name, day * DAY + time, after.allDay, after.tzid, after.utc))
      }
    }
  }

  function sameUid(cal, uid) { return cal.getAllSubcomponents("vevent").filter(v => textOf(v, "uid").trim() === uid) }

  function newCalendar() {
    const cal = new ICAL.Component("vcalendar")
    cal.updatePropertyWithValue("version", "2.0")
    cal.updatePropertyWithValue("prodid", PRODID)
    return cal
  }

  function join(folder, name) { return folder.replace(/\/+$/, "") + "/" + name }

  // Adds an event. `id` is a random string from the caller.
  function create(form, sourceId, id, nowMs) {
    const source = sources.find(s => s.id === sourceId && s.editable)
    if (!source) throw new StoreError("Choose a calendar to add this to.")
    const cal = newCalendar(), vevent = new ICAL.Component("vevent")
    vevent.addPropertyWithValue("uid", id + "@omarchy-calendar")
    setMoment(vevent, "created", nowWall(nowMs), false, "", true)
    stamp(vevent, nowMs)
    const after = applyTimes(vevent, { start: { isDate: false, utc: false, tzid: "" }, zone: null }, form)
    applyRepeat(vevent, form.repeat, after.start, after.allDay)
    applyText(vevent, form)
    vevent.addPropertyWithValue("status", "CONFIRMED")
    cal.addSubcomponent(vevent)
    return [{ path: join(source.path, id + ".ics"), old: null, text: cal.toString() + "\r\n" }]
  }

  // Changes an event: just one occurrence, or the whole of it.
  function update(ref, form, one, nowMs) {
    const { file, entry, master } = find(ref)
    const cal = copyOf(file), vevents = cal.getAllSubcomponents("vevent")
    const before = read(ref, one)
    const moved = form.start !== before.start || form.end !== before.end || !!form.allDay !== before.allDay

    if (one && entry.repeating) {
      let vevent = vevents[entry.index], when = entry.when
      if (!entry.original) {
        vevent = new ICAL.Component(JSON.parse(JSON.stringify(vevent.jCal)))
        for (const name of ["rrule", "rdate", "exdate", "exrule"]) vevent.removeAllProperties(name)
        const original = toWall(ref.start, when.zone)
        vevent.addProperty(makeProperty("recurrence-id", original, when.start.isDate, when.start.tzid, when.start.utc))
        cal.addSubcomponent(vevent)
        applyTimes(vevent, when, form)
      } else if (moved) applyTimes(vevent, when, form)
      applyText(vevent, form)
      stamp(vevent, nowMs)
      return finish(file, cal)
    }

    const target = master || entry
    const vevent = vevents[target.index]
    let startWall = target.when.start.wall, allDay = target.when.start.isDate
    if (moved) {
      const after = applyTimes(vevent, target.when, form)
      startWall = after.start
      allDay = after.allDay
      if (form.start !== before.start || allDay !== before.allDay) moveOccurrences(sameUid(cal, target.uid), target.when, after)
    }
    const repeat = form.repeat
    if (repeat && repeat.freq !== "custom" && (moved || JSON.stringify(repeat) !== JSON.stringify(before.repeat))) {
      applyRepeat(vevent, repeat, startWall, allDay)
      if (!repeat.freq) {
        vevent.removeAllProperties("exdate")
        for (const other of sameUid(cal, target.uid)) if (other.getFirstProperty("recurrence-id")) cal.removeSubcomponent(other)
      }
    }
    applyText(vevent, form)
    stamp(vevent, nowMs)
    return finish(file, cal)
  }

  function remove(ref, one, nowMs) {
    const { file, entry, master } = find(ref)
    const cal = copyOf(file), vevents = cal.getAllSubcomponents("vevent")
    if (one && entry.repeating && master) {
      const vevent = vevents[master.index], when = master.when
      vevent.addProperty(makeProperty("exdate", toWall(ref.start, when.zone), when.start.isDate, when.start.tzid, when.start.utc))
      stamp(vevent, nowMs)
      if (entry.original) cal.removeSubcomponent(vevents[entry.index])
      return finish(file, cal)
    }
    // Without a UID nothing else can belong to the event.
    const gone = entry.uid && !(one && !master) ? sameUid(cal, entry.uid) : [vevents[entry.index]]
    for (const vevent of gone) cal.removeSubcomponent(vevent)
    return finish(file, cal)
  }

  // ------------------------------------------------------ import and export

  function modified(vevents) {
    let latest = 0
    for (const v of vevents) {
      const moment = propMoment(v.getFirstProperty("last-modified")) || propMoment(v.getFirstProperty("dtstamp"))
      if (moment) latest = Math.max(latest, moment.wall)
    }
    return latest
  }

  // An event's content, without the stamps that change on every export.
  function content(vevents) {
    return vevents.map(v => {
      const copy = new ICAL.Component(JSON.parse(JSON.stringify(v.jCal)))
      copy.removeAllProperties("dtstamp")
      copy.removeAllProperties("last-modified")
      return copy.toString()
    }).sort().join("\n")
  }

  function usedZones(vevents) {
    const out = []
    for (const v of vevents) for (const prop of v.getAllProperties()) {
      const tzid = prop.getParameter("tzid")
      if (tzid && out.indexOf(tzid) === -1) out.push(tzid)
    }
    return out
  }

  // Copies the events of an .ics file into an own calendar, one file each.
  // Events are matched by UID, so importing again updates them; an event
  // edited here since is kept.
  function importText(text, sourceId) {
    const source = sources.find(s => s.id === sourceId && s.editable)
    if (!source) throw new StoreError("There is no calendar to import into.")
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new StoreError("That is not a calendar (.ics) file.")
    const { cal } = parseCalendar(text)
    const fossify = isFossify(cal)
    const groups = {}
    const result = { added: 0, updated: 0, unchanged: 0, kept: 0, skipped: 0, writes: [] }
    result.skipped = (text.match(/^BEGIN:VEVENT\s*$/gim) || []).length - cal.getAllSubcomponents("vevent").length
    for (const v of cal.getAllSubcomponents("vevent")) {
      if (!propMoment(v.getFirstProperty("dtstart"))) { result.skipped++; continue }
      if (fossify) fixFossify(v)
      let uid = textOf(v, "uid").trim()
      if (!uid) {
        uid = hash(content([v])) + "@omarchy-calendar-import"
        v.updatePropertyWithValue("uid", uid)
      }
      (groups["u" + uid] || (groups["u" + uid] = [])).push(v)
    }
    const existing = {}
    files.forEach(file => {
      if (file.source === sourceId) for (const entry of file.entries) if (entry.uid) existing["u" + entry.uid] = file
    })
    for (const key of Object.keys(groups)) {
      const vevents = groups[key], uid = key.slice(1), file = existing[key]
      if (file) {
        const mine = sameUid(file.cal, uid)
        if (content(mine) === content(vevents)) { result.unchanged++; continue }
        if (file.damaged || modified(mine) > modified(vevents)) { result.kept++; continue }
      }
      const out = file ? copyOf(file) : newCalendar()
      if (file) for (const old of sameUid(out, uid)) out.removeSubcomponent(old)
      const zones = usedZones(vevents)
      for (const vtimezone of cal.getAllSubcomponents("vtimezone")) {
        const tzid = textOf(vtimezone, "tzid")
        if (zones.indexOf(tzid) !== -1 && !out.getAllSubcomponents("vtimezone").some(z => textOf(z, "tzid") === tzid))
          out.addSubcomponent(new ICAL.Component(JSON.parse(JSON.stringify(vtimezone.jCal))))
      }
      for (const v of vevents) out.addSubcomponent(new ICAL.Component(JSON.parse(JSON.stringify(v.jCal))))
      result.writes.push({ path: file ? file.path : join(source.path, hash(uid) + ".ics"), old: file ? file.text : null, text: out.toString() + "\r\n" })
      if (file) result.updated++
      else result.added++
    }
    return result
  }

  // Every event of a calendar as one file.
  function exportText(sourceId) {
    const cal = newCalendar(), zones = []
    let events = 0
    files.forEach(file => {
      if (file.source !== sourceId) return
      for (const vtimezone of file.cal.getAllSubcomponents("vtimezone")) {
        const tzid = textOf(vtimezone, "tzid")
        if (zones.indexOf(tzid) !== -1) continue
        zones.push(tzid)
        cal.addSubcomponent(new ICAL.Component(JSON.parse(JSON.stringify(vtimezone.jCal))))
      }
      for (const v of file.cal.getAllSubcomponents("vevent")) {
        cal.addSubcomponent(new ICAL.Component(JSON.parse(JSON.stringify(v.jCal))))
        events++
      }
    })
    return { events, text: cal.toString() + "\r\n" }
  }

  return {
    setZones(zones) { systemZones = zones || {}; files.forEach(readEntries) },
    load, query, read, create, update, remove, importText, exportText
  }
}

export function compareEvents(a, b) {
  return a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || a.title.localeCompare(b.title)
}
