.pragma library

// Public holidays as all-day events beside the calendar's own.

var COLOR = "#e5737f"

// `years` maps a year to its list of { date, name, everywhere }.
function eventsBetween(years, country, from, to) {
  var out = []
  for (var year = new Date(from).getFullYear(); year <= new Date(to).getFullYear(); year++) {
    var list = years[year] || []
    for (var i = 0; i < list.length; i++) {
      var p = String(list[i].date).split("-")
      var start = new Date(+p[0], +p[1] - 1, +p[2]).getTime()
      var end = new Date(+p[0], +p[1] - 1, +p[2] + 1).getTime()
      if (!(start < to && end > from)) continue
      out.push({
        key: "holiday|" + country + "|" + list[i].name + "|" + start,
        uid: "", title: String(list[i].name), calendar: list[i].everywhere ? "Public holiday" : "Public holiday in some regions",
        color: COLOR, location: "", description: "", url: "", status: "", repeating: false,
        allDay: true, start: start, end: end, ics: null, editable: false, holiday: true, ref: null
      })
    }
  }
  return out
}

// Holidays go first within a day's all-day events.
function merge(events, holidays) {
  return holidays.concat(events).sort(function(a, b) {
    return a.start - b.start || (b.allDay ? 1 : 0) - (a.allDay ? 1 : 0) || (b.holiday ? 1 : 0) - (a.holiday ? 1 : 0) || a.title.localeCompare(b.title)
  })
}
