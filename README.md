# Omarchy Calendar Clock

> A fork of [derekross/omarchy-calendar](https://github.com/derekross/omarchy-calendar) 0.2.1 that needs no setup: add and edit events right in the popup, import from Fossify Calendar, and see public holidays. No Google integration, no khal.

![The calendar popup with demo events](preview.png)

## What's different in this fork

| | Original (0.2.1) | This fork |
| --- | --- | --- |
| Plugin id | `derekross.calendar` | `42matt.calendar` |
| Sync | Runs `vdirsyncer sync` every 15 minutes | Off until you set a command |
| Events | Read through khal, which you set up yourself | Added and edited in the popup, stored as `.ics` files |
| Phone | Google and CalDAV sync | Import and export with Fossify Calendar on Android |
| Holidays | None | Public holidays of 204 countries, optional |
| Google Meet | Join button | None; Meet links in an event's text show as ordinary links |
| Directions | Google Maps by default, OpenStreetMap or Apple Maps | OpenStreetMap by default, or Apple Maps |
| Omarchy | 4 | 4, and updated for 4.6 (Qt 6.12) |
| Code | One `Model.js` | Split into smaller files in `src/` |

**Removed:** the Google Calendar setup guide, reading Meet links from Google's own event field, hiding Google's placeholder organizers, the Google Meet Join button, and Google Maps.

**Security changes:**

- Event text is limited in length and cleaned in one pass, so a crafted invite can't freeze the shell.
- Guest lists and meeting links come only from the event they belong to.
- Calendar files are parsed in a separate thread with bounded repeats, so a broken one can't freeze the shell.
- Zoom and Teams app links open only for Zoom's and Teams' own hosts.
- Links are labelled with the host they really go to, and malformed ones are dropped.
- A sync that hangs is stopped along with everything it started.
- The plugin's state folder is readable only by you.

Updates come only from this fork. Both versions replace Omarchy's clock, so if you have the original installed, remove it first with `omarchy plugin remove derekross.calendar`. Your settings for it don't carry over.

## Features

An [Omarchy](https://omarchy.org) shell plugin that adds your calendar to Omarchy's clock:

- **Clock.** Takes the place of Omarchy's built-in clock in the bar. The label, its formats and the right-click format cycle work the same.
- **Month grid with events.** The clock's popup keeps its date, year bar and month grid, and each day with events gets a dot in each calendar's color. Click a day to see its events, and page through months to see what's coming up or what happened.
- **Add, edit, delete.** Press `+`, double-click a day or hit `n`. Events can last all day or repeat daily, weekly, monthly or yearly. Change or delete one occurrence or all of them, and undo.
- **Holidays.** Pick a country in the settings, such as Poland, and its public holidays show up under their local names.
- **Import, link, export.** Bring in a Fossify Calendar export, link an `.ics` file or folder you already have, or save your calendar to a file, all with a file picker.
- **Agenda.** Under the grid is the next week of events, grouped by day, with each calendar's color and the event location.
- **Event details.** Click an event to expand it. It shows a **Join** button for Zoom, Microsoft Teams, Jitsi, Webex, Whereby, Signal and Discord links, plus **Directions** to the location, the description with clickable links, the organizer, and each guest's RSVP.
- **Notifications.** A desktop notification a few minutes before each timed event (10 by default). All-day events are skipped.

Events are plain `.ics` files on your computer. No account is needed.

## Requirements

- Omarchy 4 or newer (the Quickshell-based `omarchy-shell`)
- Already on Omarchy: `python3` with `python-gobject`, `xdg-utils` and `wl-clipboard`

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
| Double-click a day, or `+` | New event on that day |
| The gear | Calendars, import and export, holidays, notifications |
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
| `n` | New event on the chosen day |
| `e` / `Delete` | Edit / delete the selected event; for a repeating one, `1` is only this one and `2` is all |
| `u` | Undo the last change |
| `,` | Settings |
| `m` | Join the selected event's meeting |
| `d` | Directions to the selected event's location |
| `r` | Re-read the calendar files |
| `s` | Run the sync command, if one is set |
| `Esc` | Go back, or close the calendar |

In the event form, `Enter` saves and `Esc` cancels. Dates can be typed as `2026-12-24`, `24.12.2026` or `24.12`, and times as `9`, `930`, `9:30` or `9:30 pm`. `↑` and `↓` change a date by a day and a time by 15 minutes.

## Settings

The gear in the popup covers the everyday ones. All of them are in the Omarchy bar settings, or can be set from a terminal with `omarchy bar set 42matt.calendar <key> <value>`:

| Key | Default | Meaning |
| --- | --- | --- |
| `format` | `dddd HH:mm` | The clock label, as a [Qt date format](https://doc.qt.io/qt-6/qml-qtqml-qt.html#formatDateTime-method); `ww` is the ISO week |
| `formatAlt` | `d MMMM 'W'ww yyyy` | An extra format in the right-click cycle |
| `notifications` | `true` | Notify before timed events |
| `leadMinutes` | `10` | How many minutes before an event to notify |
| `agendaDays` | `7` | How many days the agenda shows |
| `timeFormat` | `Match clock` | Event times: `Match clock` (like the clock label), `12-hour` or `24-hour` |
| `holidayCountry` | empty | Two-letter code of the country whose holidays to show, such as `PL` |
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
omarchy-shell 42matt.calendar refresh      # re-read the calendar files
omarchy-shell 42matt.calendar status       # JSON: event count, loaded months, last sync, errors
```

## Your calendars

There is nothing to set up: new events go into **Personal**, in `~/.local/share/omarchy-calendar/events/`. Everything else is behind the gear.

| | What it does |
| --- | --- |
| **Import** | Copies the events of an `.ics` file into Personal |
| **Link file** | Shows an `.ics` file where it is, read-only, and follows its changes |
| **Link folder** | Shows a folder of `.ics` files, such as a khal or vdirsyncer calendar. You can add, edit and delete events in it |
| **Export** | Saves Personal to one `.ics` file |

Changes made by other programs show up within a minute, or when you open the calendar.

### Fossify Calendar

Fossify Calendar is an Android app with no sync of its own, so events travel as files:

- **From the phone:** export your events to an `.ics` file in Fossify Calendar, move it to your computer, and choose **Import**. Importing a newer export updates the events that are already there. Events you have edited on the computer since are kept, and events deleted on the phone are not removed.
- **To the phone:** choose **Export**, move the file to the phone, and import it in Fossify Calendar.

### Sync command

If you already sync a folder of `.ics` files, link the folder and the plugin can run your sync command:

```bash
omarchy bar set 42matt.calendar syncCommand "vdirsyncer sync"
```

## How it works

The code is in `src/`.

- `Service.qml` is a headless Omarchy `service` plugin. It keeps the events, saves changes, and sends notifications through `omarchy-notification-send`. Once a minute it checks whether a calendar file changed. Events it has already notified about are recorded in `~/.local/state/omarchy-calendar/notified.json`, so restarting the shell doesn't repeat a notification.
- `calendar-io.py` does all file access: reading calendars, writing changes, opening the desktop's file picker and loading holidays. A write names the text it replaces, so a file that something else changed in the meantime is left alone.
- `worker.mjs` runs `Store.mjs` in its own thread. The store turns `.ics` files into events and works out what to write for each change. `Recur.mjs` does repeats and time zones; [ical.js](https://github.com/kewisch/ical.js) reads and writes the files.
- Events added here have no time zone, so 09:00 stays 09:00 when the clocks change. Events from elsewhere keep the zone they came with. Fossify Calendar exports repeating events in UTC; those are turned back into local time.
- Each event is one file. Changing one occurrence of a repeat is stored the standard way (`RECURRENCE-ID` and `EXDATE`), so other calendar programs understand it.
- Repeats the form can't show, such as "second Monday of the month", are displayed and kept as they are. Events that repeat within a day or by week number are shown once.
- `BarWidget.qml` and `Panel.qml` show the events, `EventForm.qml` the form and `SettingsPage.qml` the settings. The rest of the logic is in plain JavaScript files that run under node: `Agenda.js`, `Details.js`, `EventForm.js`, `Holidays.js`, `Markup.js` and `Dates.js`.
- The clock label, month grid, year and life bars, and `ClockModel.js` are adapted from Omarchy's built-in clock (`shell/plugins/panels/clock`, MIT). They are kept close to upstream so upstream changes are easy to bring in.

## Security

Calendar invites come from other people, so everything in them is treated as untrusted:

- Titles, locations, descriptions and guest names are shown as plain text. The description's links are rebuilt from escaped text, and notification text is escaped too.
- Only `https://` and `http://` links, and app links to Zoom's and Teams' own hosts (`zoommtg://`, `zoomus://`, `msteams://`), are offered and opened. Anything else (`file://`, `smb://`, other app handlers) is dropped, and so are links containing spaces, control characters or backslashes. Links are labelled with the host they really go to.
- Calendar files are parsed outside the shell's own thread, with limits on size and on how far a repeat is followed.
- Changes are written only inside your own calendar folders, never through a link to somewhere else.
- Long titles, locations and descriptions are cut, and descriptions are cleaned in a single pass, so a crafted event can't freeze the shell.
- Nothing from an invite ever reaches a shell. Every command runs with a fixed argument list. Calendar data reaches `calendar-io.py` as JSON on its standard input.

What the plugin runs:

- `python3` for `calendar-io.py`
- your sync command, if you set one, through `timeout` and `sh -c`, stopped after five minutes (it's your own setting in `shell.json`, empty by default)
- `mkdir` and `chmod` for its state and data folders, which only you can read
- `omarchy-notification-send`
- `xdg-open` for links you click
- `wl-copy` when you copy a meeting link
- `omarchy-menu-timezone` on middle click, like the stock clock

Its only network request is for holidays, and only once you choose a country: it asks `date.nager.at` for that country and year, and keeps the answer for 60 days. It needs no `sudo`.

## Development

```bash
git clone https://github.com/42matt/omarchy-calendar.git
ln -s "$PWD/omarchy-calendar" ~/.config/omarchy/plugins/42matt.calendar
omarchy-shell shell rescanPlugins
omarchy plugin enable 42matt.calendar

node --test tests/                 # unit tests
omarchy plugin validate .          # manifest check
```

Changes to the bar widget and panel reload when you save. Omarchy keeps the service loaded between reloads, so after editing `Service.qml`, run `omarchy restart shell`.

## License

MIT, except `src/vendor/ical.mjs`, which is ical.js under [MPL-2.0](src/vendor/ical.LICENSE). Based on [omarchy-calendar](https://github.com/derekross/omarchy-calendar) by Derek Ross.
