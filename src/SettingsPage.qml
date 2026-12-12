import QtQuick
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Countries.js" as Countries

// Calendars, holidays and the everyday settings, shown in the popup in place
// of the month. The rest stays in Omarchy's bar settings.
Column {
  id: root

  property var service: null
  property color foreground: Commons.Color.foreground
  property string fontFamily: Style.font.family
  property string message: ""
  property bool failed: false
  // What the path box is for, when there is no file picker; empty hides it.
  property string typing: ""

  readonly property color dim: Qt.darker(foreground, 1.4)

  signal closed()
  // Settings to store, as { key: value }.
  signal changed(var values)
  // Asks for a file; the popup closes for the picker and comes back with picked().
  signal pickRequested(string action, string kind, string title)

  spacing: Style.space(10)
  focus: true
  Keys.onEscapePressed: root.closed()

  function report(error, text) {
    failed = error !== ""
    message = error || text
  }

  function start(action) {
    message = ""
    typing = ""
    var kind = action === "export" ? "save" : action === "folder" ? "folder" : "open"
    var title = { "import": "Import a calendar file", "file": "Link a calendar file", "folder": "Link a calendar folder", "export": "Export the calendar" }[action]
    pickRequested(action, kind, title)
  }

  function picked(action, error, path) {
    if (error) {
      report(error, "")
      typing = action
      Qt.callLater(function() { pathField.forceActiveFocus() })
    } else if (path) run(action, path)
  }

  function run(action, path) {
    typing = ""
    if (action === "import") service.importFile(path, report)
    else if (action === "export") service.exportFile(path, report)
    else service.link(path, function(error) { root.report(error, action === "folder" ? "Linked. You can edit its events here." : "Linked. Changes to the file show up here.") })
  }

  component Note: Text {
    width: root.width
    wrapMode: Text.Wrap
    textFormat: Text.PlainText
    color: root.dim
    font.family: root.fontFamily
    font.pixelSize: Style.font.caption
  }

  component Heading: PanelSectionHeader {
    topPadding: Style.space(6)
    foreground: root.foreground
    fontFamily: root.fontFamily
  }

  component Action: Button {
    bordered: true
    focusable: true
    foreground: root.foreground
    fontFamily: root.fontFamily
    fontSize: Style.font.bodySmall
  }

  component Label: Text {
    width: Style.space(150)
    textFormat: Text.PlainText
    color: root.foreground
    font.family: root.fontFamily
    font.pixelSize: Style.font.body
    anchors.verticalCenter: parent ? parent.verticalCenter : undefined
  }

  Item {
    width: parent.width
    height: back.height

    PanelSectionHeader {
      anchors.verticalCenter: parent.verticalCenter
      text: "CALENDARS"
      foreground: root.foreground
      fontFamily: root.fontFamily
    }

    PanelActionButton {
      id: back
      anchors.right: parent.right
      anchors.rightMargin: -Style.space(8)
      iconText: "󰅖"
      tooltipText: "Back to the calendar (Esc)"
      foreground: root.foreground
      fontFamily: root.fontFamily
      onClicked: root.closed()
    }
  }

  Repeater {
    model: root.service ? root.service.sources : []

    Item {
      id: sourceRow
      required property var modelData
      readonly property bool gone: !!root.service && root.service.missing.indexOf(modelData.id) !== -1
      width: root.width
      height: Style.space(26)

      Rectangle {
        id: swatch
        anchors.verticalCenter: parent.verticalCenter
        width: Style.space(8)
        height: width
        radius: width / 2
        color: sourceRow.modelData.color || Commons.Color.accent
      }

      Text {
        anchors.left: swatch.right
        anchors.leftMargin: Style.space(10)
        anchors.right: unlinkButton.left
        anchors.verticalCenter: parent.verticalCenter
        elide: Text.ElideMiddle
        textFormat: Text.PlainText
        text: sourceRow.modelData.name + (sourceRow.modelData.own ? "" : " · " + (sourceRow.gone ? "not found" : sourceRow.modelData.editable ? "folder" : "file, read-only"))
        color: sourceRow.gone ? root.dim : root.foreground
        font.family: root.fontFamily
        font.pixelSize: Style.font.body
      }

      PanelActionButton {
        id: unlinkButton
        visible: !sourceRow.modelData.own
        anchors.right: parent.right
        anchors.rightMargin: -Style.space(8)
        anchors.verticalCenter: parent.verticalCenter
        iconText: "󰌸"
        tooltipText: "Unlink (the file stays)"
        foreground: root.foreground
        fontFamily: root.fontFamily
        onClicked: root.service.unlink(sourceRow.modelData.path)
      }
    }
  }

  Flow {
    width: parent.width
    spacing: Style.space(6)
    Action { text: "Import"; iconText: "󰋺"; onClicked: root.start("import") }
    Action { text: "Link file"; iconText: "󰌷"; onClicked: root.start("file") }
    Action { text: "Link folder"; iconText: "󰉋"; onClicked: root.start("folder") }
    Action { text: "Export"; iconText: "󰈇"; onClicked: root.start("export") }
  }

  Row {
    visible: root.typing !== ""
    spacing: Style.space(8)
    TextField {
      id: pathField
      width: root.width - pathButton.width - parent.spacing
      placeholderText: "~/Downloads/calendar.ics"
      foreground: root.foreground
      font.family: root.fontFamily
      onAccepted: if (text.trim()) root.run(root.typing, text.trim())
    }
    Action { id: pathButton; text: "OK"; onClicked: pathField.accepted() }
  }

  Note {
    visible: root.message !== ""
    text: root.message
    color: root.failed ? Commons.Color.urgent : root.foreground
  }

  Note { text: "Import copies events into Personal; importing a newer Fossify export updates them. A linked file or folder stays where it is and is read again when it changes." }

  Heading { text: "HOLIDAYS" }

  Row {
    spacing: Style.space(8)
    SearchableDropdown {
      width: Style.space(230)
      showLabel: false
      foreground: root.foreground
      fontFamily: root.fontFamily
      placeholderText: "Search countries…"
      value: root.service ? root.service.holidayCountry : ""
      options: [{ value: "", label: "No holidays" }].concat(Countries.LIST)
      onChanged: function(value) { root.changed({ holidayCountry: value }) }
    }
    Action {
      readonly property string country: root.service ? root.service.localCountry : ""
      visible: !!root.service && root.service.holidayCountry === "" && Countries.nameOf(country) !== ""
      anchors.verticalCenter: parent.verticalCenter
      text: "Use " + Countries.nameOf(country)
      onClicked: root.changed({ holidayCountry: country })
    }
  }

  Note {
    text: root.service && root.service.holidayError ? root.service.holidayError
      : "From date.nager.at, which is sent only the country and year. Nothing is sent until you choose one."
  }

  Heading { text: "NOTIFICATIONS AND AGENDA" }

  Row {
    spacing: Style.space(8)
    Label { text: "Notify before events" }
    ToggleSwitch {
      checked: !!root.service && root.service.notifications
      foreground: root.foreground
      activeFocusOnTab: true
      hasCursor: activeFocus
      Keys.onSpacePressed: toggled()
      onToggled: root.changed({ notifications: !root.service.notifications })
    }
  }

  Row {
    spacing: Style.space(8)
    Label { text: "Minutes before" }
    NumberField {
      from: 0; to: 240; stepSize: 5
      value: root.service ? root.service.leadMinutes : 10
      foreground: root.foreground
      fontFamily: root.fontFamily
      onModified: function(value) { root.changed({ leadMinutes: value }) }
    }
  }

  Row {
    spacing: Style.space(8)
    Label { text: "Days in the agenda" }
    NumberField {
      from: 1; to: 60
      value: root.service ? root.service.agendaDays : 7
      foreground: root.foreground
      fontFamily: root.fontFamily
      onModified: function(value) { root.changed({ agendaDays: value }) }
    }
  }

  Row {
    spacing: Style.space(8)
    Label { text: "Event times" }
    ButtonGroup {
      options: [{ value: "Match clock", label: "Like the clock" }, { value: "24-hour", label: "24-hour" }, { value: "12-hour", label: "12-hour" }]
      value: root.service ? root.service.timeFormat : "Match clock"
      foreground: root.foreground
      fontFamily: root.fontFamily
      fontSize: Style.font.bodySmall
      onChanged: function(value) { root.changed({ timeFormat: value }) }
    }
  }
}
