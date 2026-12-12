// Run with: node --test tests/
const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const vm = require("node:vm")

// Loads a QML library file under node, resolving its .import lines.
const loaded = {}
function load(name) {
  if (loaded[name]) return loaded[name]
  const ctx = {}
  const source = fs.readFileSync(path.join(__dirname, "..", "src", `${name}.js`), "utf8")
    .replace(/^\.pragma library\s*$/m, "")
    .replace(/^\.import "(\w+)\.js" as (\w+)$/gm, (_, file, alias) => { ctx[alias] = load(file); return "" })
  vm.createContext(ctx)
  vm.runInContext(source, ctx)
  return loaded[name] = ctx
}

const Agenda = load("Agenda")
const Dates = load("Dates")
const Details = load("Details")
const Form = load("EventForm")
const Holidays = load("Holidays")
const Markup = load("Markup")

// Values from the vm context have foreign prototypes; compare as plain JSON.
const same = (actual, expected, msg) =>
  assert.deepEqual(JSON.parse(JSON.stringify(actual)), expected, ...(msg ? [msg] : []))

// An event as the store reports it, from short fields.
const row = (o) => ({ uid: "u", title: "T", "calendar-color": "", location: "", "all-day": "False",
  "start-date-long": "2026-09-24", "start-time": "18:00", "end-date-long": "2026-09-24", "end-time": "19:00", ...o })
const ms = (date, time) => new Date(`${date}T${time || "00:00"}`).getTime()
const events = (rows) => rows.map(r => {
  const allDay = r["all-day"] === "True"
  const start = ms(r["start-date-long"], r["start-time"])
  return {
    key: `${r.uid}|${start}`, uid: r.uid, title: r.title, color: r["calendar-color"], location: r.location,
    description: r.description || "", url: r.url || "", status: "", repeating: false, allDay, start,
    end: ms(r["end-date-long"], r["end-time"]) + (allDay ? 86400000 : 0), ics: null
  }
}).sort((a, b) => a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0))

test("notifies once, inside the lead window, never for all-day", () => {
  const list = events([
    row({ uid: "soon", "start-time": "18:00" }),
    row({ uid: "later", "start-time": "19:00" }),
    row({ uid: "day", "all-day": "True", "start-time": "", "end-time": "" })
  ])
  const now = new Date(2026, 8, 24, 17, 52).getTime()
  const due = Agenda.dueNotifications(list, now, 10, {})
  same(due.map(e => e.uid), ["soon"])
  const notified = { [due[0].key]: due[0].start }
  assert.equal(Agenda.dueNotifications(list, now, 10, notified).length, 0)
  same(Object.keys(Agenda.pruneNotified(notified, now + 3 * 86400000)), [])
})

test("formats the time until an event", () => {
  const at = (h, m) => new Date(2026, 8, 24, h, m).getTime()
  assert.equal(Dates.formatUntil(at(18, 0), at(16, 50)), "in 1h 10m")
  assert.equal(Dates.formatUntil(at(18, 0), at(18, 0)), "now")
})

test("agenda groups by day and hides finished events", () => {
  const list = events([
    row({ uid: "past", "start-time": "09:00", "end-time": "10:00" }),
    row({ uid: "evening" }),
    row({ uid: "tomorrow", "start-date-long": "2026-09-25", "end-date-long": "2026-09-25" })
  ])
  const rows = Agenda.agendaRows(list, new Date(2026, 8, 24, 12, 0).getTime())
  same(rows.map(r => r.kind === "day" ? r.label : r.event.uid), [
    "Today · Thursday, Sep 24", "evening", "Tomorrow · Friday, Sep 25", "tomorrow"
  ])
})

const STANDUP = { title: "Standup", start: Date.UTC(2026, 8, 23, 14, 0), url: "", location: "HQ, 1 Main St",
  description: "Agenda\\nNotes at https://docs.example.com/x\\, thanks", repeating: true, status: "",
  ics: { conference: "https://teams.microsoft.com/l/meetup-join/master", url: "", description: "", organizer: { name: "Ana", email: "ana@example.com" }, attendees: [
    { name: "Ana", email: "ana@example.com", status: "ACCEPTED", organizer: true },
    { name: "Bo; Jr", email: "bo@example.com", status: "TENTATIVE", organizer: false },
    { name: "", email: "cy@example.com", status: "NEEDS-ACTION", organizer: false }] } }

