import assert from 'node:assert/strict'
import { test } from 'node:test'
import { main } from '../src/cli.js'

async function call(...argv) {
  let out = ''
  let err = ''
  const code = await main(argv, { out: (s) => (out += s), err: (s) => (err += s) })
  return { code, out, err }
}

test('no command prints help and exits 2, --help exits 0', async () => {
  assert.equal((await call()).code, 2)
  const asked = await call('--help')
  assert.equal(asked.code, 0)
  assert.match(asked.out, /scan .*\n.*record/)
})

test('an unknown command exits 2 and names it, also when it is an Object property', async () => {
  for (const name of ['nope', 'constructor', '__proto__']) {
    const { code, err } = await call(name)
    assert.equal(code, 2)
    assert.ok(err.includes(`"${name}"`))
  }
})

test('--version prints the package version', async () => {
  assert.match((await call('--version')).out, /^\d+\.\d+\.\d+\n$/)
})
