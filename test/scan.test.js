import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { main } from '../src/cli.js'
import { scan } from '../src/scan/index.js'
import { oneRole, oneUrl } from '../src/scan/routes.js'

const fixture = (name) => new URL(`./fixtures/scan/${name}`, import.meta.url).pathname
const names = (rows) => rows.map((r) => r.name)
const route = (r, source) => r.routes.list.find((x) => x.source === source)

async function call(...argv) {
  let out = ''
  let err = ''
  const code = await main(argv, { out: (s) => (out += s), err: (s) => (err += s) })
  return { code, out, err }
}

test('detects each kind of source and says why', () => {
  const cases = {
    'expo-router': 'expo-router',
    'bare-rn': 'react-native',
    'next-app': 'next-app',
    'next-pages': 'next-pages',
    'vite-spa': 'react-router',
    'one-v2': 'one-v2',
    'one-v3': 'one-v3',
    'one-nopkg': 'one-v3',
    cra: 'react-client',
    unknown: 'unknown',
  }
  for (const [dir, kind] of Object.entries(cases)) {
    const { source } = scan(fixture(dir))
    assert.equal(source.kind, kind, dir)
    assert.ok(source.evidence.length > 0, `${dir} has evidence`)
  }
  assert.match(scan(fixture('one-v3')).source.evidence[0], /one\.config\.ts/)
})

test('Expo Router routes map to One files, URLs and roles', () => {
  const r = scan(fixture('expo-router'))
  assert.deepEqual(route(r, 'app/notes/[id].tsx'), { source: 'app/notes/[id].tsx', one: 'routes/notes/[id].tsx', url: '/notes/[id]', role: 'page' })
  assert.equal(route(r, 'app/[...rest].tsx').url, '/[...rest]')
  assert.equal(route(r, 'app/_layout.tsx').role, 'layout')
  assert.equal(route(r, 'app/+not-found.tsx').one, 'routes/+not-found.tsx')
  assert.equal(route(r, 'app/+middleware.ts').one, 'routes/_middleware.ts')
  assert.deepEqual([route(r, 'app/api/status+api.ts').url, route(r, 'app/api/status+api.ts').role], ['/api/status', 'api'])
  // A group and the root both serve "/": flagged. A platform variant is not a conflict.
  assert.deepEqual(r.routes.conflicts, [{ url: '/', sources: ['app/(tabs)/index.tsx', 'app/index.tsx'] }])
  assert.equal(route(r, 'app/notes/[id].ios.tsx').needsPerson, undefined)
})

test('Expo packages are sorted by what One has for them; aliases are not packages', () => {
  const { packages: p, primitives, env } = scan(fixture('expo-router'))
  assert.deepEqual(names(p.builtIn).sort(), ['expo-clipboard', 'expo-router', 'react-native-web'])
  assert.equal(p.builtIn.find((x) => x.name === 'expo-clipboard').one, 'One.Clipboard')
  assert.deepEqual(names(p.reactNativeMode), ['react-native'])
  assert.deepEqual(p.replace, [])
  assert.deepEqual(p.maybeNative.map((x) => [x.name, x.evidence]), [['react-native-svg', 'may have native code (not installed, judged by name)']])
  assert.deepEqual(names(p.notCovered), ['date-fns'])
  assert.deepEqual(names(p.typesOnly), ['some-types-only-pkg'])
  assert.ok(p.unused.includes('lodash'))
  const all = [...p.builtIn, ...p.reactNativeMode, ...p.replace, ...p.notCovered, ...p.typesOnly].map((x) => x.name)
  for (const hidden of ['@/components', '~lib', 'shared', 'expo-camera', 'should-not-be-seen', 'should-not-be-seen-either', 'should-not-be-seen-dot']) {
    assert.ok(!all.some((n) => n.startsWith(hidden)), `${hidden} is not reported`)
  }
  assert.deepEqual(primitives.map((x) => [x.name, x.files]), [['Text', 2], ['StyleSheet', 1], ['View', 1]])
  assert.deepEqual(env.map((x) => [x.name, x.one]), [['EXPO_PUBLIC_API_URL', 'ONE_PUBLIC_API_URL']])
})

