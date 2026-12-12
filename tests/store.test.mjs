// Run with: TZ=Europe/Warsaw node --test tests/
process.env.TZ = "Europe/Warsaw"
import test from "node:test"
import assert from "node:assert/strict"
import { createStore } from "../src/Store.mjs"
import * as Recur from "../src/Recur.mjs"

const NOW = Date.UTC(2026, 11, 12, 12)
const at = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime()
const ics = (body, head = "") => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\n" + head + body.trim().split("\n").join("\r\n") + "\r\nEND:VCALENDAR\r\n"
const vevent = body => "BEGIN:VEVENT\n" + body.trim() + "\nEND:VEVENT\n"
const SOURCES = [
  { id: "own", name: "Personal", path: "/own", editable: true, color: "" },
  { id: "phone", name: "Phone", path: "/phone.ics", editable: false, color: "#112233" }
]
const ZONES = { "Europe/Warsaw": "CET-1CEST,M3.5.0,M10.5.0/3", "America/New_York": "EST5EDT,M3.2.0,M11.1.0" }

// A store with an in-memory disk, so writes can be applied and read back.
function setup(files = {}) {
  const store = createStore(), disk = { ...files }
  store.setZones(ZONES)
  const reload = () => store.load(SOURCES, Object.keys(disk).map(path => ({ path, text: disk[path], source: path.startsWith("/own/") ? "own" : "phone" })))
  reload()
  const apply = writes => {
    for (const w of writes) {
      assert.equal(disk[w.path] === undefined ? null : disk[w.path], w.old)
      if (w.text === null) delete disk[w.path]
      else disk[w.path] = w.text
    }
    reload()
  }
  return { store, disk, apply, list: (from, to) => store.query(from, to), starts: (from, to) => store.query(from, to).map(e => stamp(e.start)) }
}
const stamp = ms => { const d = new Date(ms); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].join("-") + " " + String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0") }
const form = extra => ({ title: "Gym", location: "", notes: "", allDay: false, start: at(2026, 12, 14, 18), end: at(2026, 12, 14, 19), repeat: { freq: "" }, ...extra })

test("adds an event and reads it back", () => {
  const s = setup()
  s.apply(s.store.create(form({ title: "Święto; a, b\nc", notes: "x\ny", location: "Rynek 1" }), "own", "abc", NOW))
  const [ev] = s.list(at(2026, 12, 14), at(2026, 12, 15))
  assert.equal(ev.title, "Święto; a, b\nc")
  assert.equal(ev.description, "x\ny")
  assert.equal(ev.start, at(2026, 12, 14, 18))
  assert.equal(ev.end, at(2026, 12, 14, 19))
  assert.equal(ev.editable, true)
  assert.match(s.disk["/own/abc.ics"], /DTSTART:20261214T180000\r\n/)
  assert.match(s.disk["/own/abc.ics"], /LAST-MODIFIED:20261212T120000Z/)
  assert.equal(s.list(at(2026, 12, 15), at(2026, 12, 16)).length, 0)
})

test("adds an all-day event spanning days", () => {
  const s = setup()
  s.apply(s.store.create(form({ allDay: true, start: at(2026, 12, 24), end: at(2026, 12, 27) }), "own", "a", NOW))
  const [ev] = s.list(at(2026, 12, 26), at(2026, 12, 27))
  assert.equal(ev.allDay, true)
  assert.equal(ev.end, at(2026, 12, 27))
  assert.match(s.disk["/own/a.ics"], /DTEND;VALUE=DATE:20261227/)
})

test("repeats daily, weekly, monthly and yearly, with an end", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: { freq: "DAILY", interval: 2, days: [], until: at(2026, 12, 18), count: 0 } }), "own", "d", NOW))
  assert.deepEqual(s.starts(at(2026, 12, 1), at(2027, 2, 1)), ["2026-12-14 18:00", "2026-12-16 18:00", "2026-12-18 18:00"])
  const w = setup()
  w.apply(w.store.create(form({ repeat: { freq: "WEEKLY", interval: 1, days: [3], until: 0, count: 4 } }), "own", "w", NOW))
  assert.deepEqual(w.starts(at(2026, 12, 1), at(2027, 2, 1)), ["2026-12-14 18:00", "2026-12-16 18:00", "2026-12-21 18:00", "2026-12-23 18:00"])
  const y = setup()
  y.apply(y.store.create(form({ allDay: true, start: at(2028, 2, 29), end: at(2028, 3, 1), repeat: { freq: "YEARLY", interval: 1, days: [], until: 0, count: 0 } }), "own", "y", NOW))
  assert.deepEqual(y.starts(at(2028, 1, 1), at(2037, 1, 1)), ["2028-2-29 00:00", "2032-2-29 00:00", "2036-2-29 00:00"])
})

