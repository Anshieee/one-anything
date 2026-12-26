import { existsSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join } from 'node:path'

const BUILTINS = new Set(builtinModules)
const NATIVE_NAME = /^(react-native-|@react-native-|@react-native\/|@react-native-community\/|expo-)/
const ENV = /^(EXPO_PUBLIC_|NEXT_PUBLIC_|VITE_)([A-Z0-9_]+)$/

/** The npm package an import specifier names, or null for local, built-in and virtual imports. */
export function packageName(spec, isLocal) {
  if (!spec || /^[./~#]/.test(spec) || spec.includes(':') || spec.startsWith('\0')) return null
  if (isLocal(spec)) return null
  const parts = spec.split('/')
  const name = spec.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0]
  if (BUILTINS.has(name) || BUILTINS.has(spec)) return null
  return name
}

function lookup(map, name) {
  if (Object.hasOwn(map.packages, name)) return map.packages[name]
  const scope = name.startsWith('@') ? `${name.split('/')[0]}/*` : null
  return scope && Object.hasOwn(map.packages, scope) ? map.packages[scope] : null
}

// Evidence that a package ships native code: its installed folder first, its name otherwise.
// Returns { evidence, sure } or null.
function nativeEvidence(root, name) {
  const dir = join(root, 'node_modules', name)
  if (existsSync(join(dir, 'package.json'))) {
    for (const marker of ['ios', 'android', 'expo-module.config.json']) {
      if (existsSync(join(dir, marker))) return { evidence: `node_modules/${name}/${marker} exists`, sure: true }
    }
    try {
      const pod = readdirSync(dir).find((f) => f.endsWith('.podspec'))
      if (pod) return { evidence: `node_modules/${name}/${pod} exists`, sure: true }
    } catch { /* unreadable */ }
    return null
  }
  return NATIVE_NAME.test(name) ? { evidence: 'may have native code (not installed, judged by name)', sure: false } : null
}

const byName = (a, b) => b.files - a.files || (a.name < b.name ? -1 : 1)

/**
 * Sort packages imported by the app. `perFile` is Map<file, { imports }>; `isTooling(file)`
 * marks config, tooling and test files. Returns { builtIn, reactNativeMode, replace,
 * maybeNative, notCovered, typesOnly, tooling, unused }.
 */
export function classifyPackages(root, pkg, perFile, isLocal, map, isTooling = () => false) {
  const used = new Map() // name -> { app: Set, appValues: Set, tool: Set }
  for (const [file, { imports }] of perFile) {
    const tool = isTooling(file)
    for (const imp of imports) {
      const name = packageName(imp.spec, isLocal)
      if (!name) continue
      if (!used.has(name)) used.set(name, { app: new Set(), appValues: new Set(), tool: new Set() })
      const u = used.get(name)
      if (tool) u.tool.add(file)
      else {
        u.app.add(file)
        if (!imp.typeOnly) u.appValues.add(file)
      }
    }
  }
  const out = { builtIn: [], reactNativeMode: [], replace: [], maybeNative: [], notCovered: [], typesOnly: [], tooling: [], unused: [] }
  for (const [name, u] of used) {
    if (u.appValues.size === 0) {
      if (u.app.size) out.typesOnly.push({ name, files: u.app.size })
      else out.tooling.push({ name, files: u.tool.size })
      continue
    }
    const row = { name, files: u.appValues.size }
    const entry = lookup(map, name)
    if (entry?.status === 'built-in') out.builtIn.push({ ...row, ...entry })
    else if (entry?.status === 'react-native-mode') out.reactNativeMode.push({ ...row, ...entry })
    else {
      const native = nativeEvidence(root, name)
      if (native?.sure) out.replace.push({ ...row, evidence: native.evidence, one: map.nativeCode.text, doc: map.nativeCode.doc })
      else if (native) out.maybeNative.push({ ...row, evidence: native.evidence, doc: map.nativeCode.doc })
      else out.notCovered.push(row)
    }
  }
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (!used.has(name) && !name.startsWith('@types/')) out.unused.push(name)
  }
  for (const list of Object.values(out)) if (list[0]?.name) list.sort(byName)
  out.unused.sort()
  return out
}

// TypeScript types imported from 'react-native' without `type` (StyleProp, ViewStyle, PressableProps ...).
const RN_TYPES = new Set(['StyleProp', 'ScaledSize', 'ListRenderItem', 'ListRenderItemInfo', 'Insets', 'HostComponent', 'NativeMethods', 'EmitterSubscription', 'ImageURISource', 'ImageRequireSource', 'LayoutRectangle', 'ViewToken', 'SectionListData', 'AccessibilityState', 'AppStateStatus'])
const RN_TYPE_SUFFIX = /^[A-Z]\w*(Props|Style|Event|Type|TypeOptions|Name|Status|ColorValue|DimensionValue|Role|Options)$/  // not State: AppState is an API
export const isTypeName = (n) => RN_TYPES.has(n) || RN_TYPE_SUFFIX.test(n)

/** React Native components and APIs imported from 'react-native', with file counts. */
export function primitives(perFile, map) {
  const counts = new Map()
  for (const [file, { imports }] of perFile) {
    for (const imp of imports) {
      if (imp.spec !== 'react-native' || imp.typeOnly) continue
      for (const n of imp.names) {
        if (isTypeName(n)) continue
        const name = n === '*' ? 'react-native (namespace import)' : n === 'default' ? 'react-native (default import)' : n
        if (!counts.has(name)) counts.set(name, new Set())
        counts.get(name).add(file)
      }
    }
  }
  return [...counts].map(([name, files]) => {
    const entry = Object.hasOwn(map.primitives, name) ? map.primitives[name] : null
    return { name, files: files.size, ...(entry ?? { one: null }) }
  }).sort(byName)
}

/** Client env variables named in code (identifiers or whole strings), with their One name. */
export function envVars(perFile, map) {
  const counts = new Map()
  for (const [file, { ids, strings }] of perFile) {
    for (const v of [...ids, ...strings]) {
      if (!ENV.test(v)) continue
      if (!counts.has(v)) counts.set(v, new Set())
      counts.get(v).add(file)
    }
  }
  return [...counts].map(([name, files]) => {
    const [, prefix, rest] = name.match(ENV)
    const entry = map.env[prefix]
    return { name, files: files.size, one: entry.one + rest, doc: entry.doc, ...(entry.note && { note: entry.note }) }
  }).sort(byName)
}
