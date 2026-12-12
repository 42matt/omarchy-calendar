.pragma library
.import "Dates.js" as Dates

// Reading what is typed into the event form.

function dateText(ms) {
  var d = new Date(ms)
  return d.getFullYear() + "-" + Dates.pad(d.getMonth() + 1) + "-" + Dates.pad(d.getDate())
}

function valid(y, m, d) {
  var date = new Date(y, m - 1, d)
  return y >= 1900 && y <= 2100 && date.getMonth() === m - 1 && date.getDate() === d ? date.getTime() : null
}

// "2026-12-24", "24.12.2026", "24.12", or a day of the month. What is left out
// comes from `reference`. Null when it is no date.
function parseDate(text, reference) {
  var ref = new Date(reference), m
  text = String(text || "").trim()
  if ((m = text.match(/^(\d{4})[-.\/](\d{1,2})[-.\/](\d{1,2})$/))) return valid(+m[1], +m[2], +m[3])
  if ((m = text.match(/^(\d{1,2})[.\/-](\d{1,2})(?:[.\/-](\d{4})?)?$/))) return valid(m[3] ? +m[3] : ref.getFullYear(), +m[2], +m[1])
  if ((m = text.match(/^(\d{1,2})$/))) return valid(ref.getFullYear(), ref.getMonth() + 1, +m[1])
  return null
}

// "9", "930", "9:30", "9.30", "21:30", "9:30 pm" as minutes; null otherwise.
function parseTime(text) {
  var m = String(text || "").trim().match(/^(\d{1,2})(?:[:.]?(\d{2}))?\s*([ap])?\.?m?\.?$/i)
  if (!m) return null
  var h = +m[1], min = +(m[2] || 0)
  if (m[3]) {
    if (h < 1 || h > 12) return null
    h = h % 12 + (m[3].toLowerCase() === "p" ? 12 : 0)
  }
  return h > 23 || min > 59 ? null : h * 60 + min
}

function withMinutes(dayMs, minutes) {
  var d = new Date(dayMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(minutes / 60), minutes % 60).getTime()
}

function addDays(ms, days) {
  var d = new Date(ms)
  d.setDate(d.getDate() + days)
  return d.getTime()
}

// A new event on a day: the next full hour today, 09:00 on other days.
function defaults(dayMs, now) {
  var hour = Dates.isSameDay(dayMs, now) ? Math.min(23, new Date(now).getHours() + 1) : 9
  var start = withMinutes(dayMs, hour * 60)
  return {
    title: "", location: "", notes: "", allDay: false, start: start, end: start + 3600000,
    repeat: { freq: "", interval: 1, days: [], until: 0, count: 0 }
  }
}

// The fields as typed, turned into what the store takes. Returns
// { error, field } or { form }. An end before the start on the same day means
// the day after, so 22:00 to 01:00 works.
function read(fields, reference) {
  if (!String(fields.title).trim()) return { error: "Give the event a title.", field: "title" }
  var startDay = parseDate(fields.startDate, reference)
  if (startDay === null) return { error: "The date should look like " + dateText(reference) + ".", field: "startDate" }
  var endDay = String(fields.endDate).trim() ? parseDate(fields.endDate, startDay) : startDay
  if (endDay === null) return { error: "The end date should look like " + dateText(startDay) + ".", field: "endDate" }
  if (endDay < startDay) return { error: "The event ends before it starts.", field: "endDate" }
  var start = startDay, end = addDays(endDay, 1)
  if (!fields.allDay) {
    var from = parseTime(fields.startTime), until = parseTime(fields.endTime)
    if (from === null) return { error: "The start time should look like 09:30.", field: "startTime" }
    if (until === null) return { error: "The end time should look like 10:30.", field: "endTime" }
    start = withMinutes(startDay, from)
    end = withMinutes(endDay, until)
    if (end < start) {
      if (endDay !== startDay) return { error: "The event ends before it starts.", field: "endTime" }
      end = withMinutes(addDays(endDay, 1), until)
    }
  }
  var repeat = null
  if (fields.repeat) {
    repeat = { freq: fields.repeat.freq }
    if (repeat.freq && repeat.freq !== "custom") {
      var interval = parseInt(fields.repeat.interval, 10)
      if (!(interval >= 1 && interval <= 999)) return { error: "Repeat every 1 or more.", field: "interval" }
      repeat.interval = interval
      repeat.count = fields.repeat.count || 0
      repeat.days = repeat.freq === "WEEKLY" ? fields.repeat.days.slice() : []
      repeat.until = 0
      if (String(fields.repeat.until).trim()) {
        repeat.until = parseDate(fields.repeat.until, startDay)
        if (repeat.until === null) return { error: "The last day should look like " + dateText(startDay) + ".", field: "until" }
        if (repeat.until < startDay) return { error: "The repeat ends before it starts.", field: "until" }
        repeat.count = 0
      }
    }
  }
  return { form: {
    title: String(fields.title).trim(), location: String(fields.location).trim(), notes: String(fields.notes).trim(),
    allDay: !!fields.allDay, start: start, end: end, repeat: repeat
  } }
}
