import { readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { UsageError } from '../cli.js'
import { aliasMatcher, isTooling, listSources, readJsonc, readText } from './files.js'
import { findImports } from './imports.js'
import { classifyPackages, envVars, primitives } from './packages.js'
import { mapRoutes } from './routes.js'
import { detectSource, oneEvidence, workspaces } from './source.js'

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
  const files = listSources(root)
  // A One v3 project needs no package.json (the One CLI carries the framework).
  if (!pkg && !oneEvidence(root, files)) {
    throw new UsageError(`No readable package.json, one.config file or One routes in ${root}. Point scan at the app folder.`)
  }

  const result = { one: MAP.one, dir: root, name: pkg?.name ?? null }
  const ws = pkg && workspaces(root, pkg)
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

  const isLocal = aliasMatcher(root)
  const perFile = new Map()
  for (const file of files) {
    const text = readText(join(root, file))
    if (text !== null) perFile.set(file, findImports(text, { jsx: !/\.[cm]?ts$/.test(file) }))
  }
  // Config, tooling and test files count for packages (their own list), not for the rest.
  const appFiles = new Map([...perFile].filter(([file]) => !isTooling(file)))
  result.files = perFile.size
  result.source = detectSource(root, pkg, files)
  const routes = mapRoutes(result.source.kind, files.filter((f) => !isTooling(f)), perFile)
  result.routes = { dirs: routes.dirs, note: routes.note, list: routes.routes, conflicts: routes.conflicts }
  result.packages = classifyPackages(root, pkg ?? {}, perFile, isLocal, MAP, isTooling)
  result.primitives = primitives(appFiles, MAP)
  result.env = envVars(appFiles, MAP)

  result.needsPerson = routes.routes.filter((r) => r.needsPerson).map((r) => ({ file: r.source, reason: r.needsPerson }))
  for (const [file, { directives }] of appFiles) {
    if (directives.has('use server')) result.needsPerson.push({ file, reason: "'use server' (server actions) is not covered in One's docs" })
  }
  return result
}

const count = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

function nextStep(r) {
  if (r.monorepo) return r.monorepo.workspaces.length ? `Next: run one-anything scan ${r.monorepo.workspaces[0].path} (and each app above).` : 'Next: no workspace folders found; point scan at an app folder.'
  if (r.source.kind === 'unknown') return 'Next: point scan at the app folder; no known React source was found here.'
  if (r.needsPerson.length) return `Next: settle the ${count(r.needsPerson.length, 'item')} that need a person, then follow upgrade.md in One's docs.`
  if (r.source.kind === 'one-v3') return 'Next: this is already One v3; run one check.'
  if (!r.routes.list.length) return "Next: create one.config.ts and turn the routes declared in code into files under routes/ (routing.md in One's docs)."
  return "Next: create one.config.ts and move each route to the One file shown (upgrade.md in One's docs)."
}

// Comma-separated items on lines of at most `width` characters, each line indented.
function wrap(items, indent, width = 80) {
  const lines = []
  let line = ''
  for (const item of items) {
    if (line && indent.length + line.length + item.length + 2 > width) { lines.push(`${indent}${line},`); line = '' }
    line = line ? `${line}, ${item}` : item
  }
  if (line) lines.push(indent + line)
  return lines
}

// A package list: inline when it has up to 3 packages, otherwise one per line, aligned.
function packageList(title, rows, detail) {
  if (!rows.length) return []
  const cell = (x) => (detail(x) ? `${x.name} -> ${detail(x)}` : x.name)
  if (rows.length <= 3) return [`  ${title} (${rows.length}): ${rows.map(cell).join(', ')}`]
  const width = Math.max(...rows.map((x) => x.name.length))
  return [`  ${title} (${rows.length}):`, ...rows.map((x) => `    ${x.name.padEnd(width)}  ${detail(x) || count(x.files, 'file')}`)]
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
  lines.push('', 'Packages imported by the app:')
  const before = lines.length
  lines.push(...packageList('Built in to One', p.builtIn, (x) => x.one))
  lines.push(...packageList('Works with native.reactNative', p.reactNativeMode, () => ''))
  lines.push(...packageList('Needs a replacement (has native code)', p.replace, (x) => x.evidence))
  lines.push(...packageList('May have native code (not installed, judged by name)', p.maybeNative, () => ''))
  lines.push(...packageList("Not covered in One's docs", p.notCovered, () => ''))
  lines.push(...packageList('Types only', p.typesOnly, () => ''))
  if (lines.length === before) lines.push('  none')
  if (p.tooling.length) lines.push(...packageList('Tooling and tests only', p.tooling, () => ''))
  if (p.unused.length) lines.push(`  Declared, never imported (${p.unused.length}):`, ...wrap(p.unused, '    '))

  if (r.primitives.length) {
    lines.push('', `React Native primitives (${r.primitives.length}):`)
    const mapped = r.primitives.filter((x) => x.one)
    const width = Math.max(0, ...mapped.map((x) => `${x.name} (${x.files})`.length))
    for (const x of mapped) lines.push(`  ${`${x.name} (${x.files})`.padEnd(width)}  ${x.one}`)
    const rest = r.primitives.filter((x) => !x.one).map((x) => `${x.name} (${x.files})`)
    if (rest.length) lines.push("  Not covered in One's docs:", ...wrap(rest, '    '))
  }
  if (r.env.length) lines.push('', 'Client env:', ...r.env.map((x) => `  ${x.name} -> ${x.one}`))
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
