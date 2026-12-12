.pragma library
.import "Markup.js" as Markup

// Reading an event's .ics file.
//
// Attendees, and Teams links stored in their own property, are not in khal's
// JSON, so the expanded view also reads the event's .ics file.

// RFC 5545: lines folded with CRLF + one space/tab; values escape , ; \ and n.
function unfoldIcs(text) {
  return String(text || "").replace(/\r\n?/g, "\n").replace(/\n[ \t]/g, "").split("\n")
}

function unescapeIcsValue(value) {
  return String(value).replace(/\\([\;,nN])/g, function(_, c) { return c === "n" || c === "N" ? "\n" : c })
}

function parseIcsLine(line) {
  // NAME;PARAM=VALUE;PARAM="quoted:value":VALUE
  var i = 0, inQuote = false
  for (; i < line.length; i++) {
    var ch = line.charAt(i)
    if (ch === "\"") inQuote = !inQuote
    else if (ch === ":" && !inQuote) break
  }
  var head = line.substr(0, i), value = line.substr(i + 1)
  // Split parameters on ";" outside quotes; CN="Smith; Jr" is one parameter.
  var parts = [], part = "", quoted = false
  for (var h = 0; h < head.length; h++) {
    var hc = head.charAt(h)
    if (hc === "\"") quoted = !quoted
    if (hc === ";" && !quoted) { parts.push(part); part = "" }
    else part += hc
  }
  parts.push(part)
  var params = {}
  for (var p = 1; p < parts.length; p++) {
    var eq = parts[p].indexOf("=")
    if (eq > 0) params[parts[p].substr(0, eq).toUpperCase()] = parts[p].substr(eq + 1).replace(/^"|"$/g, "")
  }
  return { name: parts[0].toUpperCase(), params: params, value: value }
}

function mailtoAddress(value) {
  return String(value || "").replace(/^mailto:/i, "").trim()
}

// Printed by ICS_LOOKUP_SCRIPT between files.
var FILE_SEPARATOR = "\x1e"

// The VEVENTs for one UID, as one list per .ics file. A recurring event has a
// master VEVENT and an override for each occurrence that was changed, all
// sharing the UID. detailsFor picks the one that belongs to an event.
function parseIcsDetails(text, uid) {
  return String(text || "").split(FILE_SEPARATOR)
    .map(function(file) { return parseFile(file, uid) })
    .filter(function(vevents) { return vevents.length > 0 })
}

function parseFile(text, uid) {
  var lines = unfoldIcs(text)
  var found = [], current = null, depth = 0
  for (var i = 0; i < lines.length; i++) {
    var line = lines[i]
    if (/^BEGIN:VEVENT$/i.test(line)) { current = { props: [] }; depth = 1; continue }
    if (!current) continue
    if (/^BEGIN:/i.test(line)) { depth++; continue }
    if (/^END:/i.test(line)) {
      depth--
      if (depth === 0) {
        if (current.uid === uid) found.push(readVevent(current.props))
        current = null
      }
      continue
    }
    if (depth !== 1) continue // skip VALARM and other nested components
    var prop = parseIcsLine(line)
    if (prop.name === "UID") current.uid = prop.value.trim()
    current.props.push(prop)
  }
  return found
}

function readVevent(props) {
  var vevent = { title: "", start: null, repeats: false, override: false, details: null }
  var out = { conference: "", url: "", description: "", organizer: null, attendees: [] }
  for (var j = 0; j < props.length; j++) {
    var pr = props[j]
    switch (pr.name) {
    case "SUMMARY": vevent.title = unescapeIcsValue(pr.value); break
    case "DTSTART": vevent.start = parseStart(pr.value); break
    case "RRULE": case "RDATE": vevent.repeats = true; break
    case "RECURRENCE-ID": vevent.override = true; break
    case "X-MICROSOFT-SKYPETEAMSMEETINGURL":
      if (!out.conference) out.conference = pr.value.trim()
      break
    case "URL": out.url = pr.value.trim(); break
    case "DESCRIPTION": out.description = Markup.cleanDescription(unescapeIcsValue(pr.value)); break
    case "ORGANIZER":
      out.organizer = { name: pr.params.CN || "", email: mailtoAddress(pr.value) }
      break
    case "ATTENDEE":
      if ((pr.params.CUTYPE || "INDIVIDUAL").toUpperCase() !== "INDIVIDUAL") break
      out.attendees.push({
        name: pr.params.CN || "",
        email: mailtoAddress(pr.value),
        status: (pr.params.PARTSTAT || "NEEDS-ACTION").toUpperCase(),
        organizer: false
      })
      break
    }
  }
  if (out.organizer) {
    for (var a = 0; a < out.attendees.length; a++) {
      if (out.attendees[a].email.toLowerCase() === out.organizer.email.toLowerCase()) out.attendees[a].organizer = true
    }
  }
  vevent.details = out
  return vevent
}

