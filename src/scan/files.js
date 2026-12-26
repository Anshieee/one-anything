import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export const SOURCE_EXT = /\.(jsx?|tsx?|mjs|cjs|mts|cts)$/
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'web-build', 'ios', 'android', 'Pods', 'DerivedData'])
const READ_DOT_DIRS = new Set(['.storybook'])

// Config, tooling and test files: their imports are not the app's packages.
// scripts/ and e2e/ only at the top: deeper down they may be routes, such as app/scripts/page.tsx.
const TOOLING_DIRS = /(^|\/)(__tests__|__mocks__|\.storybook)\/|^(scripts|e2e)\//
const TOOLING_FILE = /(\.config|\.(test|spec|stories))\.[cm]?[jt]sx?$|^\.?(eslintrc|babelrc|prettierrc)(\.[cm]?[jt]s)?$|^(jest|vitest)\.setup(\.\w+)?\.[cm]?[jt]sx?$|^webpack\.[\w.-]+\.[cm]?[jt]s$|^setupTests\.[cm]?[jt]sx?$/

/** True for a config, tooling or test file (forward-slash path relative to the app). */
export function isTooling(rel) {
  return TOOLING_DIRS.test(rel) || TOOLING_FILE.test(rel.split('/').pop())
}

/** Every source file under root, as forward-slash paths relative to root. Never leaves root. */
export function listSources(root) {
  const realRoot = realpathSync(root)
  const seen = new Set()
  const files = []
  const walk = (dir) => {
    let real
    try { real = realpathSync(dir) } catch { return }
    if (seen.has(real) || (real !== realRoot && !real.startsWith(realRoot + sep))) return
    seen.add(real)
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (entry.name.startsWith('.') && !READ_DOT_DIRS.has(entry.name)) continue
      const full = join(dir, entry.name)
      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      if (entry.isSymbolicLink()) {
        let target
        try { target = realpathSync(full) } catch { continue }
        if (target !== realRoot && !target.startsWith(realRoot + sep)) continue // points out of the app
        const st = statSync(target)
        isDir = st.isDirectory()
        isFile = st.isFile()
      }
      if (isDir && !SKIP_DIRS.has(entry.name)) walk(full)
      else if (isFile && SOURCE_EXT.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        files.push(relative(root, full).split(sep).join('/'))
      }
    }
  }
  walk(root)
  return files
}

export function readText(file) {
  try {
    if (!lstatSync(file).isFile()) return null
    return readFileSync(file, 'utf8')
  } catch {
    return null
  }
}

/** JSON with comments and trailing commas, as tsconfig allows. Returns null when unreadable. */
export function readJsonc(file) {
  const text = readText(file)
  if (text === null) return null
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      let j = i + 1
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1
      out += text.slice(i, j + 1)
      i = j
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      const e = text.indexOf('*/', i + 2)
      i = e === -1 ? text.length : e + 1
    } else out += c
  }
  try {
    return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
  } catch {
    return null
  }
}

export const exists = (root, rel) => existsSync(join(root, rel))

/**
 * Path aliases from tsconfig.json / jsconfig.json (following a relative "extends").
 * Returns a function telling whether an import specifier is local to the app.
 */
export function aliasMatcher(root) {
  const prefixes = []
  const exact = new Set()
  let baseUrl = null
  const load = (file, depth) => {
    const cfg = readJsonc(file)
    if (!cfg || depth > 5) return
    const opts = cfg.compilerOptions ?? {}
    const dir = join(file, '..')
    if (typeof opts.baseUrl === 'string' && baseUrl === null) baseUrl = join(dir, opts.baseUrl)
    for (const [key, targets] of Object.entries(opts.paths ?? {})) {
      // Paths that only point at type declarations or node_modules name a package, not app code.
      if ([targets].flat().every((t) => typeof t !== 'string' || /\.d\.[cm]?ts$|(^|\/)node_modules\//.test(t))) continue
      if (key.endsWith('*')) prefixes.push(key.slice(0, -1))
      else exact.add(key)
    }
    for (const ext of [cfg.extends].flat()) {
      if (typeof ext === 'string' && ext.startsWith('.')) load(join(dir, ext.endsWith('.json') ? ext : `${ext}.json`), depth + 1)
    }
  }
  for (const name of ['tsconfig.json', 'jsconfig.json']) load(join(root, name), 0)
  return (spec) => {
    if (exact.has(spec) || prefixes.some((p) => p && spec.startsWith(p))) return true
    if (baseUrl) {
      const first = spec.split('/')[0]
      return ['', '.ts', '.tsx', '.js', '.jsx'].some((ext) => existsSync(join(baseUrl, first + ext)))
    }
    return false
  }
}
