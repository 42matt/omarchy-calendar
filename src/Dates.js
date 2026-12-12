.pragma library

// Days, months and clock times: keys, ranges and the labels the panel shows.

function pad(n) { return n < 10 ? "0" + n : String(n) }

function startOfDay(ms) {
  var d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

function isSameDay(a, b) {
  var x = new Date(a), y = new Date(b)
  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

function monthKey(year, month) {
  return year + "-" + pad(month + 1)
}

// The span fetched for a month: from six days before the 1st to 41 days
// after it, which covers the six-week grid whatever day the week starts on.
function monthRange(year, month) {
  return { start: new Date(year, month, -5).getTime(), days: 48 }
}

// The timeFormat setting: "12-hour", "24-hour", or anything else to follow the
// clock label ("h:mm AP" is a 12-hour clock). Quoted text in it is not format.
function resolveUse24h(setting, clockFormat) {
  if (setting === "12-hour") return false
  if (setting === "24-hour") return true
  return !/ap/i.test(String(clockFormat || "").replace(/'[^']*'/g, ""))
}

function formatClock(ms, use24h) {
  var d = new Date(ms)
  if (use24h) return pad(d.getHours()) + ":" + pad(d.getMinutes())
  var h = d.getHours() % 12 || 12
  return h + ":" + pad(d.getMinutes()) + (d.getHours() < 12 ? " AM" : " PM")
}

function formatUntil(ms, now) {
  var minutes = Math.ceil((ms - now) / 60000)
  if (minutes <= 0) return "now"
  if (minutes < 60) return "in " + minutes + "m"
  var h = Math.floor(minutes / 60), m = minutes % 60
  return "in " + h + "h" + (m ? " " + m + "m" : "")
}

function timeRange(ev, use24h) {
  if (ev.allDay) return "All day"
  if (ev.end <= ev.start) return formatClock(ev.start, use24h)
  return formatClock(ev.start, use24h) + " – " + formatClock(ev.end, use24h)
}

var WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"]

var MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

function dayHeading(ms, now) {
  var d = new Date(ms)
  var label = WEEKDAYS[d.getDay()] + ", " + MONTH_SHORT[d.getMonth()] + " " + d.getDate()
  if (isSameDay(ms, now)) return "Today · " + label
  if (isSameDay(ms, now + 86400000)) return "Tomorrow · " + label
  return label
}
