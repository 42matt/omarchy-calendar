import { createStore, StoreError } from "./Store.mjs"

// The calendar store in its own thread. Service.qml sends { id, op, ... } and
// gets { id, ok, ... } back.

const store = createStore()
let signature = ""

// calendar-io.py's reply is parsed here, to keep big files off the shell.
function fileReply(text) {
  const reply = JSON.parse(text)
  if (!reply.ok) throw new StoreError(reply.error)
  return reply
}

function handle(m) {
  switch (m.op) {
  case "zones":
    store.setZones(m.zones)
    return {}
  case "load": {
    const scan = fileReply(m.scan)
    if (scan.same) return { same: true, signature }
    const loaded = store.load(m.sources, scan.files)
    signature = scan.signature
    return { same: false, signature, damaged: loaded.damaged, missing: scan.missing, skipped: scan.skipped }
  }
  case "query": return { events: store.query(m.from, m.to) }
  case "read": return { form: store.read(m.ref, m.one) }
  case "create": return { writes: store.create(m.form, m.source, m.newId, m.now) }
  case "update": return { writes: store.update(m.ref, m.form, m.one, m.now) }
  case "remove": return { writes: store.remove(m.ref, m.one, m.now) }
  case "import": return store.importText(fileReply(m.file).text, m.source)
  case "export": return store.exportText(m.source)
  }
  throw new Error("unknown request " + m.op)
}

WorkerScript.onMessage = function(message) {
  let reply
  try {
    reply = handle(message)
    reply.ok = true
  } catch (e) {
    reply = { ok: false, error: e instanceof StoreError ? e.message : "Calendar error: " + (e && e.message || e) }
  }
  reply.id = message.id
  WorkerScript.sendMessage(reply)
}
