import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { UsageError } from './cli.js'
import { launch } from './browser.js'
import { compare, notJudged, screenKey, unusedAccepts } from './compare.js'
import { loadConfig, parseOptions } from './config.js'
import { play, plan } from './play.js'
import { reachable, readRecording } from './record.js'

const HELP = `Usage: one-anything check [-C <dir>] [--url <port>] [--only <route or flow>]

Plays the port the same way as the recording and lists every place it behaves differently.
Writes .one-anything/check.json. Exit 0 when nothing differs, 1 when something does.
`

const show = (v) => (v === null ? '(none)' : JSON.stringify(v))
const at = (s) => `${s.where} (${s.viewport} ${s.scheme})`

export async function run(argv, io) {
  const opts = parseOptions(argv)
  if (opts.help) { io.out(HELP); return 0 }
  const config = loadConfig(opts.dir)
  const base = opts.url ?? config.port
  if (!base) throw new UsageError('Set "port" in one-anything.json or pass --url.')
  const recording = readRecording(opts.dir, config)
  if ([recording.original, config.original].includes(base)) {
    throw new UsageError(`The port URL ${base} is the original's URL. Point "port" or --url at the port.`)
  }
  plan(config, opts.only)
  const wanted = recording.screens.filter((s) => opts.only === undefined || s.source === opts.only)
  await reachable(base)
  const browser = io.browser ?? (await launch())
  let port
  try {
    io.out(`Playing ${base}...\n`)
    port = await play(browser, config, base, { only: opts.only })
  } finally {
    if (!io.browser) await browser.close()
  }

  const accept = config.accept.filter((e) => opts.only === undefined || e.where === '*' || wanted.some((s) => s.where === e.where))
  const differences = compare(wanted, port, { accept, unstable: recording.unstable })
  const unused = unusedAccepts(differences, accept)
  const skipped = notJudged(wanted, recording.unstable)

  const out = join(opts.dir, '.one-anything')
  rmSync(join(out, 'shots'), { recursive: true, force: true })
  mkdirSync(join(out, 'shots'), { recursive: true })
  const shots = new Map()
  port.forEach((s, i) => {
    if (!s.png) return
    const shot = `.one-anything/shots/${String(i + 1).padStart(4, '0')}.png`
    writeFileSync(join(opts.dir, shot), s.png)
    shots.set(screenKey(s), shot)
  })
  const screens = wanted.map((s) => {
    const mine = (d) => screenKey(d) === screenKey(s)
    return {
      where: s.where, viewport: s.viewport, scheme: s.scheme,
      original: s.shot ? `recording/${s.shot}` : null, port: shots.get(screenKey(s)) ?? null,
      differences: differences.filter((d) => mine(d) && !d.accepted),
      accepted: differences.filter((d) => mine(d) && d.accepted),
      notJudged: skipped.filter(mine).map((u) => u.what),
    }
  })
  const different = screens.filter((s) => s.differences.length).length
  const summary = {
    same: screens.length - different, different,
    accepted: differences.filter((d) => d.accepted).length, notJudged: skipped.length, unusedAccept: unused.length,
  }
  const passed = screens.length > 0 && different === 0 && unused.length === 0
  const result = { version: 1, original: recording.original, port: base, checkedAt: new Date().toISOString(), passed, summary, screens, unused }
  writeFileSync(join(out, 'check.json'), `${JSON.stringify(result, null, 2)}\n`)

  for (const s of screens.filter((s) => s.differences.length)) {
    io.out(`\n${at(s)}\n`)
    for (const d of s.differences) io.out(`  ${d.what}: ${show(d.was)} → ${show(d.now)}\n`)
  }
  const accepted = screens.flatMap((s) => s.accepted)
  if (accepted.length) io.out(`\nAccepted:\n${accepted.map((d) => `  ${at(d)} ${d.what}: ${show(d.was)} → ${show(d.now)} (${d.accepted})\n`).join('')}`)
  if (skipped.length) io.out(`\nNot judged, unstable on the original:\n${skipped.map((u) => `  ${at(u)}: ${u.what}\n`).join('')}`)
  if (unused.length) {
    io.out(`\nThese accept entries matched nothing. Remove them from one-anything.json:\n`)
    for (const e of unused) io.out(`  ${e.where} ${e.what}: ${show(e.was)} → ${show(e.now)}\n`)
  }
  io.out(`\n${summary.same} screens the same, ${different} different, ${summary.accepted} accepted, ${summary.notJudged} not judged.\n`)
  if (!screens.length) io.out('No screens were compared, so this is not a pass. Add routes or flows and record again.\n')
  io.out(passed ? 'The port behaves like the recording.\n' : 'Next: fix the port, or accept a difference in one-anything.json. one-anything report shows it all in one page.\n')
  return passed ? 0 : 1
}
