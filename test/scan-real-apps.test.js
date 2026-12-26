// Cases found by scanning real apps: Create React App, a One project without
// package.json, tooling imports, react-native type names, JSX text, directives, output.
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { isTooling } from '../src/scan/files.js'
import { main } from '../src/cli.js'
import { scan } from '../src/scan/index.js'

const fixture = (name) => new URL(`./fixtures/scan/${name}`, import.meta.url).pathname
const names = (rows) => rows.map((r) => r.name)
const route = (r, source) => r.routes.list.find((x) => x.source === source)

async function call(...argv) {
  let out = ''
  const code = await main(argv, { out: (s) => (out += s), err: () => {} })
  return { code, out }
}

function withTmp(fn) {
  const tmp = mkdtempSync(join(tmpdir(), 'scan-'))
  try { return fn(tmp) } finally { rmSync(tmp, { recursive: true, force: true }) }
}

test('an app with react-dom and no known framework is client-side React, naming react-scripts', () => {
  const r = scan(fixture('cra'))
  assert.equal(r.source.kind, 'react-client')
  assert.match(r.source.label, /Create React App, react-scripts/)
  assert.match(r.source.evidence[0], /"react-dom" and "react-scripts"/)
  withTmp((tmp) => {
    writeFileSync(join(tmp, 'package.json'), '{"dependencies":{"react":"19","react-dom":"19"}}')
    assert.equal(scan(tmp).source.label, 'Client-side React')
  })
})

test('a One v3 folder without package.json is scanned, not refused', async () => {
  const r = scan(fixture('one-nopkg'))
  assert.deepEqual(r.source.evidence, ['one.config.ts exists', 'no package.json'])
  assert.equal(route(r, 'routes/about+ssg.tsx').url, '/about')
  // tsconfig paths that only point at type declarations still name packages.
  assert.deepEqual(names(r.packages.builtIn).sort(), ['one', 'react'])
  assert.equal((await call('scan', fixture('one-nopkg'))).code, 0)
  withTmp((tmp) => {
    mkdirSync(join(tmp, 'routes'))
    writeFileSync(join(tmp, 'routes', '_layout.tsx'), 'export default () => null\n')
    assert.deepEqual(scan(tmp).source.evidence, ['no package.json', 'routes/ holds One file routes'])
  })
})

test('packages used only by config, tooling and test files get their own list', () => {
  const p = scan(fixture('cra')).packages
  assert.deepEqual(names(p.tooling).sort(), ['@storybook/react', '@testing-library/jest-dom', '@testing-library/react', 'chai', 'eslint-plugin-react', 'glob', 'sinon', 'tailwindcss'])
  assert.deepEqual(names(p.notCovered).sort(), ['big.js', 'classnames', 'late-pkg', 'prop-types', 'react-dom', 'uuid'])
})

test('react-native type names imported without `type` are not primitives', () => {
  const found = names(scan(fixture('bare-rn')).primitives)
  assert.deepEqual(found, ['AppState', 'FlatList', 'TextInput'])
})

test('a lone backtick, quote or apostrophe in JSX text hides nothing in a real file', () => {
  // App.js has "Press ` to open", "Don't", He said "hi in JSX text, then a dynamic import.
  assert.ok(names(scan(fixture('cra')).packages.notCovered).includes('late-pkg'))
})

test("'use server' counts only as a directive", () => {
  const files = scan(fixture('next-app')).needsPerson.filter((x) => /server actions/.test(x.reason)).map((x) => x.file)
  assert.deepEqual(files.sort(), ['app/actions.ts', 'lib/inline.tsx'])
})

test('human output: long package lists one per line, primitives with their One equivalent', async () => {
  const { out } = await call('scan', fixture('cra'))
  assert.match(out, /\n {2}Not covered in One's docs \(6\):\n {4}big\.js {6}1 file\n {4}classnames {2}1 file\n/)
  assert.match(out, /Built in to One \(1\): react -> /)
  const rn = (await call('scan', fixture('expo-router'))).out
  assert.match(rn, /\n {2}View \(1\)\s+Semantic HTML \(main, section, div\)\n/)
  assert.doesNotMatch(rn, /--json/)
  const primitiveLines = rn.split('\n').filter((l) => /^ {2}(Text|View|StyleSheet) \(/.test(l))
  assert.equal(primitiveLines.length, 3)
  for (const line of primitiveLines) assert.ok(line.length <= 80, line)
})

test('Next.js 16 proxy.ts is middleware', () => {
  const r = scan(fixture('next-pages'))
  assert.equal(route(r, 'proxy.ts').one, 'routes/_middleware.ts')
  assert.match(route(r, 'proxy.ts').note, /Next\.js 16/)
})

test('installed packages are judged by their folder; uninstalled ones by name only as "may have native code"', () => {
  withTmp((tmp) => {
    writeFileSync(join(tmp, 'package.json'), '{"name":"t","dependencies":{"react-native":"0.77.0"}}')
    writeFileSync(join(tmp, 'a.js'), "import 'react-native-pure'\nimport 'native-thing'\nimport 'expo-not-installed'\nimport 'react-native-web'\n")
    mkdirSync(join(tmp, 'node_modules', 'react-native-pure'), { recursive: true })
    writeFileSync(join(tmp, 'node_modules', 'react-native-pure', 'package.json'), '{}')
    mkdirSync(join(tmp, 'node_modules', 'native-thing', 'ios'), { recursive: true })
    writeFileSync(join(tmp, 'node_modules', 'native-thing', 'package.json'), '{}')
    const p = scan(tmp).packages
    assert.deepEqual(names(p.notCovered), ['react-native-pure'])
    assert.deepEqual(p.replace.map((x) => [x.name, x.evidence]), [['native-thing', 'node_modules/native-thing/ios exists']])
    assert.deepEqual(p.maybeNative.map((x) => [x.name, x.evidence]), [['expo-not-installed', 'may have native code (not installed, judged by name)']])
    assert.deepEqual(names(p.builtIn), ['react-native-web'])
  })
})

test('webpack.common.js is tooling, and a route folder called scripts is not', () => {
  for (const file of ['webpack.common.js', 'webpack.prod.js', 'scripts/build.js', 'e2e/home.ts']) assert.ok(isTooling(file), file)
  for (const file of ['app/scripts/page.tsx', 'src/e2e/page.tsx', 'src/webpack.tsx']) assert.ok(!isTooling(file), file)
})
