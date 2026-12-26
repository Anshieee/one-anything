import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { exists, readJsonc, readText } from './files.js'

const configFile = (root, base) => ['ts', 'mts', 'js', 'mjs', 'cjs'].map((e) => `${base}.${e}`).find((f) => exists(root, f))
const deps = (pkg) => ({ ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies })

export const SOURCES = {
  'one-v3': 'One v3',
  'one-v2': 'One v2',
  'expo-router': 'Expo Router',
  'react-native': 'Bare React Native / Expo',
  'next-app': 'Next.js app router',
  'next-pages': 'Next.js pages router',
  'react-router': 'React Router / Vite SPA',
  'react-client': 'Client-side React',
  unknown: 'Unknown',
}

const firstDir = (root, dirs) => dirs.find((d) => exists(root, d))

/** Evidence that a folder is a One v3 project even without package.json, or null. */
export function oneEvidence(root, files) {
  const config = configFile(root, 'one.config')
  if (config) return `${config} exists`
  const routesFile = files.find((f) => /^(src\/)?routes\.[cm]?[jt]s$/.test(f))
  if (routesFile) return `${routesFile} declares One routes`
  const dir = ['routes', 'src/routes'].find((d) => files.some((f) => new RegExp(`^${d}/(index|_layout)[.+]`).test(f)))
  return dir ? `${dir}/ holds One file routes` : null
}

/** Decide what kind of app this is. `pkg` is null when there is no package.json. Returns { kind, label, evidence: [string] }. */
export function detectSource(root, pkg, files) {
  const d = pkg ? deps(pkg) : {}
  const has = (name) => Object.hasOwn(d, name)
  const found = (kind, ...evidence) => ({ kind, label: SOURCES[kind], evidence })

  const oneConfig = configFile(root, 'one.config')
  if (oneConfig) return found('one-v3', `${oneConfig} exists`, ...(pkg ? [] : ['no package.json']))
  if (!pkg) {
    const evidence = oneEvidence(root, files)
    return evidence ? found('one-v3', 'no package.json', evidence) : found('unknown', 'no package.json')
  }
  const vite = configFile(root, 'vite.config')
  if (has('one')) {
    return found('one-v2', `package.json depends on "one"${vite ? ` and ${vite} exists` : ''}, no one.config file`)
  }
  if (has('expo-router')) return found('expo-router', 'package.json depends on "expo-router"')
  if (has('next')) {
    const app = firstDir(root, ['app', 'src/app'])
    const pages = firstDir(root, ['pages', 'src/pages'])
    const appPages = app && files.some((f) => f.startsWith(`${app}/`) && /\/(page|route)\.[jt]sx?$/.test(f))
    if (appPages) return found('next-app', 'package.json depends on "next"', `${app}/ has page or route files`, ...(pages ? [`${pages}/ also exists and is read too`] : []))
    if (pages) return found('next-pages', 'package.json depends on "next"', `${pages}/ exists`)
    return found('next-app', 'package.json depends on "next"', 'no app/ or pages/ folder found')
  }
  if (has('react-native') || has('expo')) {
    return found('react-native', `package.json depends on "${has('expo') ? 'expo' : 'react-native'}"`, 'no "expo-router"')
  }
  if (has('react-router') || has('react-router-dom') || has('@react-router/dev')) {
    const name = ['react-router-dom', 'react-router', '@react-router/dev'].find(has)
    return found('react-router', `package.json depends on "${name}"`)
  }
  if (vite && has('react')) return found('react-router', `${vite} exists and package.json depends on "react"`)
  if (has('react-dom')) {
    const tool = ['react-scripts', '@rsbuild/core', 'parcel', 'webpack'].find(has)
    const source = found('react-client', `package.json depends on "react-dom"${tool ? ` and "${tool}"` : ''}`, 'no One, Expo, React Native, Next.js, React Router or Vite')
    if (tool === 'react-scripts') source.label = 'Client-side React (Create React App, react-scripts)'
    return source
  }
  return found('unknown', 'no One, Expo, React Native, Next.js, React Router, Vite or react-dom dependency in package.json')
}

/** Workspace folders of a monorepo root, or null when it is not one. Globs: "dir/*" and plain paths. */
export function workspaces(root, pkg) {
  let patterns = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages
  if (!patterns) {
    const yaml = readText(join(root, 'pnpm-workspace.yaml'))
    if (yaml) patterns = [...yaml.matchAll(/^\s*-\s*['"]?([^'"\n#]+?)['"]?\s*$/gm)].map((m) => m[1])
  }
  if (!patterns?.length) return null
  const out = []
  for (const raw of patterns) {
    if (raw.startsWith('!')) continue
    const pattern = raw.replace(/\/\*\*$/, '/*').replace(/^\.\//, '')
    const dirs = []
    if (pattern.endsWith('/*')) {
      const base = pattern.slice(0, -2)
      try {
        for (const e of readdirSync(join(root, base), { withFileTypes: true })) if (e.isDirectory()) dirs.push(`${base}/${e.name}`)
      } catch { /* missing folder */ }
    } else dirs.push(pattern)
    for (const dir of dirs.sort()) {
      const wpkg = readJsonc(join(root, dir, 'package.json'))
      if (wpkg) out.push({ path: dir, name: wpkg.name ?? dir })
    }
  }
  return out
}