test('Next.js app router: special files map, uncovered conventions need a person', () => {
  const r = scan(fixture('next-app'))
  assert.equal(route(r, 'app/page.tsx').one, 'routes/index.tsx')
  assert.equal(route(r, 'app/layout.tsx').one, 'routes/_layout.web.tsx')
  assert.equal(route(r, 'app/api/hello/route.ts').one, 'routes/api/hello+api.ts')
  assert.equal(route(r, 'middleware.ts').one, 'routes/_middleware.ts')
  assert.equal(route(r, 'app/_components/Card.tsx'), undefined)
  const reasons = Object.fromEntries(r.needsPerson.map((x) => [x.file, x.reason]))
  assert.match(reasons['app/@modal/page.tsx'], /parallel route/)
  assert.match(reasons['app/(.)photo/page.tsx'], /intercepting route/)
  assert.match(reasons['app/docs/[[...slug]]/page.tsx'], /optional catch-all/)
  assert.match(reasons['app/loading.tsx'], /not covered/)
  assert.match(reasons['app/actions.ts'], /server actions/)
  assert.match(reasons['app/blog/[slug]/page.tsx'], /same URL/)
  assert.deepEqual(names(r.packages.notCovered).sort(), ['next', 'zod'])
  assert.deepEqual(r.env.map((x) => x.one), ['ONE_PUBLIC_SITE_KEY'])
})

test('Next.js pages router: data functions pick a render mode', () => {
  const r = scan(fixture('next-pages'))
  assert.equal(route(r, 'pages/index.tsx').one, 'routes/index+ssr.tsx')
  assert.equal(route(r, 'pages/blog/[slug].tsx').one, 'routes/blog/[slug]+ssg.tsx')
  assert.match(route(r, 'pages/blog/[slug].tsx').note, /generateStaticParams/)
  assert.equal(route(r, 'pages/api/users/[id].ts').one, 'routes/api/users/[id]+api.ts')
  assert.equal(route(r, 'pages/_app.tsx').one, 'routes/_layout.tsx')
  assert.equal(route(r, 'pages/_document.tsx').one, 'routes/+html.tsx')
  assert.equal(route(r, 'pages/404.tsx').one, 'routes/+not-found.tsx')
  assert.deepEqual(r.needsPerson, [])
})

test('One v2, One v3, bare React Native and a Vite SPA', () => {
  const v2 = scan(fixture('one-v2'))
  assert.equal(route(v2, 'app/index+ssr.tsx').url, '/')
  assert.deepEqual(names(v2.packages.builtIn), ['one'])
  const v3 = scan(fixture('one-v3'))
  assert.equal(route(v3, 'routes/notes/[id]+ssr.tsx').url, '/notes/[id]')
  const rn = scan(fixture('bare-rn'))
  assert.deepEqual(names(rn.packages.reactNativeMode).sort(), ['@react-navigation/native', 'react-native'])
  // Type names imported without `type` (StyleProp, ViewStyle, *Props ...) are not primitives.
  assert.deepEqual(rn.primitives.map((x) => [x.name, x.one === null]), [['AppState', true], ['FlatList', false], ['TextInput', false]])
  const spa = scan(fixture('vite-spa'))
  assert.equal(spa.routes.list.length, 0)
  assert.match(spa.routes.note, /declared in code/)
  assert.deepEqual(spa.env.map((x) => x.one), ['ONE_PUBLIC_API_BASE'])
  assert.deepEqual(names(scan(fixture('unknown')).packages.notCovered), ['left-pad'])
})

