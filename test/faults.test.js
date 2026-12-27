import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { BASE, harness, skip } from './fixtures/web/harness.js'
import { FAULTS, serve } from './fixtures/web/apps.js'

// The first twelve planted faults, each against a check of the whole config.
// Its own file and Chrome, so it runs beside play.test.js.
describe('planted faults in headless Chrome', { skip, concurrency: true }, () => {
  const h = harness()
  let original, honest, recorded, base

  before(async () => {
    ;[original, honest] = await Promise.all([serve('original'), serve('port'), h.start(2)])
    base = {
      ...BASE, original: original.url, port: honest.url, routes: ['/', '/about', '/missing', '/old'],
      flows: { 'add a todo': ['open /', 'type New todo = Buy milk', 'click Add'] },
    }
    recorded = h.folder(base)
    const { code, out } = await h.call(recorded, 'record')
    assert.equal(code, 0, out)
  })

  after(async () => {
    await h.stop()
    await Promise.all([original?.close(), honest?.close()])
  })

  test('each planted fault is caught by the expected what', { concurrency: true }, async (t) => {
    await Promise.all(Object.entries(FAULTS).map(([fault, what]) => t.test(fault, async () => {
      const app = await serve('port', fault)
      try {
        const { code, out } = await h.call(h.copy(recorded, base), 'check', '--url', app.url)
        assert.equal(code, 1, out)
        assert.match(out, new RegExp(`^  ${what}: `, 'm'), out)
      } finally {
        await app.close()
      }
    })))
  })
})
