// Repeat rules and time zones, on plain numbers.
//
// A day is a count of days since 1970-01-01 and a wall time is seconds since
// 1970-01-01T00:00 on the local clock. ical.js could do both, but it loops
// forever on rules that never match and puts a yearly 29 February on 1 March,
// and rules come from other people's invites. Here every search is bounded.

const DAY = 86400

export function dayNumber(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / 86400000) }

export function civil(day) {
  const d = new Date(day * 86400000)
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() }
}

export function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate() }

// 0 = Sunday. 1970-01-01 was a Thursday.
export function weekday(day) { return (((day + 4) % 7) + 7) % 7 }

export const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"]

function list(value) {
  if (value === undefined || value === null || value === "") return []
  return Array.isArray(value) ? value : [value]
}

function numbers(value) { return list(value).map(Number).filter(n => Number.isInteger(n) && n !== 0) }

// ical.js's parsed RRULE as plain fields, or null for a rule this cannot
// follow (repeats within a day, week numbers). Such an event shows once.
export function readRule(raw) {
  const freq = String(raw.freq || "").toUpperCase()
  if (["DAILY", "WEEKLY", "MONTHLY", "YEARLY"].indexOf(freq) === -1) return null
  if (list(raw.byweekno).length) return null
  // One BYHOUR just repeats what DTSTART says; several mean several a day.
  for (const part of ["byhour", "byminute", "bysecond"]) if (list(raw[part]).length > 1) return null
  const byday = []
  for (const text of list(raw.byday)) {
    const m = String(text).toUpperCase().match(/^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/)
    if (!m) return null
    byday.push({ nth: m[1] ? parseInt(m[1], 10) : 0, weekday: WEEKDAYS.indexOf(m[2]) })
  }
  let wkst = raw.wkst
  if (typeof wkst === "number") wkst = wkst - 1 // ical.js counts from Sunday = 1
  else wkst = wkst ? WEEKDAYS.indexOf(String(wkst).toUpperCase()) : 1
  return {
    freq,
    interval: Math.max(1, parseInt(raw.interval, 10) || 1),
    count: Math.max(0, parseInt(raw.count, 10) || 0),
    until: raw.until ? String(raw.until) : "",
    byday,
    bymonthday: numbers(raw.bymonthday),
    bymonth: numbers(raw.bymonth),
    byyearday: numbers(raw.byyearday),
    bysetpos: numbers(raw.bysetpos),
    wkst: wkst >= 0 && wkst < 7 ? wkst : 1
  }
}

// BYDAY within the days [first, last]: all Mondays, or the nth from either end.
function matchWeekdays(byday, first, last) {
  const out = []
  for (const rule of byday) {
    const start = first + ((rule.weekday - weekday(first)) + 7) % 7
    if (rule.nth === 0) for (let d = start; d <= last; d += 7) out.push(d)
    else if (rule.nth > 0) {
      const d = start + (rule.nth - 1) * 7
      if (d <= last) out.push(d)
    } else {
      const end = last - ((weekday(last) - rule.weekday) + 7) % 7
      const d = end + (rule.nth + 1) * 7
      if (d >= first) out.push(d)
    }
  }
  return out
}

function monthDays(rule, y, m, fallback) {
  const length = daysInMonth(y, m)
  const first = dayNumber(y, m, 1)
  let days = null
  if (rule.bymonthday.length) {
    days = rule.bymonthday.map(n => n > 0 ? n : length + 1 + n).filter(n => n >= 1 && n <= length).map(n => first + n - 1)
  }
  if (rule.byday.length) {
    const matched = matchWeekdays(rule.byday, first, first + length - 1)
    days = days ? days.filter(d => matched.indexOf(d) !== -1) : matched
  }
  if (!days) days = fallback <= length ? [first + fallback - 1] : []
  return days
}

function yearDays(rule, y, start) {
  const first = dayNumber(y, 1, 1), last = dayNumber(y, 12, 31)
  if (rule.byyearday.length)
    return rule.byyearday.map(n => n > 0 ? first + n - 1 : last + 1 + n)
      .filter(d => d >= first && d <= last && (!rule.bymonth.length || rule.bymonth.indexOf(civil(d).m) !== -1))
  if (rule.byday.length && !rule.bymonth.length && !rule.bymonthday.length) return matchWeekdays(rule.byday, first, last)
  let months = rule.bymonth
  if (!months.length) months = rule.bymonthday.length ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [start.m]
  let days = []
  for (const m of months) if (m >= 1 && m <= 12) days = days.concat(monthDays(rule, y, m, start.d))
  return days
}

// Empty periods in a row before a rule counts as never matching. The longest
// real gap is 29 February across 2100: eight years.
const MAX_EMPTY = { DAILY: 3000, WEEKLY: 600, MONTHLY: 200, YEARLY: 50 }

