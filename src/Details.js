.pragma library
.import "Markup.js" as Markup

// Everything the expanded view shows for one event: meeting link, other
// links, directions, organizer and guests.

var MEETING_SERVICES = [
  { label: "Zoom", pattern: /^(?:https:\/\/(?:[\w-]+\.)?zoom\.us\/(?:j|s|w|my|wc\/join)\/|zoommtg:\/\/(?:[\w-]+\.)?zoom\.us\/)/i },
  { label: "Microsoft Teams", pattern: /^(?:https:\/\/teams\.(?:microsoft|live)\.com\/(?:l\/meetup-join|meet)\/|msteams:\/\/teams\.(?:microsoft|live)\.com\/)/i },
  { label: "Jitsi", pattern: /^https:\/\/meet\.jit\.si\/[^\/?#]+/i },
  { label: "Webex", pattern: /^https:\/\/[\w-]+\.webex\.com\/(?:meet|join|[\w-]+\/j\.php)/i },
  { label: "Whereby", pattern: /^https:\/\/whereby\.com\/[^\/?#]+/i },
  { label: "Signal", pattern: /^https:\/\/signal\.group\/call\//i },
  { label: "Discord", pattern: /^https:\/\/discord\.(?:gg|com\/invite)\//i }
]

function meetingService(url) {
  for (var i = 0; i < MEETING_SERVICES.length; i++) {
    if (MEETING_SERVICES[i].pattern.test(url)) return MEETING_SERVICES[i].label
  }
  return ""
}

// Links in invites come from whoever sent them; only web links, and app links
// to Zoom's and Teams' own hosts, are offered, never file://, smb:// or
// arbitrary app handlers.
var OPENABLE_URL = /^(?:https?:\/\/[^\/?#]|(?:zoommtg|zoomus):\/\/(?:[\w-]+\.)?zoom\.us\/|msteams:\/\/teams\.(?:microsoft|live)\.com\/)/i

// Never part of a real link: spaces, control characters, quotes and brackets
// that end one, backslashes (browsers read them as "/"), invisible characters
// that reorder text, and the "…" that Markup.bounded leaves where it cut.
var UNSAFE_IN_URL = /[\s\x00-\x1f\x7f-\x9f<>"`\\\u200b-\u200f\u2026\u202a-\u202e\u2060-\u2069\ufeff]/

function isOpenableUrl(url) {
  var text = String(url || "")
  return text.length <= 4096 && OPENABLE_URL.test(text) && !UNSAFE_IN_URL.test(text)
}

// The host a link really goes to: "https://bank.com@evil.com" is evil.com.
function linkLabel(url) {
  var m = String(url).match(/^([a-z]+):\/\/([^\/?#]+)/i)
  if (!m) return url
  var host = m[2].slice(m[2].lastIndexOf("@") + 1).replace(/^www\./i, "")
  return /^https?$/i.test(m[1]) ? host : m[1].toLowerCase() + "://" + host
}

function personLabel(person) {
  if (!person) return ""
  return person.name && person.name !== person.email ? person.name : person.email
}

var MAP_PROVIDERS = {
  "OpenStreetMap": "https://www.openstreetmap.org/search?query=",
  "Apple Maps": "https://maps.apple.com/?q="
}

function directionsUrl(location, provider) {
  var text = String(location || "").trim()
  if (!text) return ""
  var urls = Markup.extractUrls(text)
  if (urls.length > 0 && text === urls[0]) return urls[0]
  return (MAP_PROVIDERS[provider] || MAP_PROVIDERS["OpenStreetMap"]) + encodeURIComponent(Markup.bounded(text, 300))
}

// Everything the expanded view shows, from the khal event plus (optionally)
// the parsed .ics details.
function eventDetails(ev, ics, mapsProvider) {
  ics = ics || null
  var description = Markup.cleanDescription(ev.description) || (ics ? ics.description : "")
  var candidates = []
  function add(url) {
    url = Markup.trimUrl(String(url || "").trim())
    if (isOpenableUrl(url) && candidates.indexOf(url) === -1) candidates.push(url)
  }
  if (ics && ics.conference) add(ics.conference)
  add(ev.url)
  if (ics) add(ics.url)
  var fromLocation = Markup.extractUrls(ev.location)
  for (var i = 0; i < fromLocation.length; i++) add(fromLocation[i])
  var fromDescription = Markup.extractUrls(description)
  for (var d = 0; d < fromDescription.length; d++) add(fromDescription[d])

  var meeting = null
  var links = []
  for (var c = 0; c < candidates.length; c++) {
    var service = meetingService(candidates[c])
    if (service && !meeting) meeting = { label: service, url: candidates[c] }
    else links.push({ label: linkLabel(candidates[c]), url: candidates[c] })
  }

  // A location that is only a meeting link is not a place to get directions to.
  var location = ev.location
  var locationIsLink = fromLocation.length > 0 && location.trim() === fromLocation[0]
  var organizer = (ics && ics.organizer) || ev.organizer || null

  return {
    meeting: meeting,
    links: links,
    location: locationIsLink ? "" : location,
    directions: locationIsLink ? "" : directionsUrl(location, mapsProvider),
    description: description,
    organizer: organizer,
    attendees: ics ? ics.attendees : [],
    repeating: ev.repeating,
    status: ev.status
  }
}

var ATTENDEE_STATUS = {
  "ACCEPTED": { glyph: "󰄬", label: "Going" },
  "DECLINED": { glyph: "󰅖", label: "Declined" },
  "TENTATIVE": { glyph: "󰋗", label: "Maybe" },
  "DELEGATED": { glyph: "󰁔", label: "Delegated" },
  "NEEDS-ACTION": { glyph: "󰇘", label: "Awaiting reply" }
}

function attendeeStatus(status) {
  return ATTENDEE_STATUS[status] || ATTENDEE_STATUS["NEEDS-ACTION"]
}

function attendeeSummary(attendees) {
  var counts = { going: 0, maybe: 0, declined: 0, waiting: 0 }
  for (var i = 0; i < attendees.length; i++) {
    var s = attendees[i].status
    if (s === "ACCEPTED") counts.going++
    else if (s === "TENTATIVE") counts.maybe++
    else if (s === "DECLINED") counts.declined++
    else counts.waiting++
  }
  var parts = []
  if (counts.going) parts.push(counts.going + " going")
  if (counts.maybe) parts.push(counts.maybe + " maybe")
  if (counts.declined) parts.push(counts.declined + " declined")
  if (counts.waiting) parts.push(counts.waiting + " awaiting")
  return attendees.length + (attendees.length === 1 ? " guest" : " guests") + (parts.length ? " · " + parts.join(", ") : "")
}