// DTSTART as { ms, slack }. Times in a named zone are read as if they were
// UTC, which is off by at most 14 hours; `slack` is how far off `ms` can be.
function parseStart(value) {
  var m = String(value).trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z?))?$/i)
  if (!m) return null
  return {
    ms: Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0)),
    slack: m[7] ? 60000 : 15 * 3600000
  }
}

function sameTitle(a, b) {
  function normal(text) { return Markup.bounded(String(text || "").split(/\s+/).join(" ").trim(), 400) }
  return normal(a || "(untitled)") === normal(b || "(untitled)")
}

// The details that belong to `ev`, or null. A UID is not proof: everyone
// invited knows it, and an event in any other calendar can reuse it to swap
// in its own meeting link. So title and start must match too, and when files
// disagree about the same event none of them is used.
function detailsFor(files, ev) {
  var chosen = null
  for (var f = 0; f < (files || []).length; f++) {
    var match = matchingVevent(files[f], ev)
    if (!match) continue
    if (chosen && JSON.stringify(chosen) !== JSON.stringify(match.details)) return null
    chosen = match.details
  }
  return chosen
}

// A changed occurrence wins over the recurring event it came from.
function matchingVevent(vevents, ev) {
  var master = null
  for (var i = 0; i < vevents.length; i++) {
    var v = vevents[i]
    if (!v.start || !sameTitle(v.title, ev.title)) continue
    var gap = ev.start - v.start.ms
    if (Math.abs(gap) <= v.start.slack) {
      if (v.override) return v
      master = v
    } else if (v.repeats && !v.override && gap > 0) {
      master = v
    }
  }
  return master
}

// Bash that prints the .ics files that may hold `$1` (a UID). Calendar folders
// come from the `path =` lines of khal's config; khal itself has no command
// that reveals where an event lives. Files are matched on the first 60 UID
// characters so a folded UID line still matches; parseIcsDetails then
// checks the full UID.
var ICS_LOOKUP_SCRIPT = [
  "cfg=\"${XDG_CONFIG_HOME:-$HOME/.config}/khal/config\"",
  "[ -f \"$cfg\" ] || cfg=\"$HOME/.khal/khal.conf\"",
  "[ -f \"$cfg\" ] || exit 3",
  "shopt -s nullglob",
  "IFS=$'\\n'",
  "dirs=()",
  "while IFS= read -r p; do",
  "  p=\"${p%%#*}\"; p=\"${p%\"${p##*[![:space:]]}\"}\"; p=\"${p#[\\\"\\']}\"; p=\"${p%[\\\"\\']}\"",
  "  p=\"${p/#\\~/$HOME}\"",
  "  for d in $p; do [ -d \"$d\" ] && dirs+=(\"$d\"); done",
  "done < <(sed -n 's/^[[:space:]]*path[[:space:]]*=[[:space:]]*//p' \"$cfg\")",
  "[ ${#dirs[@]} -gt 0 ] || exit 3",
  // Match UID as a property at the start of a line (not inside a description),
  // with everything but letters and digits bracketed so it is taken literally.
  // More than eight files sharing a UID is not a real event: print none. Each
  // file is read up to 256 KiB.
  "re=$(printf '%s' \"${1:0:60}\" | tr '\\n' ' ' | sed 's/[^A-Za-z0-9^]/[&]/g; s/\\^/\\\\^/g')",
  "[ ${#1} -ge 60 ] || re=\"${re}[[:space:]]*\\$\"",
  "mapfile -t files < <(grep -rlE --include='*.ics' -e \"^UID:${re}\" \"${dirs[@]}\" 2>/dev/null | head -n 9)",
  "[ ${#files[@]} -le 8 ] || exit 3",
  "for f in \"${files[@]}\"; do head -c 262144 \"$f\"; printf '\\n\\036\\n'; done"
].join("\n")
