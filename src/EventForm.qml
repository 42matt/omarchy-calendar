import QtQuick
import QtQuick.Controls as QQC
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Dates.js" as Dates
import "EventForm.js" as Form

// Adding or changing an event, shown in the popup in place of the month.
// Enter saves from any field (Ctrl+Enter in the notes), Escape goes back.
Column {
  id: root

  property var service: null
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family

  // What is being edited: an event's ref, or null for a new one. `one` is a
  // single occurrence of a repeat.
  property var ref: null
  property bool one: false
  property bool allDay: false
  property string repeatFreq: ""
  property var repeatDays: []
  property int repeatCount: 0
  property bool hasRepeat: true
  property bool custom: false
  property string calendar: "own"
  property string error: ""
  property bool busy: false
  // The start the end was last lined up with.
  property double anchor: 0

  readonly property bool use24h: service ? service.use24h : true
  readonly property color dim: Qt.darker(foreground, 1.4)
  readonly property real labelWidth: Style.space(76)

  signal done(double day)
  signal canceled()

  spacing: Style.space(10)

  function fill(form, forRef, justOne) {
    ref = forRef
    one = justOne
    error = ""
    busy = false
    titleField.text = form.title
    locationField.text = form.location
    notesField.text = form.notes
    allDay = form.allDay
    var lastDay = form.allDay ? Form.addDays(form.end, -1) : form.end
    startDate.text = Form.dateText(form.start)
    endDate.text = Form.dateText(lastDay)
    startTime.text = Dates.formatClock(form.allDay ? Form.defaults(form.start, Date.now()).start : form.start, use24h)
    endTime.text = Dates.formatClock(form.allDay ? Form.defaults(form.start, Date.now()).end : form.end, use24h)
    anchor = currentStart()
    var repeat = form.repeat || { freq: "" }
    hasRepeat = !!form.repeat
    custom = repeat.freq === "custom"
    repeatFreq = repeat.freq
    repeatDays = repeat.days || []
    repeatCount = repeat.count || 0
    interval.text = String(repeat.interval || 1)
    until.text = repeat.until ? Form.dateText(repeat.until) : ""
    calendar = "own"
    titleField.forceActiveFocus()
    if (!forRef) return
    titleField.cursorPosition = titleField.text.length
  }

  function currentStart() {
    var day = Form.parseDate(startDate.text, Date.now()), time = Form.parseTime(startTime.text)
    return day === null || time === null ? 0 : Form.withMinutes(day, time)
  }

  // Moving the start moves the end with it, keeping the length.
  function followStart() {
    var start = currentStart(), endDay = Form.parseDate(endDate.text, start), endMinutes = Form.parseTime(endTime.text)
    if (!start || !anchor || start === anchor || endDay === null || endMinutes === null) return
    var end = Form.withMinutes(endDay, endMinutes) + (start - anchor)
    endDate.text = Form.dateText(end)
    endTime.text = Dates.formatClock(end, use24h)
    anchor = start
  }

  function stepDate(field, days) {
    var day = Form.parseDate(field.text, Date.now())
    if (day !== null) field.text = Form.dateText(Form.addDays(day, days))
  }

  function stepTime(field, minutes) {
    var time = Form.parseTime(field.text)
    if (time !== null) field.text = Dates.formatClock(Form.withMinutes(Date.now(), (time + minutes + 1440) % 1440), use24h)
  }

  function toggleDay(day) {
    var next = repeatDays.filter(function(d) { return d !== day })
    if (next.length === repeatDays.length) next.push(day)
    repeatDays = next
  }

  function submit() {
    if (busy || !service) return
    followStart()
    var read = Form.read({
      title: titleField.text, location: locationField.text, notes: notesField.text, allDay: allDay,
      startDate: startDate.text, startTime: startTime.text, endDate: endDate.text, endTime: endTime.text,
      repeat: hasRepeat ? { freq: repeatFreq, interval: interval.text, days: repeatDays, until: until.text, count: repeatCount } : null
    }, Date.now())
    if (read.error) {
      error = read.error
      var fields = { title: titleField, startDate: startDate, endDate: endDate, startTime: startTime, endTime: endTime, interval: interval, until: until }
      if (fields[read.field]) fields[read.field].forceActiveFocus()
      return
    }
    error = ""
    busy = true
    service.saveEvent(ref, one, read.form, calendar, function(message) {
      if (!root) return // closed while saving
      busy = false
      error = message
      if (!message) root.done(Dates.startOfDay(read.form.start))
    })
  }

  Keys.onEscapePressed: root.canceled()

  component Label: Text {
    width: root.labelWidth
    textFormat: Text.PlainText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.bodySmall
    anchors.verticalCenter: parent ? parent.verticalCenter : undefined
  }

  component Field: TextField {
    foreground: root.foreground
    font.family: root.fontFamily
    Keys.onReturnPressed: root.submit()
    Keys.onEnterPressed: root.submit()
  }

  component DateField: Field {
    width: Style.space(120)
    placeholderText: "yyyy-mm-dd"
    Keys.onUpPressed: root.stepDate(this, 1)
    Keys.onDownPressed: root.stepDate(this, -1)
  }

  component TimeField: Field {
    width: Style.space(root.use24h ? 76 : 100)
    placeholderText: "hh:mm"
    visible: !root.allDay
    Keys.onUpPressed: root.stepTime(this, 15)
    Keys.onDownPressed: root.stepTime(this, -15)
  }

  PanelSectionHeader {
    text: !root.ref ? "NEW EVENT" : root.one ? "CHANGE THIS ONE" : "CHANGE EVENT"
    foreground: root.foreground
    fontFamily: root.fontFamily
  }

  Field {
    id: titleField
    width: parent.width
    placeholderText: "Title"
    maximumLength: 500
  }

  Row {
    spacing: Style.space(8)
    Label { text: "All day" }
    ToggleSwitch {
      checked: root.allDay
      foreground: root.foreground
      activeFocusOnTab: true
      Keys.onSpacePressed: root.allDay = !root.allDay
      hasCursor: activeFocus
      onToggled: root.allDay = !root.allDay
    }
  }

  Row {
    spacing: Style.space(8)
    Label { text: "Starts" }
    DateField { id: startDate; onEditingFinished: root.followStart() }
    TimeField { id: startTime; onEditingFinished: root.followStart() }
  }

  Row {
    spacing: Style.space(8)
    Label { text: "Ends" }
    DateField { id: endDate }
    TimeField { id: endTime }
  }

  Row {
    visible: root.hasRepeat
    spacing: Style.space(8)
    Label { text: "Repeats" }
    Dropdown {
      width: Style.space(170)
      showLabel: false
      foreground: root.foreground
      fontFamily: root.fontFamily
      value: root.repeatFreq
      options: [
        { value: "", label: "Never" }, { value: "DAILY", label: "Daily" }, { value: "WEEKLY", label: "Weekly" },
        { value: "MONTHLY", label: "Monthly" }, { value: "YEARLY", label: "Yearly" }
      ].concat(root.custom ? [{ value: "custom", label: "Custom (kept)" }] : [])
      onChanged: function(value) { root.repeatFreq = value }
    }
  }

  Row {
    visible: root.hasRepeat && root.repeatFreq !== "" && root.repeatFreq !== "custom"
    spacing: Style.space(8)
    Label { text: "Every" }
    Field {
      id: interval
      width: Style.space(50)
      inputMethodHints: Qt.ImhDigitsOnly
    }
    Text {
      anchors.verticalCenter: parent.verticalCenter
      textFormat: Text.PlainText
      text: {
        var unit = { DAILY: "day", WEEKLY: "week", MONTHLY: "month", YEARLY: "year" }[root.repeatFreq] || ""
        return (interval.text.trim() === "1" ? unit : unit + "s") + (root.repeatCount > 0 ? ", " + root.repeatCount + " times, or until" : " until")
      }
      color: root.dim
      font.family: root.fontFamily
      font.pixelSize: Style.font.bodySmall
    }
    DateField {
      id: until
      placeholderText: root.repeatCount > 0 ? "" : "forever"
    }
  }

  Row {
    visible: root.hasRepeat && root.repeatFreq === "WEEKLY"
    spacing: Style.space(8)
    Label { text: "On" }
    Row {
      spacing: Style.space(4)
      Repeater {
        model: [1, 2, 3, 4, 5, 6, 0]
        Button {
          required property int modelData
          readonly property int firstDay: { var d = Form.parseDate(startDate.text, Date.now()); return d === null ? -1 : new Date(d).getDay() }
          text: ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"][modelData]
          bordered: true
          focusable: true
          horizontalPadding: Style.space(7)
          // The day it starts on always counts.
          selected: modelData === firstDay || root.repeatDays.indexOf(modelData) !== -1
          foreground: root.foreground
          fontFamily: root.fontFamily
          fontSize: Style.font.bodySmall
          onClicked: root.toggleDay(modelData)
        }
      }
    }
  }

  Field {
    id: locationField
    width: parent.width
    placeholderText: "Location"
    maximumLength: 1000
  }

  QQC.TextArea {
    id: notesField
    width: parent.width
    height: Math.max(Style.space(64), Math.min(implicitHeight, Style.space(180)))
    placeholderText: "Notes"
    placeholderTextColor: Qt.darker(root.foreground, 1.8)
    textFormat: TextEdit.PlainText
    wrapMode: TextEdit.Wrap
    clip: true
    color: root.foreground
    selectionColor: Style.selectionFillFor(root.foreground, Commons.Color.accent)
    selectedTextColor: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
    leftPadding: Style.spacing.controlPaddingX
    rightPadding: Style.spacing.controlPaddingX
    KeyNavigation.priority: KeyNavigation.BeforeItem
    KeyNavigation.tab: saveButton
    KeyNavigation.backtab: locationField
    Keys.onPressed: function(event) {
      if ((event.key === Qt.Key_Return || event.key === Qt.Key_Enter) && (event.modifiers & Qt.ControlModifier)) {
        root.submit()
        event.accepted = true
      }
    }
    background: BorderSurface {
      color: Style.controlFill(notesField.activeFocus, notesField.hovered, root.foreground, Commons.Color.accent)
      borderSpec: Border.controlSpec(notesField.activeFocus ? "focus" : notesField.hovered ? "hover-cursor" : "normal", root.foreground, Commons.Color.accent)
      radius: Style.cornerRadius
    }
  }

  Row {
    visible: !root.ref && !!root.service && root.service.editableSources.length > 1
    spacing: Style.space(8)
    Label { text: "Calendar" }
    Dropdown {
      width: Style.space(200)
      showLabel: false
      foreground: root.foreground
      fontFamily: root.fontFamily
      value: root.calendar
      options: root.service ? root.service.editableSources.map(function(s) { return { value: s.id, label: s.name } }) : []
      onChanged: function(value) { root.calendar = value }
    }
  }

  Text {
    visible: root.error !== ""
    width: parent.width
    wrapMode: Text.Wrap
    textFormat: Text.PlainText
    text: root.error
    color: Commons.Color.urgent
    font.family: root.fontFamily
    font.pixelSize: Style.font.bodySmall
  }

  Row {
    spacing: Style.space(8)
    Button {
      id: saveButton
      text: root.busy ? "Saving…" : root.ref ? "Save" : "Add"
      iconText: "󰄬"
      bordered: true
      active: true
      focusable: true
      foreground: root.foreground
      fontFamily: root.fontFamily
      onClicked: root.submit()
    }
    Button {
      text: "Cancel"
      bordered: true
      focusable: true
      foreground: root.foreground
      fontFamily: root.fontFamily
      onClicked: root.canceled()
    }
  }
}