test("keeps the wall time of a repeat across clock changes", () => {
  const s = setup()
  s.apply(s.store.create(form({ start: at(2026, 3, 27, 9), end: at(2026, 3, 27, 10), repeat: { freq: "DAILY", interval: 1, days: [], until: 0, count: 4 } }), "own", "d", NOW))
  assert.deepEqual(s.starts(at(2026, 3, 1), at(2026, 4, 30)), ["2026-3-27 09:00", "2026-3-28 09:00", "2026-3-29 09:00", "2026-3-30 09:00"])
})

const WEEKLY = { freq: "WEEKLY", interval: 1, days: [1], until: 0, count: 4 }
const range = [at(2026, 12, 1), at(2027, 3, 1)]

test("deletes one occurrence, then all of them", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: WEEKLY }), "own", "r", NOW))
  s.apply(s.store.remove(s.list(...range)[1].ref, true, NOW))
  assert.deepEqual(s.starts(...range), ["2026-12-14 18:00", "2026-12-28 18:00", "2027-1-4 18:00"])
  s.apply(s.store.remove(s.list(...range)[1].ref, false, NOW))
  assert.deepEqual(s.disk, {})
})

test("edits one occurrence, again, and then deletes it", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: WEEKLY }), "own", "r", NOW))
  const second = () => s.list(...range)[1]
  const f = s.store.read(second().ref, true)
  assert.equal(f.start, at(2026, 12, 21, 18))
  assert.equal(f.repeat, null)
  s.apply(s.store.update(second().ref, { ...f, title: "Late", start: at(2026, 12, 22, 20), end: at(2026, 12, 22, 21) }, true, NOW))
  assert.deepEqual(s.starts(...range), ["2026-12-14 18:00", "2026-12-22 20:00", "2026-12-28 18:00", "2027-1-4 18:00"])
  assert.equal(second().title, "Late")
  s.apply(s.store.update(second().ref, { ...s.store.read(second().ref, true), title: "Later" }, true, NOW))
  assert.equal(second().title, "Later")
  assert.equal(second().start, at(2026, 12, 22, 20))
  s.apply(s.store.remove(second().ref, true, NOW))
  assert.deepEqual(s.starts(...range), ["2026-12-14 18:00", "2026-12-28 18:00", "2027-1-4 18:00"])
})

test("moving a whole repeat moves its skipped and changed days too", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: WEEKLY }), "own", "r", NOW))
  s.apply(s.store.remove(s.list(...range)[1].ref, true, NOW))
  const third = s.list(...range)[1]
  s.apply(s.store.update(third.ref, { ...s.store.read(third.ref, true), title: "Odd" }, true, NOW))
  const f = s.store.read(s.list(...range)[0].ref, false)
  assert.deepEqual(f.repeat, WEEKLY)
  s.apply(s.store.update(s.list(...range)[0].ref, { ...f, start: at(2026, 12, 14, 7), end: at(2026, 12, 14, 8) }, false, NOW))
  assert.deepEqual(s.list(...range).map(e => stamp(e.start) + " " + e.title),
    ["2026-12-14 07:00 Gym", "2026-12-28 18:00 Odd", "2027-1-4 07:00 Gym"])
})

test("editing a later occurrence for all opens the first one", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: WEEKLY }), "own", "r", NOW))
  const f = s.store.read(s.list(...range)[2].ref, false)
  assert.equal(f.start, at(2026, 12, 14, 18))
  s.apply(s.store.update(s.list(...range)[2].ref, { ...f, repeat: { freq: "" } }, false, NOW))
  assert.deepEqual(s.starts(...range), ["2026-12-14 18:00"])
})

test("keeps the event's own zone, and a repeat the form cannot show", () => {
  const body = "UID:ny\nSUMMARY:Call\nDTSTART;TZID=America/New_York:20260309T090000\nDTEND;TZID=America/New_York:20260309T100000\nRRULE:FREQ=MONTHLY;BYDAY=2MO\nX-OTHER:kept"
  const s = setup({ "/own/ny.ics": ics(vevent(body)) })
  // New York changes its clocks three weeks before Warsaw.
  assert.deepEqual(s.starts(at(2026, 3, 1), at(2026, 5, 1)), ["2026-3-9 14:00", "2026-4-13 15:00"])
  const ref = s.list(at(2026, 3, 1), at(2026, 5, 1))[0].ref
  const f = s.store.read(ref, false)
  assert.deepEqual(f.repeat, { freq: "custom" })
  s.apply(s.store.update(ref, { ...f, start: f.start + 3600000, end: f.end + 3600000 }, false, NOW))
  assert.match(s.disk["/own/ny.ics"], /DTSTART;TZID=America\/New_York:20260309T100000/)
  assert.match(s.disk["/own/ny.ics"], /RRULE:FREQ=MONTHLY;BYDAY=2MO/)
  assert.match(s.disk["/own/ny.ics"], /X-OTHER:kept/)
})

