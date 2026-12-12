.pragma library

// Text from invites: HTML cleaned to plain text, links found in it, and the
// escaped markup the panel and notifications show.

var URL_PATTERN = /\b(?:https?:\/\/|zoommtg:\/\/|msteams:\/\/)[^\s<>"'`\\]+/gi

function trimUrl(url) {
  // Sentence punctuation and unbalanced closing brackets are not part of a
  // link. Brackets are counted once: this runs on whatever an invite holds.
  var extra = { ")": 0, "]": 0 }
  for (var i = 0; i < url.length; i++) {
    switch (url.charAt(i)) {
    case "(": extra[")"]--; break
    case "[": extra["]"]--; break
    case ")": extra[")"]++; break
    case "]": extra["]"]++; break
    }
  }
  var end = url.length
  for (; end > 0; end--) {
    var ch = url.charAt(end - 1)
    if (".,;:!?".indexOf(ch) !== -1) continue
    if ((ch === ")" || ch === "]") && extra[ch] > 0) { extra[ch]--; continue }
    break
  }
  return url.slice(0, end)
}

function extractUrls(text) {
  var found = String(text || "").match(URL_PATTERN) || []
  var out = []
  for (var i = 0; i < found.length; i++) {
    var url = trimUrl(found[i])
    if (url && out.indexOf(url) === -1) out.push(url)
  }
  return out
}

function decodeEntities(text) {
  return String(text)
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, "\"")
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, function(_, n) { return String.fromCharCode(parseInt(n, 10)) })
    .replace(/&amp;/gi, "&")
}

// At most `max` characters of `value`, cut at a space when there is one so a
// link is dropped rather than shortened into a different link.
function bounded(value, max) {
  var text = String(value || "")
  if (text.length <= max) return text
  var end = max
  while (end > 0 && !/\s/.test(text.charAt(end))) end--
  if (end > 0) return text.slice(0, end) + " …"
  var code = text.charCodeAt(max - 1)
  return text.slice(0, code >= 0xD800 && code <= 0xDBFF ? max - 1 : max) + "…" // keep emoji whole
}

var MAX_DESCRIPTION = 8192

// Plain text from a description that may be HTML (some calendar apps store it
// that way) or carry literal "\n" escapes. Anchor targets are kept in the
// text so the links survive.
//
// Descriptions come from whoever sent the invite and this runs in the shell's
// own process, so it works in one pass over a limited length: a regex that
// backtracks could be made to freeze the desktop.
function cleanDescription(value) {
  var text = bounded(value, MAX_DESCRIPTION)
    .replace(/\r\n?/g, "\n").replace(/\\n/g, "\n").replace(/\\,/g, ",")
  var plain = stripTags(text)
  if (plain !== null) text = decodeEntities(plain)
  return text.split("\n").map(trimLineEnd).join("\n").replace(/\n{3,}/g, "\n\n").trim()
}

function trimLineEnd(line) {
  var end = line.length
  while (end > 0 && (line.charAt(end - 1) === " " || line.charAt(end - 1) === "\t")) end--
  return line.slice(0, end)
}

// `text` without its HTML tags, or null when it has none. "a < b" and
// "<https://example.com>" are not tags.
function stripTags(text) {
  var out = []
  var found = false
  var anchor = null
  var lastClose = text.lastIndexOf(">")
  var pos = 0
  while (true) {
    var lt = text.indexOf("<", pos)
    if (lt === -1 || lt > lastClose) break
    out.push(text.slice(pos, lt))
    var name = text.substr(lt + 1, 40).match(/^(\/?)([a-z][a-z0-9]*(?::[a-z][a-z0-9]*)?)(?=[\s\/>])/i)
    if (!name && text.substr(lt + 1, 3) !== "!--") {
      out.push("<")
      pos = lt + 1
      continue
    }
    var gt = text.indexOf(">", lt)
    var tag = text.slice(lt + 1, gt)
    pos = gt + 1
    found = true
    if (!name) continue
    var closing = name[1] === "/"
    switch (name[2].toLowerCase()) {
    case "a":
      if (!closing) {
        var href = tag.match(/\shref\s*=\s*(?:"([^"]+)"|'([^']+)')/i)
        anchor = href ? { href: href[1] || href[2], from: out.length } : null
      } else if (anchor) {
        var label = out.splice(anchor.from).join("").trim()
        out.push(!label || decodeEntities(label) === decodeEntities(anchor.href)
          ? anchor.href : label + " (" + anchor.href + ")")
        anchor = null
      }
      break
    case "br": out.push("\n"); break
    case "li": out.push(closing ? "\n" : "• "); break
    case "p": case "div": case "tr":
    case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
      if (closing) out.push("\n")
      break
    }
  }
  if (!found) return null
  out.push(text.slice(pos))
  return out.join("")
}

function escapeHtml(text) {
  return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
}

// Description as StyledText with clickable links; everything else escaped.
function linkifiedHtml(text) {
  var source = String(text || "")
  var out = ""
  var last = 0
  var re = new RegExp(URL_PATTERN.source, "gi")
  var m
  while ((m = re.exec(source)) !== null) {
    var url = trimUrl(m[0])
    out += escapeHtml(source.substring(last, m.index))
    out += "<a href=\"" + escapeHtml(url) + "\">" + escapeHtml(url) + "</a>"
    last = m.index + url.length
    re.lastIndex = last
  }
  out += escapeHtml(source.substring(last))
  return out.replace(/\n/g, "<br>")
}
