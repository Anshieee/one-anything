import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'
import { describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'
import { launch } from '../src/browser.js'
import { skip } from './fixtures/web/harness.js'

const posix = process.platform !== 'win32'
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
// Helper processes carry the profile path in their arguments too; pgrep exits 1 when none is left.
const leftover = (profile) => { try { execFileSync('pgrep', ['-f', profile]); return true } catch (e) { if (e.status === 1) return false; throw e } }

// Chrome shuts down on its own once the pipe closes; on a busy machine that can take some seconds.
async function gone(check, ms = 15_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (check()) return true
  return check()
}

/** A child process that starts Chrome and waits. Resolves with the child and its Chrome. */
function holder() {
  const child = spawn(process.execPath, [new URL('./fixtures/web/hold-chrome.js', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'] })
  return new Promise((resolve, reject) => {
    let out = ''
    child.stdout.on('data', (d) => { out += d; if (out.includes('\n')) resolve({ child, ...JSON.parse(out) }) })
    child.on('exit', (code) => reject(new Error(`the holder exited with ${code}`)))
  })
}

describe('Chrome never outlives one-anything', { skip }, () => {
  test('closing leaves no Chrome process and no profile behind', async () => {
    const own = await launch()
    const page = await own.newPage()
    await page.close()
    await own.close()
    assert.equal(existsSync(own.profile), false)
    assert.throws(() => process.kill(own.pid, 0), { code: 'ESRCH' })
    if (posix) {
      await sleep(200)
      assert.equal(leftover(own.profile), false)
    }
  })

  // Finding 13: a hard kill of the parent cannot run any cleanup; Chrome must still stop by itself.
  test('Chrome stops when its parent is killed, and the next launch removes the profile', { skip: !posix }, async () => {
    const held = await holder()
    try {
      held.child.removeAllListeners('exit')
      held.child.kill('SIGKILL')
      assert.ok(await gone(() => !alive(held.pid) && !leftover(held.profile)), 'Chrome outlived its parent')
      // A hard kill leaves the profile; a launch removes it (one in another test file may do it first).
      const next = await launch()
      await next.close()
      assert.equal(existsSync(held.profile), false, 'the next launch removes the dead run\'s profile')
    } finally {
      try { process.kill(-held.pid, 'SIGKILL') } catch {}
      rmSync(held.profile, { recursive: true, force: true })
    }
  })

  test('SIGHUP stops Chrome and removes the profile', { skip: !posix }, async () => {
    const held = await holder()
    try {
      held.child.removeAllListeners('exit')
      held.child.kill('SIGHUP')
      assert.ok(await gone(() => !alive(held.pid) && !leftover(held.profile)), 'Chrome outlived its parent')
      assert.ok(await gone(() => !existsSync(held.profile)), 'the profile was left behind')
    } finally {
      try { process.kill(-held.pid, 'SIGKILL') } catch {}
      rmSync(held.profile, { recursive: true, force: true })
    }
  })
})
