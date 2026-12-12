import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"

const SCRIPT = path.join(import.meta.dirname, "../src/calendar-io.py")
const run = (command, request) => {
  const r = spawnSync("python3", ["-I", SCRIPT, command], { input: JSON.stringify(request), encoding: "utf8", maxBuffer: 1 << 28 })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}
const temp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "calendar-test-")))

test("scans only when something changed", () => {
  const dir = temp(), own = path.join(dir, "events")
  const sources = [{ id: "own", path: own, folder: true, own: true }, { id: "x", path: path.join(dir, "gone.ics"), folder: false }]
  const empty = run("scan", { sources })
  assert.deepEqual([empty.files, empty.missing], [[], ["x"]])
  assert.equal(run("scan", { sources, signature: empty.signature }).same, true)
  const file = path.join(own, "a.ics")
  assert.equal(run("write", { roots: [own], own, writes: [{ path: file, old: null, text: "ż\r\n" }] }).ok, true)
  const next = run("scan", { sources, signature: empty.signature })
  assert.deepEqual(next.files, [{ source: "own", path: file, text: "ż\r\n" }])
  assert.equal(fs.statSync(file).mode & 0o777, 0o600)
  fs.rmSync(dir, { recursive: true })
})

test("writes nothing when any file is not what it was", () => {
  const dir = temp(), a = path.join(dir, "a.ics"), b = path.join(dir, "b.ics")
  fs.writeFileSync(a, "1"); fs.writeFileSync(b, "changed")
  const r = run("write", { roots: [dir], own: dir, writes: [{ path: a, old: "1", text: "2" }, { path: b, old: "2", text: null }] })
  assert.match(r.error, /changed on disk/)
  assert.equal(fs.readFileSync(a, "utf8"), "1")
  assert.match(run("write", { roots: [dir], own: dir, writes: [{ path: a, old: null, text: "2" }] }).error, /changed on disk/)
  assert.equal(run("write", { roots: [dir], own: dir, writes: [{ path: a, old: "1", text: null }] }).ok, true)
  assert.deepEqual(fs.readdirSync(dir), ["b.ics"])
  fs.rmSync(dir, { recursive: true })
})

test("never writes outside the calendars", () => {
  const dir = temp(), other = temp()
  fs.symlinkSync(path.join(other, "t.ics"), path.join(dir, "link.ics"))
  for (const file of [path.join(other, "x.ics"), path.join(dir, "../x.ics"), path.join(dir, "x.txt"), path.join(dir, "link.ics")])
    assert.match(run("write", { roots: [dir], own: dir, writes: [{ path: file, old: null, text: "x" }] }).error, /not in one of/)
  fs.rmSync(dir, { recursive: true }); fs.rmSync(other, { recursive: true })
})

test("knows the system's time zones", () => {
  const { zones } = run("info", {})
  assert.equal(zones["Europe/Warsaw"], "CET-1CEST,M3.5.0,M10.5.0/3")
})

test("reads and saves files, and refuses what is not there", () => {
  const dir = temp()
  assert.equal(run("save", { path: path.join(dir, "out"), text: "x" }).path, path.join(dir, "out.ics"))
  assert.match(run("save", { path: path.join(dir, "out"), text: "y" }).error, /already exists/)
  assert.equal(run("read", { path: path.join(dir, "out.ics") }).text, "x")
  assert.match(run("read", { path: dir }).error, /no such file/)
  assert.equal(run("kind", { path: dir }).folder, true)
  fs.rmSync(dir, { recursive: true })
})
