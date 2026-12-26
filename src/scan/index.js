import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { UsageError } from '../cli.js'
import { aliasMatcher, listSources, readJsonc, readText } from './files.js'
import { findImports } from './imports.js'
import { classifyPackages, envVars, primitives } from './packages.js'
import { mapRoutes } from './routes.js'
import { detectSource, workspaces } from './source.js'

const MAP = JSON.parse(readFileSync(new URL('../one-map.json', import.meta.url), 'utf8'))

const HELP = `Usage: one-anything scan [dir] [--json]

Reads a React app without running it and lists what moving it to One ${MAP.one.version} involves:
its routes, packages, React Native primitives and client env variables.

  --json   Print the full result as JSON
`

/** Read the app at dir and return a plain object. Never runs the app's code. */
export function scan(dir) {
  const root = resolve(dir)
  let st
  try { st = statSync(root) } catch { throw new UsageError(`No folder at ${root}. Pass the app folder: one-anything scan <dir>`) }
  if (!st.isDirectory()) throw new UsageError(`${root} is not a folder. Pass the app folder: one-anything scan <dir>`)
  const pkg = readJsonc(join(root, 'package.json'))
  if (!pkg) throw new UsageError(`No readable package.json in ${root}. Point scan at the app folder that has one.`)

  const result = { one: MAP.one, dir: root, name: pkg.name ?? null }
  const ws = workspaces(root, pkg)
  if (ws) {
    result.monorepo = {
      workspaces: ws.map((w) => {
        const wroot = join(root, w.path)
        const wpkg = readJsonc(join(wroot, 'package.json'))
        return { ...w, source: detectSource(wroot, wpkg, listSources(wroot)).label }
      }),
    }
    return result
  }

  const files = listSources(root)
  const isLocal = aliasMatcher(root)
  const perFile = new Map()
  for (const file of files) {
    const text = readText(join(root, file))
    if (text !== null) perFile.set(file, findImports(text))
  }
  result.files = perFile.size
  result.source = detectSource(root, pkg, files)
  const routes = mapRoutes(result.source.kind, files, perFile)
  result.routes = { dirs: routes.dirs, note: routes.note, list: routes.routes, conflicts: routes.conflicts }
  result.packages = classifyPackages(root, pkg, perFile, isLocal, MAP)
  result.primitives = primitives(perFile, MAP)
  result.env = envVars(perFile, MAP)

  result.needsPerson = routes.routes.filter((r) => r.needsPerson).map((r) => ({ file: r.source, reason: r.needsPerson }))
  for (const [file, { strings }] of perFile) {
    if (strings.has('use server')) result.needsPerson.push({ file, reason: "'use server' (server actions) is not covered in One's docs" })
  }
  return result
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function nextStep(r) {
  if (r.monorepo) return r.monorepo.workspaces.length ? `Next: run one-anything scan ${r.monorepo.workspaces[0].path} (and each app above).` : 'Next: no workspace folders found; point scan at an app folder.'
  if (r.source.kind === 'unknown') return 'Next: point scan at the app folder; no known React source was found here.'
  if (r.needsPerson.length) return `Next: settle the ${count(r.needsPerson.length, 'item')} that need a person, then follow upgrade.md in One's docs.`
  if (r.source.kind === 'one-v3') return 'Next: this is already One v3; run one check.'
  return "Next: create one.config.ts and move each route to the One file shown (upgrade.md in One's docs)."
}

export function formatHuman(r) {
  const lines = [`Scanned ${r.dir} against One ${r.one.version} docs`]
  if (r.monorepo) {
    lines.push(`This is a monorepo root with ${count(r.monorepo.workspaces.length, 'workspace')}. Scan an app instead:`)
    for (const w of r.monorepo.workspaces) lines.push(`  ${w.path.padEnd(24)} ${w.source}`)
    lines.push(nextStep(r))
    return `${lines.join('\n')}\n`
  }
  lines.push(`Source: ${r.source.label} (${r.source.evidence.join('; ')}). ${count(r.files, 'source file')} read.`)

  const routes = r.routes.list
  lines.push('', `Routes: ${routes.length}${r.routes.dirs.length ? ` from ${r.routes.dirs.join(', ')}/` : ''}`)
  if (r.routes.note) lines.push(`  ${r.routes.note}`)
  for (const x of routes) {
    const where = x.url ?? x.role
    lines.push(`  ${where.padEnd(22)} ${x.source} -> ${x.one ?? '?'}${x.needsPerson ? '  [needs a person]' : ''}`)
    if (x.note) lines.push(`  ${''.padEnd(22)} ${x.note}`)
  }

  const p = r.packages
  const list = (rows, fmt) => rows.map(fmt).join(', ') || 'none'
  lines.push('', 'Packages imported:')
  lines.push(`  Built in to One (${p.builtIn.length}): ${list(p.builtIn, (x) => `${x.name} -> ${x.one}`)}`)
  lines.push(`  Works with native.reactNative (${p.reactNativeMode.length}): ${list(p.reactNativeMode, (x) => x.name)}`)
  lines.push(`  Needs a replacement (${p.replace.length}): ${list(p.replace, (x) => x.name)}`)
  lines.push(`  Not covered in One's docs (${p.notCovered.length}): ${list(p.notCovered, (x) => x.name)}`)
  if (p.typesOnly.length) lines.push(`  Types only (${p.typesOnly.length}): ${list(p.typesOnly, (x) => x.name)}`)
  if (p.unused.length) lines.push(`  Declared, never imported (${p.unused.length}): ${p.unused.join(', ')}`)

  if (r.primitives.length) {
    lines.push('', `React Native primitives: ${list(r.primitives, (x) => `${x.name} (${count(x.files, 'file')})`)}`)
    const unmapped = r.primitives.filter((x) => !x.one).length
    if (unmapped) lines.push(`  ${unmapped} of them not covered in One's docs; run with --json for the mapping.`)
  }
  if (r.env.length) lines.push('', `Client env: ${list(r.env, (x) => `${x.name} -> ${x.one}`)}`)
  if (r.needsPerson.length) {
    lines.push('', `Needs a person (${r.needsPerson.length}):`)
    for (const x of r.needsPerson) lines.push(`  ${x.file}: ${x.reason}`)
  }
  lines.push('', nextStep(r))
  return `${lines.join('\n')}\n`
}

export async function run(argv, io) {
  const { values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } })
  if (values.help) { io.out(HELP); return 0 }
  if (positionals.length > 1) throw new UsageError(`scan takes one folder, got ${positionals.length}.\n\n${HELP}`)
  const result = scan(positionals[0] ?? '.')
  io.out(values.json ? `${JSON.stringify(result, null, 2)}\n` : formatHuman(result))
  return 0
}