test("finds the meeting link and separates other links", () => {
  const d = Details.eventDetails(STANDUP, "OpenStreetMap")
  same(d.meeting, { label: "Microsoft Teams", url: "https://teams.microsoft.com/l/meetup-join/master" })
  same(d.links, [{ label: "docs.example.com", url: "https://docs.example.com/x" }])
  assert.equal(d.directions, "https://www.openstreetmap.org/search?query=HQ%2C%201%20Main%20St")
  same(d.organizer, { name: "Ana", email: "ana@example.com" })
})

test("recognizes meeting services in descriptions and locations", () => {
  const cases = [
    ["https://us02web.zoom.us/j/12345678901?pwd=x", "Zoom"],
    ["https://teams.microsoft.com/l/meetup-join/19%3ameeting", "Microsoft Teams"],
    ["https://meet.jit.si/ExampleStandup", "Jitsi"],
    ["https://acme.webex.com/meet/bob", "Webex"],
    ["https://applications.zoom.us/addon/calendar", ""],
    ["https://support.example.com/answer/9282720", ""]
  ]
  for (const [url, label] of cases) assert.equal(Details.meetingService(url), label, url)

  const zoomLocation = { description: "", url: "", location: "https://zoom.us/j/123456789", organizer: null }
  const d = Details.eventDetails(zoomLocation, "OpenStreetMap")
  assert.equal(d.meeting.label, "Zoom")
  assert.equal(d.location, "")
  assert.equal(d.directions, "")
})

test("cleans HTML and escaped descriptions, linkifies safely", () => {
  assert.equal(Markup.cleanDescription("Hi<br>Join <a href=\"https://zoom.us/j/1\">here</a> &amp; bring <b>notes</b>"),
    "Hi\nJoin here (https://zoom.us/j/1) & bring notes")
  assert.equal(Markup.cleanDescription("Line one\\nLine two"), "Line one\nLine two")
  assert.equal(Markup.extractUrls("See (https://example.com/a_(b)) and https://x.io.")[0], "https://example.com/a_(b)")
  assert.equal(Markup.extractUrls("end https://x.io.")[0], "https://x.io")
  assert.equal(Markup.linkifiedHtml("<b> https://a.io/?q=1&r=2\nnext"),
    "&lt;b&gt; <a href=\"https://a.io/?q=1&amp;r=2\">https://a.io/?q=1&amp;r=2</a><br>next")
})

test("notifies within the grace window, including lead time 0", () => {
  const list = events([row({ uid: "x", "start-time": "14:45" })])
  const at = (h, m, s) => new Date(2026, 8, 24, h, m, s).getTime()
  assert.equal(Agenda.dueNotifications(list, at(14, 45, 2), 0, {}).length, 1)
  assert.equal(Agenda.dueNotifications(list, at(14, 47, 30), 10, {}).length, 0)
})

test("escapes notification titles that look like options", () => {
  assert.equal(Agenda.notificationTitle({ title: "-r test" }).charAt(0), "\u2060")
})

test("marks each day an event touches, with up to three colors", () => {
  const list = events([
      row({ uid: "trip", "calendar-color": "#ff0000", "all-day": "True", "start-time": "", "end-time": "", "end-date-long": "2026-09-26" }),
      row({ uid: "late", "calendar-color": "#00ff00", "start-time": "22:00", "end-date-long": "2026-09-25", "end-time": "00:00" }),
      row({ uid: "a", "calendar-color": "#0000ff" }),
      row({ uid: "b", "calendar-color": "#ffff00" }),
      row({ uid: "c", "calendar-color": "#0000ff" })
  ])
  const days = Agenda.eventsByDay(list)
  same(Object.keys(days).sort(), ["2026-09-24", "2026-09-25", "2026-09-26"])
  // Sorted by start, so the 22:00 event is the fourth color and is dropped.
  same(days["2026-09-24"], ["#ff0000", "#0000ff", "#ffff00"])
  same(days["2026-09-25"], ["#ff0000"])
})

test("eventss a chosen day's events, including ones that span it", () => {
  const list = events([
    row({ uid: "conf", "start-date-long": "2026-09-23", "start-time": "09:00", "end-date-long": "2026-09-25", "end-time": "17:00" }),
    row({ uid: "evening" }),
    row({ uid: "midnight", "start-date-long": "2026-09-23", "start-time": "23:00", "end-date-long": "2026-09-24", "end-time": "00:00" }),
    row({ uid: "next", "start-date-long": "2026-09-25", "end-date-long": "2026-09-25" })
  ])
  const now = new Date(2026, 8, 20, 12, 0).getTime()
  const rows = Agenda.dayAgendaRows(list, new Date(2026, 8, 24, 15, 0).getTime(), now)
  same(rows.map(r => r.kind === "day" ? r.label : r.event.uid), ["Thursday, Sep 24", "conf", "evening"])
})

