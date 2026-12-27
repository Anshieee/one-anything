import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../src/cli.js'

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
const EVIL = '<script>alert(1)</script><img src="https://evil.example/x.png">'

async function report(dir) {
  let out = ''
  const code = await main(['report', '-C', dir], { out: (s) => (out += s), err: (s) => (out += s) })
  return { code, out }
}

test('report needs a check first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-anything-report-'))
  try {
    const { code, out } = await report(dir)
    assert.equal(code, 2)
    assert.match(out, /Run one-anything check first/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('report is one self-contained file with everything from the app escaped', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'one-anything-report-'))
  try {
    for (const folder of ['recording', '.one-anything']) {
      mkdirSync(join(dir, folder, 'shots'), { recursive: true })
      writeFileSync(join(dir, folder, 'shots', '0001.png'), PNG)
    }
    const at = { where: EVIL, viewport: '390x844', scheme: 'light' }
    const check = {
      original: 'http://localhost:3000', port: 'http://localhost:3001', checkedAt: '2026-01-15T09:00:00Z', passed: false,
      summary: { same: 1, different: 1, accepted: 1, notJudged: 1, unusedAccept: 1 },
      screens: [
        { ...at, original: 'recording/shots/0001.png', port: '.one-anything/shots/0001.png', differences: [{ ...at, what: 'text', was: EVIL, now: null }], accepted: [{ ...at, what: 'title', was: 'A', now: 'B', accepted: `Renamed ${EVIL}` }], notJudged: ['text'] },
        { ...at, where: '/', original: '../../../etc/passwd', port: null, differences: [], accepted: [], notJudged: [] },
      ],
      unused: [{ where: '/x', what: 'title', was: 'a', now: 'b', why: 'stale' }],
    }
    writeFileSync(join(dir, '.one-anything', 'check.json'), JSON.stringify(check))
    const { code } = await report(dir)
    assert.equal(code, 0)
    const html = readFileSync(join(dir, '.one-anything', 'report.html'), 'utf8')
    assert.ok(!html.includes('<script'), 'no script from the app')
    assert.ok(!/(src|href)="https?:/.test(html) && !/url\(\s*['"]?https?:/.test(html), 'no external requests')
    assert.ok(html.includes('&#60;script&#62;alert(1)'))
    assert.equal(html.match(/src="data:image\/png;base64,/g).length, 2, 'both screenshots inline')
    assert.match(html, /No screenshot/, 'a path outside the shot folders is not read')
    assert.match(html, /prefers-color-scheme:dark/)
    assert.ok(html.indexOf('1 different') < html.indexOf('1 the same'), 'differences come first')
    assert.match(html, /Unused accept entries/)
    assert.match(html, /Not judged/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

// A passing check of two screens: one the same, one partly not judged; with or without --only.
function passing(dir, extra = {}) {
  mkdirSync(join(dir, '.one-anything', 'shots'), { recursive: true })
  const at = (where) => ({ where, viewport: '390x844', scheme: 'light', original: null, port: null, differences: [], accepted: [] })
  const check = {
    original: 'http://localhost:3000', port: 'http://localhost:3001', checkedAt: '2026-01-15T09:00:00Z', passed: true,
    summary: { same: 1, different: 0, accepted: 0, notJudged: 1, unusedAccept: 0 },
    screens: [{ ...at('/'), notJudged: [] }, { ...at('/live'), notJudged: [{ what: 'text', lines: ['Served 1 times', 'Served 2 times'] }] }],
    unused: [],
    ...extra,
  }
  writeFileSync(join(dir, '.one-anything', 'check.json'), JSON.stringify(check))
}

async function inTemp(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'one-anything-report-'))
  try { await fn(dir) } finally { rmSync(dir, { recursive: true, force: true }) }
}

// Finding 1: a pass with something not judged never reads as a plain pass.
test('report keeps screens that were not fully judged apart and says so at the top', () => inTemp(async (dir) => {
  passing(dir)
  assert.equal((await report(dir)).code, 0)
  const html = readFileSync(join(dir, '.one-anything', 'report.html'), 'utf8')
  assert.doesNotMatch(html, /<h1>The port behaves like the recording<\/h1>/)
  assert.match(html, /1 not fully judged/)
  assert.match(html, /Served 1 times/)
  assert.ok(html.indexOf('1 not fully judged') < html.indexOf('1 the same'))
}))

// Finding 8: a check of one route says so.
test('report says when only one route or flow was checked', () => inTemp(async (dir) => {
  passing(dir, { only: '/about' })
  assert.equal((await report(dir)).code, 0)
  assert.match(readFileSync(join(dir, '.one-anything', 'report.html'), 'utf8'), /Only \/about was checked/)
}))

// Finding 15: a screenshot that is a link to another file is not embedded.
test('report does not follow a symlinked screenshot', { skip: process.platform === 'win32' }, () => inTemp(async (dir) => {
  passing(dir)
  writeFileSync(join(dir, 'secret.png'), 'top secret')
  symlinkSync(join(dir, 'secret.png'), join(dir, '.one-anything', 'shots', '0001.png'))
  const check = JSON.parse(readFileSync(join(dir, '.one-anything', 'check.json'), 'utf8'))
  check.screens[0].port = '.one-anything/shots/0001.png'
  writeFileSync(join(dir, '.one-anything', 'check.json'), JSON.stringify(check))
  assert.equal((await report(dir)).code, 0)
  const html = readFileSync(join(dir, '.one-anything', 'report.html'), 'utf8')
  assert.ok(!html.includes(Buffer.from('top secret').toString('base64')), 'the linked file was embedded')
}))