test("reads zones defined inside the file", () => {
  const zone = "BEGIN:VTIMEZONE\r\nTZID:Central European Standard Time\r\nBEGIN:STANDARD\r\nDTSTART:16010101T030000\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nRRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10\r\nEND:STANDARD\r\nBEGIN:DAYLIGHT\r\nDTSTART:16010101T020000\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nRRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3\r\nEND:DAYLIGHT\r\nEND:VTIMEZONE\r\n"
  const s = setup({ "/own/o.ics": ics(vevent("UID:o\nSUMMARY:x\nDTSTART;TZID=Central European Standard Time:20260701T090000\nDTEND;TZID=Central European Standard Time:20260701T093000"), zone) })
  assert.deepEqual(s.starts(at(2026, 7, 1), at(2026, 7, 2)), ["2026-7-1 09:00"])
})

const FOSSIFY = extra => ics(vevent("SUMMARY:Standup\nUID:f1\nX-FOSSIFY-CATEGORY-COLOR:-16746133\nCATEGORIES:Regular event\nLAST-MODIFIED:20260701T100000Z\nTRANSP:OPAQUE\nDTSTART:20260706T070000Z\nDTEND:20260706T073000Z\nDTSTAMP:20261212T100000Z\nSTATUS:CONFIRMED\nRRULE:FREQ=WEEKLY;INTERVAL=1;BYDAY=MO\nEXDATE:20261102" + (extra || "")), "PRODID:-//Fossify//NONSGML Event Calendar//EN\r\n")

test("reads Fossify's repeats in local time and its bare skipped days", () => {
  const s = setup({ "/phone.ics": FOSSIFY() })
  assert.deepEqual(s.starts(at(2026, 10, 19), at(2026, 11, 10)), ["2026-10-19 09:00", "2026-10-26 09:00", "2026-11-9 09:00"])
  const ev = s.list(at(2026, 10, 19), at(2026, 10, 20))[0]
  assert.equal(ev.color, "#00796b")
  assert.equal(ev.editable, false)
  assert.throws(() => s.store.remove(ev.ref, false, NOW), /read-only/)
})

