# Omarchy Calendar Clock

> A fork of [derekross/omarchy-calendar](https://github.com/derekross/omarchy-calendar) 0.2.1 without the Google integration, with sync off by default and stricter handling of calendar invites.

![The calendar popup with demo events](preview.png)

## What's different in this fork

| | Original (0.2.1) | This fork |
| --- | --- | --- |
| Plugin id | `derekross.calendar` | `42matt.calendar` |
| Sync | Runs `vdirsyncer sync` every 15 minutes | Off until you set a command |
| Sync setup guide | Google and CalDAV | Fossify Calendar on Android, optional |
| Google Meet | Join button | None; Meet links in an event's text show as ordinary links |
| Directions | Google Maps by default, OpenStreetMap or Apple Maps | OpenStreetMap by default, or Apple Maps |
| Omarchy | 4 | 4, and updated for 4.6 (Qt 6.12) |
| Code | One `Model.js` | Split into smaller files in `src/` |

**Removed:** the Google Calendar setup guide, reading Meet links from Google's own event field, hiding Google's placeholder organizers, the Google Meet Join button, and Google Maps.

**Security changes:**

- Event text is limited in length and cleaned in one pass, so a crafted invite can't freeze the shell.
- Guest lists and meeting links from an `.ics` file must match the event's title and start time, not just its UID.
- Zoom and Teams app links open only for Zoom's and Teams' own hosts.
- Links are labelled with the host they really go to, and malformed ones are dropped.
- A sync that hangs is stopped along with everything it started.
- The plugin's state folder is readable only by you.

Updates come only from this fork. Both versions replace Omarchy's clock, so if you have the original installed, remove it first with `omarchy plugin remove derekross.calendar`. Your settings for it don't carry over.

## Features

An [Omarchy](https://omarchy.org) shell plugin that adds your calendar to Omarchy's clock:

- **Clock.** Takes the place of Omarchy's built-in clock in the bar. The label, its formats and the right-click format cycle work the same.
- **Month grid with events.** The clock's popup keeps its date, year bar and month grid, and each day with events gets a dot in each calendar's color. Click a day to see its events, and page through months to see what's coming up or what happened.
- **Agenda.** Under the grid is the next week of events, grouped by day, with each calendar's color and the event location.
- **Event details.** Click an event to expand it. It shows a **Join** button for Zoom, Microsoft Teams, Jitsi, Webex, Whereby, Signal and Discord links, plus **Directions** to the location, the description with clickable links, the organizer, and each guest's RSVP.
- **Notifications.** A desktop notification a few minutes before each timed event (10 by default). All-day events are skipped.
- **Optional sync.** Off by default. Set a sync command to share events with [Fossify Calendar](https://github.com/FossifyOrg/Calendar) on your phone.

It reads events with [khal](https://khal.readthedocs.io), which keeps calendars as plain `.ics` files on your computer. No account is needed.

## Requirements

- Omarchy 4 or newer (the Quickshell-based `omarchy-shell`)
- `khal` configured with at least one calendar. `khal list` should print your events.
- Optional: `vdirsyncer`, only for two-way sync with Fossify Calendar
- Already on Omarchy: `bash`, `grep`, `xdg-utils` and `wl-clipboard`

```bash
sudo pacman -S khal
```

If you've never set up khal, see [Setting up a calendar](#setting-up-a-calendar) below.

## Install

```bash
omarchy plugin add https://github.com/42matt/omarchy-calendar.git --enable
```

Omarchy installs plugins switched off by default and asks you to confirm; `--enable` turns it on straight away.

The plugin replaces `omarchy.clock` using Omarchy's clone mechanism (`"clonedFrom": "omarchy.clock"` in the manifest). When you enable it, it takes the clock's place in the bar and keeps the clock's settings. Anything that talks to the clock reaches this plugin instead, including the `Super + Ctrl + Alt + D` shortcut and `omarchy-shell shell toggle omarchy.clock`.

To put the stock clock back, disable the plugin:

```bash
omarchy plugin disable 42matt.calendar
```

Update with `omarchy plugin update 42matt.calendar`.

## Remove

```bash
omarchy plugin remove 42matt.calendar
```

This removes the plugin and puts the stock clock back. If you deleted the plugin folder by hand instead, the stock clock stays switched off; turn it back on with `omarchy plugin enable omarchy.clock`.

## Using it

| Action | Result |
| --- | --- |
| Left click the clock | Open or close the calendar |
| Right click the clock | Next label format |
| Middle click the clock | Pick a timezone |
| Click a day | Show that day's events |
| Click the date at the top | Back to today |
| Click an event | Expand or collapse its details |
| Double-click the year bar | Set a birth year for the life bar, as in Omarchy's clock |
| `←` / `→` (or `h` / `l`) | Previous / next day |
| `[` / `]` | Previous / next month |
| `{` / `}` | Previous / next year |
| `t` | Back to today |
| `w` | Start weeks on Sunday or Monday |
| `↑` / `↓` (or `k` / `j`) | Move between events |
| `Enter` | Expand or collapse the selected event |
| `m` | Join the selected event's meeting |
| `d` | Directions to the selected event's location |
| `s` / `r` | Sync now, if a sync command is set / re-read events |
| `Esc` | Collapse the event, or close the calendar |

## Settings

Change these in the Omarchy bar settings, or from a terminal with `omarchy bar set 42matt.calendar <key> <value>`:

| Key | Default | Meaning |
| --- | --- | --- |
| `format` | `dddd HH:mm` | The clock label, as a [Qt date format](https://doc.qt.io/qt-6/qml-qtqml-qt.html#formatDateTime-method); `ww` is the ISO week |
| `formatAlt` | `d MMMM 'W'ww yyyy` | An extra format in the right-click cycle |
| `notifications` | `true` | Notify before timed events |
| `leadMinutes` | `10` | How many minutes before an event to notify |
| `agendaDays` | `7` | How many days the agenda shows |
| `timeFormat` | `Match khal` | Event times: `Match khal`, `12-hour` or `24-hour` |
| `mapsProvider` | `OpenStreetMap` | Map site for directions: `OpenStreetMap` or `Apple Maps` |
| `syncIntervalMinutes` | `15` | How often to run the sync command, if one is set; `0` turns automatic syncing off |
| `syncCommand` | empty | The sync command, run with `sh -c`. Empty means never sync |

The clock's own settings (`weekStartDay`, `birthYear`, `lifeExpectancy`, `verticalFormat`) carry over and work as they do in Omarchy's clock.

Notifications come from the plugin's background service, so they keep working even if you remove the clock from the bar. Without the widget in the bar, the defaults above apply, so nothing syncs.

## Scripting

It also answers the stock clock's IPC target, so `omarchy-shell omarchy.clock refresh|toggle|cycleFormat|toggleWeekStart` keep working.

```bash
omarchy-shell shell toggle omarchy.clock   # open or close the calendar
omarchy-shell 42matt.calendar sync         # sync now, if a sync command is set
omarchy-shell 42matt.calendar refresh      # re-read khal
omarchy-shell 42matt.calendar status       # JSON: event count, loaded months, last sync, errors
```

## Setting up a calendar

### Local calendar

Create a folder for your events:

```bash
mkdir -p ~/.local/share/calendars/personal
```

Point khal at it in `~/.config/khal/config`:

```ini
[calendars]
[[personal]]
path = ~/.local/share/calendars/personal
type = calendar

[default]
default_calendar = personal
```

Add events with `khal new` or `ikhal`. That's all the plugin needs.

### Fossify Calendar (optional)

Fossify Calendar is an Android app with no sync server of its own, so there are two ways to share events with it.

**Copy a file, one way.** Export your events from Fossify Calendar to an `.ics` file, move it to your computer, and import it:

```bash
khal import --batch -a personal ~/Downloads/events.ics
```

Importing again updates events that are already there, but doesn't remove ones you deleted on the phone.

**Two-way sync.** This needs a CalDAV server that both devices can reach, such as a self-hosted [Radicale](https://radicale.org).

1. On the phone, add the server to [DAVx⁵](https://www.davx5.com), then turn on CalDAV sync in Fossify Calendar's settings and pick the calendar.
2. On the computer, install `vdirsyncer` and write `~/.config/vdirsyncer/config`:

   ```ini
   [general]
   status_path = "~/.local/share/vdirsyncer/status/"

   [pair fossify]
   a = "server"
   b = "local"
   collections = [["personal", "SERVER_CALENDAR_ID", "personal"]]

   [storage server]
   type = "caldav"
   url = "https://calendar.example.com/"
   username = "…"
   password.fetch = ["prompt", "CalDAV password"]

   [storage local]
   type = "filesystem"
   path = "~/.local/share/calendars/"
   fileext = ".ics"
   ```

   Replace `SERVER_CALENDAR_ID` with the last part of the calendar's address on the server. `prompt` only works in a terminal. For automatic syncing, have vdirsyncer [read the password from a command](https://vdirsyncer.pimutils.org/en/stable/keyring.html), such as your password manager.
3. Run `vdirsyncer discover`, then `vdirsyncer sync`.
4. Once that works without asking for anything, turn on syncing in the plugin:

   ```bash
   omarchy bar set 42matt.calendar syncCommand "vdirsyncer sync"
   ```

## How it works

The code is in `src/`.

- `Service.qml` is a headless Omarchy `service` plugin. Once a minute it runs `khal list --json …`, and it sends notifications through `omarchy-notification-send`. Events it has already notified about are recorded in `~/.local/state/omarchy-calendar/notified.json`, so restarting the shell doesn't repeat a notification.
- khal prints dates in each user's own locale format. At startup the service runs `khal printformats` and builds a matching parser, so `2026-09-24`, `24.09.2026`, `09/24/26` and `Thursday, September 24, 2026` all parse.
- Guest lists, and some Teams meeting links, aren't in khal's output. When you expand an event, the service finds its `.ics` file in the folders named by the `path =` lines of your khal config, and reads those details from it.
- If khal's date or time format is one the plugin can't read back (for example non-English month names), the agenda shows an error saying which setting to change. It doesn't guess, so it never shows wrong times.
- To browse another month, the panel asks the service for that month, and the service runs `khal list <start> 48d` for it. That covers any six-week grid. khal only accepts dates written in your own `longdateformat`, so the start date is written using the same `printformats` sample. Months are cached until the next sync or refresh, or until you next open the calendar if no sync command is set.
- `BarWidget.qml` and `Panel.qml` read events from the service. The logic lives in plain JavaScript files with no QML, so it can be tested with node: `Khal.js` (running khal and parsing its output), `Ics.js` (reading `.ics` files), `Agenda.js` (agenda rows and notifications), `Details.js` (the expanded event), `Markup.js` (cleaning and escaping text) and `Dates.js` (date labels).
- The clock label, month grid, year and life bars, and `ClockModel.js` are adapted from Omarchy's built-in clock (`shell/plugins/panels/clock`, MIT). They are kept close to upstream so upstream changes are easy to bring in.

## Security

Calendar invites come from other people, so everything in them is treated as untrusted:

- Titles, locations, descriptions and guest names are shown as plain text. The description's links are rebuilt from escaped text, and notification text is escaped too.
- Only `https://` and `http://` links, and app links to Zoom's and Teams' own hosts (`zoommtg://`, `zoomus://`, `msteams://`), are offered and opened. Anything else (`file://`, `smb://`, other app handlers) is dropped, and so are links containing spaces, control characters or backslashes. Links are labelled with the host they really go to.
- Guest lists and meeting links read from an `.ics` file are used only if its title and start time match the event, not just its UID. If two files disagree, neither is used.
- Long titles, locations and descriptions are cut, and descriptions are cleaned in a single pass, so a crafted event can't freeze the shell.
- Nothing from an invite ever reaches a shell. Every command runs with a fixed argument list. The event UID is passed to the `.ics` lookup as an argument and matched as escaped text.

What the plugin runs:

- `khal`
- your sync command, if you set one, through `timeout` and `sh -c`, stopped after five minutes (it's your own setting in `shell.json`, empty by default)
- `bash` with `grep`/`head` to read your own calendar files
- `mkdir` and `chmod` for its state folder, which only you can read
- `omarchy-notification-send`
- `xdg-open` for links you click
- `wl-copy` when you copy a meeting link
- `omarchy-menu-timezone` on middle click, like the stock clock

It makes no network requests of its own and needs no `sudo`.

## Development

```bash
git clone https://github.com/42matt/omarchy-calendar.git
ln -s "$PWD/omarchy-calendar" ~/.config/omarchy/plugins/42matt.calendar
omarchy-shell shell rescanPlugins
omarchy plugin enable 42matt.calendar

node --test tests/*.test.js        # unit tests for src/*.js
omarchy plugin validate .          # manifest check
```

Changes to the bar widget and panel reload when you save. Omarchy keeps the service loaded between reloads, so after editing `Service.qml`, run `omarchy restart shell`.

## License

MIT. Based on [omarchy-calendar](https://github.com/derekross/omarchy-calendar) by Derek Ross.
