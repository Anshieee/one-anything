import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { BASE, harness, readJson, skip } from './fixtures/web/harness.js'
import { serve } from './fixtures/web/apps.js'
import { mask } from '../src/play.js'

// Rewrite recording.json and fix its hash in the lock, as an attacker or an old version would.
function rewrite(dir, change) {
  const file = join(dir, 'recording', 'recording.json')
  const rec = readJson(file)
  change(rec)
  writeFileSync(file, JSON.stringify(rec))
  const lock = readJson(dir, 'recording', 'lock.json')
  lock.files['recording.json'] = createHash('sha256').update(readFileSync(file)).digest('hex')
  writeFileSync(join(dir, 'recording', 'lock.json'), JSON.stringify(lock))
}

// Each test records into its own folder: they run side by side.
describe('record in headless Chrome', { skip, concurrency: true }, () => {
  const h = harness()
  let original, honest, base
  const folder = (change) => h.folder({ ...base, ...change })

  before(async () => {
    ;[original, honest] = await Promise.all([serve('original'), serve('port'), h.start()])
    base = { ...BASE, original: original.url, port: honest.url, routes: [], flows: {} }
  })

  after(async () => {
    await h.stop()
    await Promise.all([original?.close(), honest?.close()])
  })

  test('text that changes between two runs of the original is unstable and not judged', async () => {
    const dir = folder({ routes: ['/live'] })
    const rec = await h.call(dir, 'record')
    assert.equal(rec.code, 0, rec.out)
    assert.match(rec.out, /Unstable[^]*\/live \(390x844 light\): text/)
    const check = await h.call(dir, 'check')
    assert.equal(check.code, 0, check.out)
    assert.match(check.out, /1 not judged/)
  })

  // Finding 1: only the lines that changed between the runs are not judged, and the screen is not "the same".
  test('one unstable line does not hide the rest of the list', async () => {
    const dir = folder({ routes: ['/live'] })
    assert.equal((await h.call(dir, 'record')).code, 0)
    // The server counts every visit, so the numbers depend on what ran before.
    const [unstable, ...more] = readJson(dir, 'recording', 'recording.json').unstable
    assert.deepEqual(more, [])
    assert.equal(unstable.what, 'text')
    assert.equal(unstable.lines.length, 2)
    assert.ok(unstable.lines.every((l) => /^Served \d+ times$/.test(l)), unstable.lines)
    const pass = await h.call(dir, 'check')
    assert.equal(pass.code, 0, pass.out)
    assert.match(pass.out, /0 screens the same, 0 different, 0 accepted, 1 not judged/)
    assert.doesNotMatch(pass.out, /^The port behaves like the recording\.$/m)
    const summary = readJson(dir, '.one-anything', 'check.json').summary
    assert.deepEqual([summary.same, summary.notJudged], [0, 1])
    const app = await serve('port', 'price changed')
    try {
      const fail = await h.call(dir, 'check', '--url', app.url)
      assert.equal(fail.code, 1, fail.out)
      assert.match(fail.out, /text: "Price: 10 USD" → "Price: 99 USD"/)
    } finally {
      await app.close()
    }
  })

  // Finding 2: what goes wrong only in the second run is not "unstable".
  test('a step that fails only in the second run stops record', async () => {
    const { code, out } = await h.call(folder({ flows: { 'go once': ['open /once', 'click Go'] } }), 'record')
    assert.equal(code, 2, out)
    assert.match(out, /go once › 2\. click Go .*run 2: No control named "Go"/)
    assert.match(out, /server state|wait/)
  })

  test('a status that changes between the runs stops record', async () => {
    const { code, out } = await h.call(folder({ routes: ['/flip'] }), 'record')
    assert.equal(code, 2, out)
    assert.match(out, /\/flip .*status/)
  })

  // Finding 9: the pointer must land on the target.
  test('a click on a covered target fails and names what covers it', async () => {
    const { code, out } = await h.call(folder({ flows: { subscribe: ['open /banner', 'click Subscribe'] } }), 'record')
    assert.equal(code, 2, out)
    assert.match(out, /"Subscribe" is covered by .*cookie-banner.*We use cookies/)
  })

  test('a flow step whose target is missing fails with the names on screen', async () => {
    const { code, out } = await h.call(folder({ flows: { f: ['open /', 'click Remove'] } }), 'record')
    assert.equal(code, 2, out)
    assert.match(out, /No control named "Remove"\. On screen: .*button "Add"/)
  })

  // Finding 15: names from the page never carry control characters to the terminal.
  test('names with control characters are cleaned before they are printed', async () => {
    const { code, out } = await h.call(folder({ flows: { f: ['open /escape', 'click Nothing'] } }), 'record')
    assert.equal(code, 2, out)
    assert.match(out, /button "Red\[31m alert"/)
    assert.doesNotMatch(out, /\u001b/)
  })

  test('a password value is never stored, only that the field is filled', async () => {
    const dir = folder({ routes: ['/login'] })
    const rec = await h.call(dir, 'record')
    assert.equal(rec.code, 0, rec.out)
    const json = readFileSync(join(dir, 'recording', 'recording.json'), 'utf8')
    assert.ok(!json.includes('hunter2'))
    assert.match(json, /textbox \\"Password\\" = \\"\(filled\)\\"/)
  })

  // Review: a field that is a password at one viewport only is masked at every viewport.
  test('typed password text is masked on every screen of the step', async () => {
    const dir = folder({ viewports: [{ width: 390, height: 844 }, { width: 1024, height: 768 }], flows: { wide: ['open /signin-wide', 'type Password = s3cret-wide'] } })
    const r = await h.call(dir, 'record')
    assert.equal(r.code, 0, r.out)
    assert.doesNotMatch(readFileSync(join(dir, 'recording', 'recording.json'), 'utf8') + r.out, /s3cret-wide/)
  })

  // Review: a secret is masked also where it is URL-encoded or its spaces are collapsed.
  test('a secret is masked in its encoded and collapsed forms', () => {
    const forms = mask(['/login?pw=p%40ss+w0rd%21', 'p@ss w0rd!', '/x?pw=p%40ss%20w0rd%21'], ['p@ss  w0rd! '])
    assert.ok(forms.every((s) => !/p%40ss|p@ss/.test(s)), forms)
  })

  // Finding 15: a screenshot name in recording.json is never followed outside the folder.
  test('record --only never reads a screenshot outside the recording', async () => {
    const dir = folder({ routes: ['/about', '/missing'] })
    assert.equal((await h.call(dir, 'record')).code, 0)
    writeFileSync(join(dir, 'secret.txt'), 'top secret')
    rewrite(dir, (rec) => { rec.screens[1].shot = '../secret.txt' })
    const r = await h.call(dir, 'record', '--only', '/about')
    const shots = join(dir, 'recording', 'shots')
    assert.ok(readdirSync(shots).every((f) => !readFileSync(join(shots, f), 'utf8').includes('top secret')), 'the file was copied into the recording')
    assert.equal(r.code, 2, r.out)
    assert.match(r.out, /changed since it was recorded/)
  })

  // Finding 11: the recording says what made it; check warns when that differs.
  test('the recording keeps the browser, platform and tool version, and check warns on a mismatch', async () => {
    const dir = folder({ routes: ['/about'] })
    assert.equal((await h.call(dir, 'record')).code, 0)
    const made = readJson(dir, 'recording', 'recording.json').madeWith
    assert.match(made.browser, /Chrome|Edge|Chromium/)
    assert.equal(made.platform, `${process.platform} ${process.arch}`)
    assert.match(made.tool, /^\d+\.\d+\.\d+$/)
    rewrite(dir, (rec) => { rec.madeWith.browser = 'HeadlessChrome/1.0.0.0'; rec.madeWith.platform = 'plan9 mips' })
    const r = await h.call(dir, 'check')
    assert.equal(r.code, 0, r.out)
    assert.match(r.out, /Warning: .*HeadlessChrome\/1\.0\.0\.0.*plan9 mips/)
  })
})