test("imports, recognizes the same events, updates them, and keeps newer edits", () => {
  const s = setup()
  const first = s.store.importText(FOSSIFY(), "own")
  assert.equal(first.added, 1)
  s.apply(first.writes)
  assert.deepEqual(s.starts(at(2026, 10, 19), at(2026, 11, 10)), ["2026-10-19 09:00", "2026-10-26 09:00", "2026-11-9 09:00"])
  assert.doesNotMatch(Object.values(s.disk)[0], /Fossify\/\//)
  // Only the export time differs.
  assert.equal(s.store.importText(FOSSIFY().replace("DTSTAMP:20261212T1", "DTSTAMP:20261213T1"), "own").unchanged, 1)
  const changed = s.store.importText(FOSSIFY().replace("Standup", "Sync").replace("20260701T100000Z", "20260801T100000Z"), "own")
  assert.equal(changed.updated, 1)
  s.apply(changed.writes)
  assert.equal(s.list(at(2026, 10, 19), at(2026, 10, 20))[0].title, "Sync")
  const ref = s.list(at(2026, 10, 19), at(2026, 10, 20))[0].ref
  s.apply(s.store.update(ref, { ...s.store.read(ref, false), title: "Mine" }, false, NOW))
  const again = s.store.importText(FOSSIFY(), "own")
  assert.deepEqual([again.kept, again.writes.length], [1, 0])
})

test("exports what it can import again", () => {
  const s = setup()
  s.apply(s.store.create(form({ repeat: WEEKLY }), "own", "r", NOW))
  s.apply(s.store.remove(s.list(...range)[1].ref, true, NOW))
  s.apply(s.store.create(form({ allDay: true, start: at(2026, 12, 24), end: at(2026, 12, 25) }), "own", "b", NOW))
  const out = s.store.exportText("own")
  assert.equal(out.events, 2)
  const t = setup()
  t.apply(t.store.importText(out.text, "own").writes)
  assert.deepEqual(t.starts(...range), s.starts(...range))
})

test("rejects files that are not calendars and survives damaged ones", () => {
  const s = setup()
  assert.throws(() => s.store.importText("hello", "own"), /not a calendar/)
  const text = ics(vevent("UID:ok\nSUMMARY:Fine\nDTSTART:20261214T100000Z\nnot a line at all") + vevent("UID:bad\nSUMMARY:x\nDTSTART:20261214T100000Z\nRRULE:FREQ=NEVER") + vevent("UID:none\nSUMMARY:no start"))
  const result = s.store.importText(text, "own")
  assert.equal(result.added, 1)
  assert.equal(result.skipped, 2)
  const d = setup({ "/own/d.ics": text })
  assert.equal(d.list(at(2026, 12, 14), at(2026, 12, 15))[0].editable, false)
})

test("hostile rules and huge repeats finish quickly", () => {
  const rules = ["FREQ=DAILY;BYMONTH=2;BYMONTHDAY=31", "FREQ=SECONDLY", "FREQ=SECONDLY;BYMONTH=2;BYMONTHDAY=30", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30", "FREQ=DAILY", "FREQ=DAILY;COUNT=999999999", "FREQ=YEARLY;INTERVAL=999999999", "FREQ=MONTHLY;BYDAY=MO;BYSETPOS=9"]
  const s = setup(Object.fromEntries(rules.map((r, i) => ["/own/" + i + ".ics", ics(vevent("UID:" + i + "\nSUMMARY:x\nDTSTART:19700101T000000Z\nRRULE:" + r))])))
  const began = Date.now()
  s.list(at(2026, 12, 1), at(2027, 1, 18))
  assert.ok(Date.now() - began < 3000, "took " + (Date.now() - began))
})

test("guests and meeting links come from the event itself", () => {
  const s = setup({ "/own/g.ics": ics(vevent("UID:g\nSUMMARY:x\nDTSTART:20261214T100000Z\nORGANIZER;CN=Ann:mailto:ann@example.com\nATTENDEE;CN=\"Smith; Jr\";PARTSTAT=ACCEPTED:mailto:s@example.com\nATTENDEE;CUTYPE=ROOM:mailto:room@example.com\nATTENDEE:mailto:ANN@example.com\nX-MICROSOFT-SKYPETEAMSMEETINGURL:https://teams.microsoft.com/l/meetup-join/1")) })
  const { ics: info } = s.list(at(2026, 12, 14), at(2026, 12, 15))[0]
  assert.equal(info.organizer.name, "Ann")
  assert.deepEqual(info.attendees.map(a => [a.name, a.status, a.organizer]), [["Smith; Jr", "ACCEPTED", false], ["", "NEEDS-ACTION", true]])
  assert.match(info.conference, /^https:\/\/teams/)
})

test("stale references are refused", () => {
  const s = setup()
  s.apply(s.store.create(form(), "own", "r", NOW))
  const ref = s.list(...range)[0].ref
  s.apply(s.store.remove(ref, false, NOW))
  assert.throws(() => s.store.remove(ref, false, NOW), /gone/)
})

test("zone rules agree with the system's own", () => {
  const names = { "Europe/Warsaw": ZONES["Europe/Warsaw"], "America/New_York": ZONES["America/New_York"], "Australia/Sydney": "AEST-10AEDT,M10.1.0,M4.1.0/3", "Europe/Dublin": "IST-1GMT0,M10.5.0,M3.5.0/1", "Asia/Kolkata": "IST-5:30", "America/Sao_Paulo": "<-03>3" }
  for (const name in names) {
    const zone = Recur.posixZone(names[name])
    const fmt = new Intl.DateTimeFormat("en-GB", { timeZone: name, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
    for (let t = Date.UTC(2026, 0, 1); t < Date.UTC(2028, 0, 1); t += 3600000 * 5) {
      const p = Object.fromEntries(fmt.formatToParts(t).map(x => [x.type, +x.value]))
      assert.equal(Recur.offsetAtUtc(zone, t / 1000), (Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - t) / 1000, name + " " + new Date(t).toISOString())
    }
  }
})

test("wall times in a skipped or repeated hour", () => {
  const zone = Recur.posixZone(ZONES["Europe/Warsaw"])
  const wall = (y, m, d, h, min) => Date.UTC(y, m - 1, d, h, min) / 1000
  assert.equal(Recur.wallToUtc(zone, wall(2026, 3, 29, 2, 30)), wall(2026, 3, 29, 1, 30))
  assert.equal(Recur.wallToUtc(zone, wall(2026, 10, 25, 2, 30)), wall(2026, 10, 25, 0, 30))
  assert.equal(Recur.wallToUtc(zone, wall(2026, 10, 25, 3, 0)), wall(2026, 10, 25, 2, 0))
})
