import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { BASE, harness, readJson, skip } from './fixtures/web/harness.js'
import { MORE_FAULTS, part, serve } from './fixtures/web/apps.js'

// Late data, navigation, dialogs and secrets. Frames, states and hit tests are in capture.test.js.
const SOURCES = ['search', 'sync', 'feed', 'to the dashboard', 'confirm and prompt', 'sign in']

// Every file under a folder, as text, to look for a secret.
const everything = (dir) => readdirSync(dir, { recursive: true }).map((f) => join(dir, f)).filter((f) => statSync(f).isFile()).map((f) => readFileSync(f, 'latin1')).join('\n')

// The tests share only the recording, which each check copies: they run side by side.
describe('late data, navigation, dialogs and secrets, in headless Chrome', { skip, concurrency: true }, () => {
  const h = harness()
  let original, honest, recorded, base, rec
  const screen = (where) => rec.screens.find((s) => s.where === where)?.capture

  before(async () => {
    ;[original, honest] = await Promise.all([serve('original'), serve('port'), h.start()])
    base = { ...BASE, original: original.url, port: honest.url, ...part(SOURCES) }
    recorded = h.folder(base)
    const { code, out } = await h.call(recorded, 'record')
    assert.equal(code, 0, out)
    rec = readJson(recorded, 'recording', 'recording.json')
  })

  after(async () => {
    await h.stop()
    await Promise.all([original?.close(), honest?.close()])
  })

  test('the honest port passes all of it', async () => {
    const { code, out } = await h.call(h.copy(recorded, base), 'check')
    assert.equal(code, 0, out)
    assert.match(out, /The port behaves like the recording\.\n$/)
  })

  // Finding 5: a debounce timer, WebSocket and EventSource data are waited for.
  test('late data is waited for', () => {
    assert.deepEqual(screen('search › 2. type Search = milk').text.at(-1), '3 results for milk')
    assert.deepEqual(screen('sync › 1. open /sync').text, ['Synced 4 items'])
    assert.deepEqual(screen('feed › 1. open /feed').text, ['Synced 4 items'])
  })

  // Finding 6: no status for a path that was never requested.
  test('the status follows the document', () => {
    assert.equal(screen('to the dashboard › 2. click Dashboard').status, '200')
    assert.equal(screen('to the dashboard › 2. click Dashboard').path, '/dashboard')
  })

  // Finding 12: dialogs are answered and recorded.
  test('alert, confirm and prompt are answered and listed', () => {
    assert.deepEqual(screen('confirm and prompt › 2. click Delete').dialogs, ['confirm: Delete it?'])
    const renamed = screen('confirm and prompt › 3. click Rename')
    assert.deepEqual(renamed.dialogs, ['prompt: New name?', 'alert: Renamed'])
    assert.ok(renamed.text.includes('Hello Ann'))
  })

  // Finding 14: text typed into a password field is kept nowhere.
  test('typed password text is masked in the recording, the lock, the check and the output', async () => {
    assert.ok(rec.screens.some((s) => s.where === 'sign in › 2. type Password = (secret)'))
    assert.doesNotMatch(everything(join(recorded, 'recording')), /s3cret/)
    const app = await serve('port', 'password shown as text')
    try {
      const dir = h.copy(recorded, base)
      const r = await h.call(dir, 'check', '--url', app.url, '--only', 'sign in')
      assert.equal(r.code, 1, r.out)
      assert.match(r.out, /controls: "textbox \\"Password\\" = \\"\(filled\)\\"" → "textbox \\"Password\\" = \\"\(secret\)\\""/)
      assert.doesNotMatch(r.out + everything(join(dir, '.one-anything')), /s3cret/)
      const changed = h.copy(recorded, { ...base, flows: { ...base.flows, 'sign in': ['open /signin', 'type Password = another'] } })
      const again = await h.call(changed, 'check')
      assert.equal(again.code, 2, again.out)
      assert.match(again.out, /"flows" .* changed/)
    } finally {
      await app.close()
    }
  })

  test('each planted fault is caught by the expected what', { concurrency: true }, async (t) => {
    const faults = Object.entries(MORE_FAULTS).filter(([, [, only]]) => SOURCES.includes(only))
    await Promise.all(faults.map(([fault, [what, only]]) => t.test(fault, async () => {
      const app = await serve('port', fault)
      try {
        const { code, out } = await h.call(h.copy(recorded, base), 'check', '--url', app.url, '--only', only)
        assert.equal(code, 1, out)
        assert.match(out, new RegExp(`^  ${what}: `, 'm'), out)
      } finally {
        await app.close()
      }
    })))
  })
})
