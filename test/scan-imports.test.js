import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findImports } from '../src/scan/imports.js'

const specs = (src) => findImports(src).imports.map((i) => i.spec)

test('reads import, export from, side-effect, dynamic import and require', () => {
  const src = `
    import a from 'pkg-a'
    import { b, c as d } from "pkg-b"
    import * as ns from 'pkg-ns'
    import e, { f } from 'pkg-e'
    import 'pkg-side'
    export { g } from 'pkg-g'
    export * from 'pkg-star'
    export * as h from 'pkg-h'
    const i = await import('pkg-dyn')
    const j = require('pkg-req')
    const k = import(\`pkg-tpl\`)
  `
  assert.deepEqual(specs(src), ['pkg-a', 'pkg-b', 'pkg-ns', 'pkg-e', 'pkg-side', 'pkg-g', 'pkg-star', 'pkg-h', 'pkg-dyn', 'pkg-req', 'pkg-tpl'])
  const kinds = findImports(src).imports.map((i) => i.kind)
  assert.deepEqual(kinds, ['import', 'import', 'import', 'import', 'side-effect', 'export', 'export', 'export', 'dynamic', 'require', 'dynamic'])
})

test('skips imports in comments, strings, template literals and regexes', () => {
  const src = `
    // import x from 'expo-line-comment'
    /* import y from 'expo-block-comment' */
    /**
     * import z from 'expo-jsdoc'
     */
    const s1 = "import a from 'expo-in-double'"
    const s2 = 'require("expo-in-single")'
    const t = \`
      import b from 'expo-in-template'
      \${ 1 + 1 } import c from 'expo-after-interp'
    \`
    const re = /import d from 'expo-in-regex'/g
    const div = 4 / 2 / 1
    import real from 'real-one'
  `
  assert.deepEqual(specs(src), ['real-one'])
})

test('code inside ${} in a template is still read', () => {
  assert.deepEqual(specs('const t = `a ${require("inside")} b`; import x from "after"'), ['inside', 'after'])
})

test('a lone apostrophe in JSX text does not hide the next line', () => {
  const src = `const A = () => <p>Don't do it</p>\nimport later from 'later-pkg'\n`
  assert.deepEqual(specs(src), ['later-pkg'])
})

test('JSX closing tags do not swallow following code', () => {
  const src = `const A = () => <div><b>a</b></div>\nimport x from 'after-jsx'\n`
  assert.deepEqual(specs(src), ['after-jsx'])
})

test('JSX text with a lone backtick, quote or apostrophe hides neither the line nor the file', () => {
  const src = [
    'const A = () => <p>Press ` to start</p>; import x from "same-line"',
    "const B = () => <div>Don't <b>\"stop</b> {'\\''}</div>",
    'import y from "next-line"',
  ].join('\n')
  assert.deepEqual(specs(src), ['same-line', 'next-line'])
})

test('nested JSX, JSX expressions and attributes are read as code where they hold code', () => {
  const src = `
    const A = () => (
      <Outer prop={require('in-attr')} label="it's / fine" {...rest}>
        text with \` and ' and "
        {items.map((i) => <Inner key={i}>{i > 2 ? import('in-child') : null}</Inner>)}
        <>fragment ' text</>
        {/* import z from 'in-jsx-comment' */}
      </Outer>
    )
    import after from 'after-jsx'
  `
  assert.deepEqual(specs(src), ['in-attr', 'in-child', 'after-jsx'])
})

test('generics, comparisons and arrow functions in .tsx are not JSX', () => {
  const src = `
    const id = <T,>(x: T) => x
    const id2 = <T extends object>(x: T) => x
    const less = a < b && c > d
    if (i <n) {}
    const f = async (x: number): Promise<number> => x
    const s = useState<string>('')
    type Fn = <T>(x: T) => T
    import last from 'last-pkg'
  `
  assert.deepEqual(specs(src), ['last-pkg'])
})

test('a .ts file reads <T>value as a type assertion, not JSX', () => {
  const src = "const x = <Foo>bar\nimport y from 'after-cast'\n"
  assert.deepEqual(findImports(src, { jsx: false }).imports.map((i) => i.spec), ['after-cast'])
})

test("'use server' is a directive only at the top of a file or a function body", () => {
  const dir = (src) => findImports(src).directives.has('use server')
  assert.ok(dir("'use server'\nexport async function a() {}"))
  assert.ok(dir("'use strict';\n'use server';\n"))
  assert.ok(dir("export async function a() {\n  'use server'\n  return 1\n}"))
  assert.ok(dir("const a = async () => { 'use server'; return 1 }"))
  assert.ok(!dir("const s = 'use server'"))
  assert.ok(!dir("const o = { 'use server': true }"))
  assert.ok(!dir("function f() { return 'use server' }"))
  assert.ok(!dir("import x from 'y'\n'use server'\n"))
})

test('import type and inline type names are type only', () => {
  const { imports } = findImports(`
    import type { Href } from 'expo-router'
    import { type Theme, View } from 'react-native'
    export type { T } from 'types-pkg'
    import type from 'a-default-named-type'
  `)
  assert.deepEqual(imports.map((i) => [i.spec, i.typeOnly]), [['expo-router', true], ['react-native', false], ['types-pkg', true], ['a-default-named-type', false]])
  assert.deepEqual(imports[1].names, ['View'])
})

test('import.meta, obj.require() and dynamic specifiers are not imports', () => {
  assert.deepEqual(specs('const u = import.meta.url; obj.require("no"); import(name); require(`x${y}`)'), [])
})

test('a hashbang line is skipped', () => {
  assert.deepEqual(specs("#!/usr/bin/env node\nimport x from 'pkg'\n"), ['pkg'])
})

test('collects identifiers and strings for env variables and directives', () => {
  const { ids, strings } = findImports(`'use server'\nconst a = process.env.EXPO_PUBLIC_A; const b = env['VITE_B']`)
  assert.ok(ids.has('EXPO_PUBLIC_A'))
  assert.ok(strings.has('VITE_B'))
  assert.ok(strings.has('use server'))
})

test('deeply nested broken JSX is read in reasonable time and the imports before it are kept', () => {
  const started = performance.now()
  const { imports } = findImports(`import a from 'a'\n${'x = <a b={'.repeat(400)}`)
  assert.deepEqual(imports.map((x) => x.spec), ['a'])
  assert.ok(performance.now() - started < 2000)
})
