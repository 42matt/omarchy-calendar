.pragma library
.import "Dates.js" as Dates
.import "Markup.js" as Markup

// What to show and when to notify: agenda rows, month-grid dots, and the
// notifications that are due.

// Timed events that start within the lead window and have not been notified.
// Events that started in the last GRACE_MS still count, so a lead time of 0,
// timer drift, or a wake from suspend just after the start still notifies.
var GRACE_MS = 120000

function dueNotifications(events, now, leadMinutes, notified) {
  var horizon = now + leadMinutes * 60000
  var due = []
  for (var i = 0; i < events.length; i++) {
    var ev = events[i]
    if (ev.allDay || ev.status === "CANCELLED") continue
    if (ev.start < now - GRACE_MS || ev.start > horizon) continue
    if (notified && notified[ev.key]) continue
    due.push(ev)
  }
  return due
}

// Drop notified keys whose event started more than a day ago.
function pruneNotified(notified, now) {
  var next = {}
  for (var key in notified) {
    if (notified[key] >= now - 86400000) next[key] = notified[key]
  }
  return next
}

// omarchy-notification-send reads leading "-x" arguments as options.
function notificationTitle(ev) {
  var title = String(ev.title || "Event")
  return /^-/.test(title) ? "\u2060" + title : title
}

function notificationBody(ev, now, use24h) {
  var body = "Starts at " + Dates.formatClock(ev.start, use24h) + " (" + Dates.formatUntil(ev.start, now) + ")"
  // The notification server renders body markup; invite text is not markup.
  if (ev.location) body += "\n" + Markup.escapeHtml(ev.location)
  return body
}

// Agenda rows for the panel: a heading per day, then that day's events.
// Events already over are left out; an all-day event shows on its first
// remaining day.
function agendaRows(events, now) {
  var rows = []
  var lastDay = ""
  for (var i = 0; i < events.length; i++) {
    var ev = events[i]
    if (ev.end <= now) continue
    var anchor = Math.max(ev.start, Dates.startOfDay(now))
    var dayKey = new Date(anchor).toDateString()
    if (dayKey !== lastDay) {
      rows.push({ kind: "day", label: Dates.dayHeading(anchor, now) })
      lastDay = dayKey
    }
    rows.push({ kind: "event", event: ev })
  }
  return rows
}

// Rows for one chosen day: its heading, then every event that touches it.
function dayAgendaRows(events, dayMs, now) {
  var from = Dates.startOfDay(dayMs)
  var to = new Date(from)
  to.setDate(to.getDate() + 1)
  var rows = [{ kind: "day", label: Dates.dayHeading(from, now) }]
  for (var i = 0; i < events.length; i++) {
    var ev = events[i]
    if (ev.start < to.getTime() && Math.max(ev.end, ev.start + 1) > from) rows.push({ kind: "event", event: ev })
  }
  return rows
}

// Calendar colors of the events on each day, keyed like the month grid
// ("yyyy-MM-dd"), at most three per day. An event ending exactly at
// midnight does not mark the day after.
function eventsByDay(events) {
  var out = {}
  for (var i = 0; i < events.length; i++) {
    var ev = events[i]
    var cursor = new Date(Dates.startOfDay(ev.start))
    for (var n = 0; n < 62; n++) {
      if (n > 0 && cursor.getTime() >= ev.end) break
      var key = cursor.getFullYear() + "-" + Dates.pad(cursor.getMonth() + 1) + "-" + Dates.pad(cursor.getDate())
      var colors = out[key] || (out[key] = [])
      var color = ev.color || ""
      if (colors.length < 3 && colors.indexOf(color) === -1) colors.push(color)
      cursor.setDate(cursor.getDate() + 1)
    }
  }
  return out
}