test("offers only web and meeting-app links from invites", () => {
  assert.equal(Details.isOpenableUrl("https://example.com/a"), true)
  assert.equal(Details.isOpenableUrl("zoommtg://zoom.us/join?confno=1"), true)
  for (const bad of ["file:///etc/passwd", "smb://host/share", "vscode://x/y", "javascript:alert(1)", "-https://x", ""])
    assert.equal(Details.isOpenableUrl(bad), false, bad)
  const ev = { description: "", url: "file:///etc/passwd", location: "", organizer: null }
  const d = Details.eventDetails({ ...ev, ics: { conference: "vscode://evil/x", url: "https://example.com/doc" } }, "OpenStreetMap")
  same(d.links.map(l => l.url), ["https://example.com/doc"])
  assert.equal(d.meeting, null)
  assert.equal(Details.linkLabel("msteams://teams.microsoft.com/l/x"), "msteams://teams.microsoft.com")
  assert.equal(Details.linkLabel("https://www.example.com/x"), "example.com")
})

test("escapes invite markup in notification bodies", () => {
  const body = Agenda.notificationBody({ start: 0, location: "<b>URGENT</b> & co" }, 0, true)
  assert.match(body, /&lt;b&gt;URGENT&lt;\/b&gt; &amp; co/)
})

test("skips cancelled events when notifying", () => {
  const now = Date.now()
  const events = [
    { key: "a", allDay: false, start: now + 60000, status: "CANCELLED" },
    { key: "b", allDay: false, start: now + 60000, status: "" }
  ]
  same(Agenda.dueNotifications(events, now, 10, {}).map(e => e.key), ["b"])
})

test("app links only open Zoom's and Teams' own hosts", () => {
  for (const bad of ["zoommtg://evil.example/join", "zoommtg://zoom.us.evil.example/join", "zoommtg://zoom.us@evil.example/",
    "zoomus://evil.example/", "msteams://evil.example/l/meetup-join/x"]) {
    assert.equal(Details.isOpenableUrl(bad), false, bad)
    assert.equal(Details.meetingService(bad), "", bad)
  }
  assert.equal(Details.meetingService("zoommtg://zoom.us/join?confno=1"), "Zoom")
  assert.equal(Details.meetingService("msteams://teams.microsoft.com/l/meetup-join/x"), "Microsoft Teams")
})

test("labels links with their real host", () => {
  assert.equal(Details.linkLabel("https://bank.com@evil.com/login"), "evil.com")
  assert.equal(Details.linkLabel("https://bank.com:x@www.evil.com"), "evil.com")
  assert.equal(Details.linkLabel("https://example.com/@user"), "example.com")
})

test("checks the whole link, not just its start", () => {
  for (const bad of ["https://a.example/x y", "https://a.example/\nx", "https://evil.com\\@bank.com", "https://a.example/\u202egnp.exe",
    "https://a.example/\x00", "https://", "https://a.example/" + "x".repeat(5000)])
    assert.equal(Details.isOpenableUrl(bad), false, JSON.stringify(bad.slice(0, 40)))
  assert.equal(Details.isOpenableUrl("https://www.openstreetmap.org/search?query=Grandma's%20house"), true)
  assert.equal(Details.isOpenableUrl("https://example.com/straße"), true)
})

test("keeps text that only looks like HTML", () => {
  assert.equal(Markup.cleanDescription("1 < 2 and <https://example.com/a>"), "1 < 2 and <https://example.com/a>")
  assert.equal(Markup.cleanDescription("<ul><li>One</li><li>Two</li></ul><!-- x --><o:p></o:p>"), "• One\n• Two")
})

test("cuts long text without changing links", () => {
  const cut = Markup.cleanDescription("x".repeat(8180) + " https://example.com/secret")
  assert.equal(Markup.extractUrls(cut).length, 0)
  same(Markup.extractUrls(Markup.bounded("https://example.com/a " + "b".repeat(50), 30)), ["https://example.com/a"])
  assert.equal(Details.isOpenableUrl(Markup.bounded("https://example.com/" + "b".repeat(2000), 1000)), false)
  assert.equal(Markup.bounded("a".repeat(9) + "😀", 10), "a".repeat(9) + "…")
})