// The days a rule falls on, one per next() call, from `startDay` on; null at
// the end. COUNT and UNTIL are left to the caller.
export function ruleDays(startDay, rule) {
  const start = civil(startDay)
  const weekStart = startDay - ((weekday(startDay) - rule.wkst) + 7) % 7
  let period = 0, buffer = [], empty = 0

  function candidates() {
    const step = period++ * rule.interval
    if (rule.freq === "DAILY") {
      const day = startDay + step, c = civil(day)
      if (rule.bymonth.length && rule.bymonth.indexOf(c.m) === -1) return []
      if (rule.bymonthday.length && rule.bymonthday.indexOf(c.d) === -1
        && rule.bymonthday.indexOf(c.d - daysInMonth(c.y, c.m) - 1) === -1) return []
      if (rule.byday.length && !rule.byday.some(b => b.weekday === weekday(day))) return []
      return [day]
    }
    if (rule.freq === "WEEKLY") {
      const from = weekStart + step * 7
      const wanted = rule.byday.length ? rule.byday.map(b => b.weekday) : [weekday(startDay)]
      return wanted.map(w => from + ((w - rule.wkst) + 7) % 7)
        .filter(d => !rule.bymonth.length || rule.bymonth.indexOf(civil(d).m) !== -1)
    }
    if (rule.freq === "MONTHLY") {
      const index = start.y * 12 + start.m - 1 + step
      const y = Math.floor(index / 12), m = index % 12 + 1
      if (rule.bymonth.length && rule.bymonth.indexOf(m) === -1) return []
      return monthDays(rule, y, m, start.d)
    }
    return yearDays(rule, start.y + step, start)
  }

  return function next() {
    while (buffer.length === 0) {
      if (empty++ > MAX_EMPTY[rule.freq]) return null
      let days = candidates().sort((a, b) => a - b).filter((d, i, all) => i === 0 || d !== all[i - 1])
      if (rule.bysetpos.length) {
        const all = days
        days = all.filter((d, i) => rule.bysetpos.indexOf(i + 1) !== -1 || rule.bysetpos.indexOf(i - all.length) !== -1)
      }
      buffer = days.filter(d => d >= startDay)
    }
    empty = 0
    return buffer.shift()
  }
}

// ------------------------------------------------------------- time zones
//
// A zone is a list of clock changes, each { utc, offset } in seconds: from
// `utc` on, local time is UTC + offset.

const LAST_YEAR = 2100

// Rules as { start (wall), from, to, rule } where from/to are the offsets
// before and after the change.
export function buildZone(changes) {
  const out = []
  for (const change of changes) {
    const startDay = Math.floor(change.start / DAY), time = change.start - startDay * DAY
    out.push({ utc: change.start - change.from, offset: change.to, before: change.from })
    if (!change.rule) continue
    const next = ruleDays(startDay, change.rule)
    const limit = dayNumber(LAST_YEAR, 12, 31)
    for (let n = 0; n < 1000; n++) { // Outlook starts its rules in 1601
      const day = next()
      if (day === null || day > limit) break
      const utc = day * DAY + time - change.from
      if (change.until && utc > change.until) break
      if (day !== startDay) out.push({ utc, offset: change.to, before: change.from })
    }
  }
  out.sort((a, b) => a.utc - b.utc)
  return out
}

export function offsetAtUtc(zone, utc) {
  let offset = zone.length ? zone[0].before : 0
  for (const change of zone) {
    if (change.utc > utc) break
    offset = change.offset
  }
  return offset
}

// UTC seconds for a wall time. In the hour a clock change skips, the time is
// read with the offset from before it, as RFC 5545 asks; in the hour it
// repeats, the first one counts.
export function wallToUtc(zone, wall) {
  let offset = zone.length ? zone[0].before : 0
  for (const change of zone) {
    if (wall - Math.max(change.before, change.offset) < change.utc) break
    offset = change.offset
  }
  return wall - offset
}

// A POSIX TZ string, the last line of every zoneinfo file, as a zone:
// "CET-1CEST,M3.5.0,M10.5.0/3". Null when it uses a form this cannot read.
export function posixZone(text) {
  const name = "(?:<[^>]+>|[A-Za-z]{3,})", time = "([+-]?\\d{1,3}(?::\\d{2}){0,2})"
  const m = String(text || "").trim().match(new RegExp("^" + name + time + "(?:" + name + time + "?,([^,]+),([^,]+))?$"))
  if (!m) return null
  const std = 0 - seconds(m[1])
  if (!m[3]) return [{ utc: -1e15, offset: std, before: std }]
  const dst = m[2] ? 0 - seconds(m[2]) : std + 3600
  const toDst = posixChange(m[3], std, dst), toStd = posixChange(m[4], dst, std)
  return toDst && toStd ? buildZone([toDst, toStd]) : null
}

function seconds(text) {
  const sign = text.charAt(0) === "-" ? -1 : 1
  const p = text.replace(/^[+-]/, "").split(":")
  return sign * (p[0] * 3600 + (p[1] || 0) * 60 + (p[2] || 0) * 1) || 0
}

function posixChange(text, from, to) {
  const m = text.match(/^M(\d{1,2})\.([1-5])\.([0-6])(?:\/([+-]?\d{1,3}(?::\d{2}){0,2}))?$/)
  if (!m) return null
  const rule = readRule({ freq: "YEARLY", bymonth: +m[1], byday: (m[2] === "5" ? "-1" : m[2]) + WEEKDAYS[+m[3]] })
  const first = ruleDays(dayNumber(1970, 1, 1), rule)()
  // Changes outside 00:00-24:00 ("/-1") move to another weekday; keeping them
  // as a time on the named day is right everywhere but the day itself.
  return { start: first * DAY + (m[4] ? seconds(m[4]) : 7200), from, to, rule }
}
