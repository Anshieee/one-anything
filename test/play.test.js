import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { findChrome, launch } from '../src/browser.js'
import { main } from '../src/cli.js'
import { FAULTS, serve } from './fixtures/web/apps.js'

const skip = !findChrome() && !process.env.CI ? 'No Chrome found. Install Chrome or set CHROME_PATH to run the browser tests.' : false
const FLOW = 'add a todo'
const dirs = []
const tempDir = () => { const d = mkdtempSync(join(tmpdir(), 'one-anything-test-')); dirs.push(d); return d }
const readJson = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'))

describe('record and check in headless Chrome', { skip }, () => {
  let browser, original, honest, recorded, base
  const call = async (dir, ...argv) => {
    let out = ''
    const code = await main([...argv, '-C', dir], { out: (s) => (out += s), err: (s) => (out += s), browser })
    return { code, out }
  }
  // A copy of the main recording with its own config, so checks can run side by side.
  const copy = (change = {}) => {
    const dir = tempDir()
    cpSync(join(recorded, 'recording'), join(dir, 'recording'), { recursive: true })
    writeFileSync(join(dir, 'one-anything.json'), JSON.stringify({ ...base, ...change }))
    return dir
  }

  before(async () => {
    ;[browser, original, honest] = await Promise.all([launch(), serve('original'), serve('port')])
    base = {
      original: original.url, port: honest.url, routes: ['/', '/about', '/missing', '/old'],
      viewports: [{ width: 390, height: 844 }], schemes: ['light'], clock: '2026-01-15T09:00:00Z',
      flows: { [FLOW]: ['open /', 'type New todo = Buy milk', 'click Add'] },
    }
    recorded = tempDir()
    writeFileSync(join(recorded, 'one-anything.json'), JSON.stringify(base))
    const { code, out } = await call(recorded, 'record')
    assert.equal(code, 0, out)
  })

  after(async () => {
    await browser?.close()
    await Promise.all([original?.close(), honest?.close()])
    for (const d of dirs) rmSync(d, { recursive: true, force: true })
  })

  test('record keeps every screen, a lock and no unstable fields', () => {
    const rec = readJson(recorded, 'recording', 'recording.json')
    assert.equal(rec.screens.length, 7)
    assert.deepEqual(rec.unstable, [])
    const lock = readJson(recorded, 'recording', 'lock.json')
    assert.equal(Object.keys(lock.files).length, 8)
    const home = rec.screens.find((s) => s.where === '/')
    assert.ok(home.capture.text.includes('No todos yet'), 'waits for the fetch before capturing')
    assert.equal(rec.screens.find((s) => s.where === '/old').capture.path, '/about')
    assert.equal(rec.screens.find((s) => s.where === '/missing').capture.status, '404')
  })

  test('the honest port passes', async () => {
    const dir = copy()
    const { code, out } = await call(dir, 'check')
    assert.equal(code, 0, out)
    const result = readJson(dir, '.one-anything', 'check.json')
    assert.equal(result.summary.same, 7)
    assert.ok(existsSync(join(dir, result.screens[0].port)))
  })

  test('each planted fault is caught by the expected what', { concurrency: 4 }, async (t) => {
    await Promise.all(Object.entries(FAULTS).map(([fault, what]) => t.test(fault, async () => {
      const app = await serve('port', fault)
      try {
        const { code, out } = await call(copy(), 'check', '--url', app.url)
        assert.equal(code, 1, out)
        assert.match(out, new RegExp(`^  ${what}: `, 'm'), out)
      } finally {
        await app.close()
      }
    })))
  })

  test('an exact accept entry lets a difference pass; an unused one fails', async () => {
    const app = await serve('port', 'wrong title')
    try {
      const accept = ['/about', '/old'].map((where) => ({ where, what: 'title', was: 'About us', now: 'About', why: 'Shorter title' }))
      const accepted = await call(copy({ accept }), 'check', '--url', app.url)
      assert.equal(accepted.code, 0, accepted.out)
      assert.match(accepted.out, /2 accepted/)
    } finally {
      await app.close()
    }
    const unused = await call(copy({ accept: [{ where: '/', what: 'title', was: 'Todos', now: 'Todo', why: 'old' }] }), 'check')
    assert.equal(unused.code, 1, unused.out)
    assert.match(unused.out, /matched nothing/)
  })

  test('a tampered recording or changed config means record again', async () => {
    const dir = copy()
    const png = join(dir, 'recording', 'shots', '0001.png')
    writeFileSync(png, Buffer.concat([readFileSync(png), Buffer.from([0])]))
    let r = await call(dir, 'check')
    assert.equal(r.code, 2)
    assert.match(r.out, /shots\/0001\.png changed.*record again/i)
    r = await call(copy({ routes: ['/'] }), 'check')
    assert.equal(r.code, 2)
    assert.match(r.out, /"routes" .* changed/)
    r = await call(copy(), 'check', '--url', original.url)
    assert.equal(r.code, 2)
    assert.match(r.out, /is the original's URL/)
  })

  test('text that changes between two runs of the original is unstable and not judged', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'one-anything.json'), JSON.stringify({ ...base, routes: ['/live'], flows: {} }))
    const rec = await call(dir, 'record')
    assert.equal(rec.code, 0, rec.out)
    assert.match(rec.out, /Unstable[^]*\/live \(390x844 light\): text/)
    const check = await call(dir, 'check')
    assert.equal(check.code, 0, check.out)
    assert.match(check.out, /1 not judged/)
  })

  test('a password value is never stored, only that the field is filled', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'one-anything.json'), JSON.stringify({ ...base, routes: ['/login'], flows: {} }))
    const rec = await call(dir, 'record')
    assert.equal(rec.code, 0, rec.out)
    const json = readFileSync(join(dir, 'recording', 'recording.json'), 'utf8')
    assert.ok(!json.includes('hunter2'))
    assert.match(json, /textbox \\"Password\\" = \\"\(filled\)\\"/)
  })

  test('a flow step whose target is missing fails with the names on screen', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'one-anything.json'), JSON.stringify({ ...base, routes: [], flows: { f: ['open /', 'click Remove'] } }))
    const { code, out } = await call(dir, 'record')
    assert.equal(code, 2, out)
    assert.match(out, /No control named "Remove"\. On screen: .*button "Add"/)
  })

  test('closing leaves no Chrome process and no profile behind', async () => {
    const own = await launch()
    const page = await own.newPage()
    await page.close()
    await own.close()
    assert.equal(existsSync(own.profile), false)
    assert.throws(() => process.kill(own.pid, 0), { code: 'ESRCH' })
    if (process.platform !== 'win32') {
      // Helper processes carry the profile path in their arguments too; pgrep exits 1 when none is left.
      await new Promise((r) => setTimeout(r, 200))
      assert.throws(() => execFileSync('pgrep', ['-f', own.profile]), { status: 1 })
    }
  })
})