test("hostile text is handled quickly", () => {
  const big = 200000
  const hostile = ["<b>" + '<a href="x"'.repeat(big / 10), "<a".repeat(big), "<b>" + "<a href='x'>".repeat(big / 10),
    " ".repeat(big) + "x", "https://x.io/" + ".".repeat(big) + "x", "https://x.io/" + ")".repeat(big), "&#".repeat(big)]
  const start = Date.now()
  for (const text of hostile) {
    const list = events([row({ title: text, location: text, description: text, url: text, organizer: text })])
    Markup.linkifiedHtml(Details.eventDetails(list[0], "OpenStreetMap").description)
    Markup.trimUrl(text)
  }
  assert.ok(Date.now() - start < 2000, `took ${Date.now() - start} ms`)
})

test("follows the clock label for 12 or 24 hours", () => {
  assert.equal(Dates.resolveUse24h("12-hour", "HH:mm"), false)
  assert.equal(Dates.resolveUse24h("24-hour", "h:mm AP"), true)
  assert.equal(Dates.resolveUse24h("Match clock", "h:mm AP"), false)
  assert.equal(Dates.resolveUse24h("Match clock", "dddd HH:mm"), true)
  assert.equal(Dates.resolveUse24h("Match clock", "HH:mm 'April'"), true)
})

test("reads dates and times the way people type them", () => {
  const ref = ms("2026-12-12")
  for (const text of ["2026-12-24", "24.12.2026", "24.12", "24/12/2026", "24"]) assert.equal(Form.parseDate(text, ref), ms("2026-12-24"), text)
  for (const text of ["2026-02-30", "31.11", "soon", "", "0", "2026-13-01"]) assert.equal(Form.parseDate(text, ref), null, text)
  const times = { "9": 540, "930": 570, "9:30": 570, "09.30": 570, "2130": 1290, "9:30 pm": 1290, "12am": 0, "12 PM": 720, "0:00": 0 }
  for (const text in times) assert.equal(Form.parseTime(text), times[text], text)
  for (const text of ["24:00", "9:60", "13pm", "noon", ""]) assert.equal(Form.parseTime(text), null, text)
})

test("turns the form into an event, or says what is wrong", () => {
  const ref = ms("2026-12-12")
  const fields = (o) => ({ title: "Gym", location: "", notes: "", allDay: false, startDate: "2026-12-14", startTime: "18:00",
    endDate: "2026-12-14", endTime: "19:00", repeat: { freq: "", interval: "1", days: [], until: "", count: 0 }, ...o })
  const read = (o) => Form.read(fields(o), ref)
  assert.equal(read().form.end - read().form.start, 3600000)
  assert.equal(read({ startTime: "22:00", endTime: "01:00" }).form.end, ms("2026-12-15", "01:00"))
  assert.equal(read({ allDay: true, startTime: "junk" }).form.end, ms("2026-12-15"))
  assert.equal(read({ title: " " }).field, "title")
  assert.equal(read({ startTime: "25:00" }).field, "startTime")
  assert.equal(read({ endDate: "2026-12-13" }).field, "endDate")
  const repeat = (o) => read({ repeat: { freq: "WEEKLY", interval: "2", days: [1, 3], until: "", count: 5, ...o } })
  same(repeat().form.repeat, { freq: "WEEKLY", interval: 2, count: 5, days: [1, 3], until: 0 })
  assert.equal(repeat({ until: "2027-01-31" }).form.repeat.count, 0)
  assert.equal(repeat({ interval: "0" }).field, "interval")
  assert.equal(repeat({ until: "2026-12-01" }).field, "until")
})

test("starts a new event at the next hour today, or at nine", () => {
  const now = ms("2026-12-12", "14:20")
  assert.equal(Form.defaults(ms("2026-12-12"), now).start, ms("2026-12-12", "15:00"))
  assert.equal(Form.defaults(ms("2026-12-20"), now).start, ms("2026-12-20", "09:00"))
})

test("shows holidays across the turn of the year, before other events", () => {
  const years = { 2026: [{ date: "2026-12-25", name: "Boże Narodzenie", everywhere: true }], 2027: [{ date: "2027-01-01", name: "Nowy Rok", everywhere: false }] }
  const found = Holidays.eventsBetween(years, "PL", ms("2026-12-25"), ms("2027-01-02"))
  same(found.map(e => [e.title, e.calendar]), [["Boże Narodzenie", "Public holiday"], ["Nowy Rok", "Public holiday in some regions"]])
  assert.equal(Holidays.eventsBetween(years, "PL", ms("2026-12-26"), ms("2027-01-01")).length, 0)
  const trip = events([row({ title: "A trip", "all-day": "True", "start-time": "", "end-time": "", "start-date-long": "2026-12-25", "end-date-long": "2026-12-26" })])
  same(Holidays.merge(trip, found).map(e => e.title), ["Boże Narodzenie", "A trip", "Nowy Rok"])
})