test('One file names give the URL and role the routing docs describe', () => {
  assert.equal(oneUrl('index+ssr.tsx'), '/')
  assert.equal(oneUrl('(account)/settings.tsx'), '/settings')
  assert.equal(oneUrl('dashboard+ssr/analytics.tsx'), '/dashboard/analytics')
  assert.equal(oneUrl('api+api/users.ts'), '/api/users')
  assert.equal(oneRole('api+api/users.ts'), 'api')
  assert.equal(oneRole('_layout+ssg.tsx'), 'layout')
  assert.equal(oneRole('_layout.web.tsx'), 'layout')
  assert.equal(oneUrl('settings.ios.tsx'), '/settings')
})

test('a monorepo root lists its workspace apps instead of an empty report', async () => {
  const r = scan(fixture('monorepo'))
  assert.deepEqual(r.monorepo.workspaces, [
    { path: 'apps/mobile', name: 'mobile', source: 'Expo Router' },
    { path: 'apps/web', name: 'web', source: 'Next.js app router' },
  ])
  const { code, out } = await call('scan', fixture('monorepo'))
  assert.equal(code, 0)
  assert.match(out, /one-anything scan apps\/mobile/)
})

test('human output exits 0 and ends with one next step; --json prints the full object', async () => {
  const human = await call('scan', fixture('next-app'))
  assert.equal(human.code, 0)
  assert.match(human.out.trimEnd().split('\n').at(-1), /^Next: /)
  const json = await call('scan', fixture('expo-router'), '--json')
  assert.equal(json.code, 0)
  const r = JSON.parse(json.out)
  for (const key of ['one', 'dir', 'source', 'files', 'routes', 'packages', 'primitives', 'env', 'needsPerson']) assert.ok(key in r, key)
  for (const key of ['builtIn', 'reactNativeMode', 'replace', 'maybeNative', 'notCovered', 'typesOnly', 'tooling', 'unused']) assert.ok(Array.isArray(r.packages[key]), key)
  assert.equal(r.one.commit, '27c0c105796ddb8478ad83d091d3a5e09b71be31')
})

test('a missing folder, no package.json or two folders is a usage error (exit 2)', async () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scan-'))
  try {
    for (const argv of [['scan', join(tmp, 'nope')], ['scan', tmp], ['scan', tmp, tmp]]) {
      const { code, err } = await call(...argv)
      assert.equal(code, 2, argv.join(' '))
      assert.ok(err.length > 0)
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('node_modules is skipped and symlinks out of the app are not followed', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'scan-'))
  try {
    const app = join(tmp, 'app')
    const outside = join(tmp, 'outside')
    mkdirSync(join(app, 'node_modules', 'dep'), { recursive: true })
    mkdirSync(join(app, 'src'), { recursive: true })
    mkdirSync(outside)
    writeFileSync(join(app, 'package.json'), '{"name":"t","dependencies":{"react":"19"}}')
    writeFileSync(join(app, 'src', 'a.js'), "import 'inside-pkg'\n")
    writeFileSync(join(app, 'node_modules', 'dep', 'index.js'), "import 'from-node-modules'\n")
    writeFileSync(join(outside, 'b.js'), "import 'from-outside'\n")
    symlinkSync(outside, join(app, 'src', 'linked'))
    symlinkSync(join(app, 'src'), join(app, 'src', 'loop'))
    const r = scan(app)
    assert.deepEqual(names(r.packages.notCovered), ['inside-pkg'])
    assert.equal(r.files, 1)
  } finally {
    rmSync(tmp, { recursive: true, force: true })
  }
})

test('every doc in one-map.json is a well-formed path into One docs', () => {
  const map = JSON.parse(readFileSync(new URL('../src/one-map.json', import.meta.url), 'utf8'))
  assert.match(map.one.commit, /^[0-9a-f]{40}$/)
  assert.match(map.one.version, /^\d+\.\d+\.\d+$/)
  const docs = []
  const walk = (v) => {
    if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) (k === 'doc' ? docs.push(x) : walk(x))
  }
  walk(map)
  assert.ok(docs.length > 60)
  for (const doc of docs) assert.match(doc, /^([a-z0-9-]+\/)?[a-z0-9-]+\.md(#[a-z0-9-]+)?$/, doc)
})
