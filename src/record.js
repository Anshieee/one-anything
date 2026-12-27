import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError } from './cli.js'
import { launch } from './browser.js'
import { compare, screenKey } from './compare.js'
import { loadConfig, parseOptions } from './config.js'
import { play, plan } from './play.js'

const LOCKED = ['routes', 'viewports', 'schemes', 'clock', 'flows']
const SHOT = /^shots\/\d{4}\.png$/
const AGAIN = 'Record again: one-anything record'
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const locked = (config) => Object.fromEntries(LOCKED.map((k) => [k, config[k]]))

export const HELP = `Usage: one-anything record [-C <dir>] [--url <original>] [--only <route or flow>]

Plays every route and flow in one-anything.json on the original app twice in headless Chrome
and keeps what it shows in recording/. Whatever differs between the two runs is unstable and
not judged by check.
`

/** Fail early, with a plain message, when nothing answers at the URL. */
export async function reachable(url) {
  try {
    await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5000) })
  } catch {
    throw new UsageError(`Nothing answers at ${url}. Start the app there, then run this again.`)
  }
}

/** Read the recording after checking its lock against the files and the config. */
export function readRecording(dir, config) {
  const root = join(dir, 'recording')
  let lock
  try { lock = JSON.parse(readFileSync(join(root, 'lock.json'), 'utf8')) } catch {
    throw new UsageError(`No recording in ${dir}. Run one-anything record first.`)
  }
  const files = lock.files ?? {}
  const shots = existsSync(join(root, 'shots')) ? readdirSync(join(root, 'shots')).map((f) => `shots/${f}`) : []
  for (const name of new Set([...Object.keys(files), ...shots, 'recording.json'])) {
    const path = join(root, name)
    const safe = name === 'recording.json' || SHOT.test(name)
    if (!safe || !files[name] || !existsSync(path) || sha(readFileSync(path)) !== files[name]) {
      throw new UsageError(`recording/${name} changed since it was recorded. ${AGAIN}`)
    }
  }
  for (const key of LOCKED) {
    if (JSON.stringify(lock.config?.[key]) !== JSON.stringify(config[key])) {
      throw new UsageError(`"${key}" in one-anything.json changed since the recording. ${AGAIN}`)
    }
  }
  return JSON.parse(readFileSync(join(root, 'recording.json'), 'utf8'))
}

function writeRecording(dir, recording, config) {
  const root = join(dir, 'recording')
  rmSync(join(root, 'shots'), { recursive: true, force: true })
  for (const f of ['recording.json', 'lock.json']) rmSync(join(root, f), { force: true })
  mkdirSync(join(root, 'shots'), { recursive: true })
  const files = {}
  const screens = recording.screens.map(({ png, ...screen }, i) => {
    if (!png) return { ...screen, shot: null }
    const shot = `shots/${String(i + 1).padStart(4, '0')}.png`
    writeFileSync(join(root, shot), png)
    files[shot] = sha(png)
    return { ...screen, shot }
  })
  const json = `${JSON.stringify({ ...recording, screens }, null, 2)}\n`
  writeFileSync(join(root, 'recording.json'), json)
  files['recording.json'] = sha(json)
  const note = 'Written by one-anything record. Do not edit this folder by hand: record again instead.'
  writeFileSync(join(root, 'lock.json'), `${JSON.stringify({ note, config: locked(config), files }, null, 2)}\n`)
}

export async function run(argv, io) {
  const opts = parseOptions(argv)
  if (opts.help) { io.out(HELP); return 0 }
  const config = loadConfig(opts.dir)
  const base = opts.url ?? config.original
  if (!base) throw new UsageError('Set "original" in one-anything.json or pass --url.')
  if (!plan(config, opts.only).length) throw new UsageError('one-anything.json lists no routes or flows, so there is nothing to record.')
  let previous = null
  if (opts.only !== undefined) {
    try { previous = readRecording(opts.dir, config) } catch (e) {
      throw new UsageError(`--only adds to a full recording, and there is none that fits: ${e.message}`)
    }
    // Keep the old screens' PNGs in memory: the folder is rewritten.
    for (const s of previous.screens) s.png = s.shot ? readFileSync(join(opts.dir, 'recording', s.shot)) : null
  }
  await reachable(base)
  const browser = io.browser ?? (await launch())
  let first
  let second
  try {
    io.out(`Playing ${base} twice...\n`)
    first = await play(browser, config, base, { only: opts.only })
    second = await play(browser, config, base, { only: opts.only })
  } finally {
    if (!io.browser) await browser.close()
  }
  const broken = first.filter((s) => s.capture.step)
  if (broken.length) {
    const lines = broken.map((s) => `  ${s.where} (${s.viewport} ${s.scheme}): ${s.capture.step}`)
    throw new UsageError(`These steps failed on the original, so nothing was recorded:\n${lines.join('\n')}\nFix the flows in one-anything.json, then record again.`)
  }
  const seen = new Set()
  let unstable = compare(first, second).map(({ where, viewport, scheme, what }) => ({ where, viewport, scheme, what }))
    .filter((u) => !seen.has(`${screenKey(u)}\n${u.what}`) && seen.add(`${screenKey(u)}\n${u.what}`))
  let screens = first
  if (previous) {
    const keep = (s) => s.source !== opts.only
    screens = [...previous.screens.filter(keep), ...first].sort((a, b) => order(config, a) - order(config, b))
    unstable = [...previous.unstable.filter((u) => previous.screens.some((s) => keep(s) && screenKey(s) === screenKey(u))), ...unstable]
  }
  writeRecording(opts.dir, { version: 1, original: base, clock: config.clock, screens, unstable }, config)
  io.out(`Recorded ${first.length} screens of ${base} in ${join(opts.dir, 'recording')}.\n`)
  for (const s of first) if (s.capture.settled === 'no') io.out(`  Never settled: ${s.where} (${s.viewport} ${s.scheme}). It kept changing for 10 s; captured as it was.\n`)
  if (unstable.length) {
    io.out('Unstable on the original, so check will not judge these:\n')
    for (const u of unstable) io.out(`  ${u.where} (${u.viewport} ${u.scheme}): ${u.what}\n`)
  }
  io.out('Next: one-anything check plays the port and compares it with this recording.\n')
  return 0
}

// Keep screens in plan order when --only merges new ones into an old recording.
function order(config, screen) {
  const sources = [...config.routes, ...Object.keys(config.flows)]
  const step = Number(screen.where.match(/ › (\d+)\. /)?.[1] ?? 0)
  return sources.indexOf(screen.source) * 1000 + step
}
