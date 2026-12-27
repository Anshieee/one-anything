// Shared by the browser tests. Each test file starts its own Chrome, so node --test can run them side by side.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { findChrome, launch } from '../../../src/browser.js'
import { main } from '../../../src/cli.js'

export const skip = !findChrome() && !process.env.CI ? 'No Chrome found. Install Chrome or set CHROME_PATH to run the browser tests.' : false
export const readJson = (...p) => JSON.parse(readFileSync(join(...p), 'utf8'))

export function harness() {
  const dirs = []
  let next = 0
  const h = {
    browsers: [],
    tempDir() { const d = mkdtempSync(join(tmpdir(), 'one-anything-test-')); dirs.push(d); return d },
    /** Start this file's Chrome; more than one when many checks run at once. */
    async start(count = 1) { h.browsers = await Promise.all(Array.from({ length: count }, () => launch())) },
    /** Run a CLI command against a folder, taking this file's Chromes in turn. */
    async call(dir, ...argv) {
      let out = ''
      const browser = h.browsers[next++ % h.browsers.length]
      const code = await main([...argv, '-C', dir], { out: (s) => (out += s), err: (s) => (out += s), browser })
      return { code, out }
    },
    /** A new folder holding this config. */
    folder(config) {
      const dir = h.tempDir()
      writeFileSync(join(dir, 'one-anything.json'), JSON.stringify(config))
      return dir
    },
    /** A copy of a recorded folder with its own config, so checks can run side by side. */
    copy(from, config) {
      const dir = h.folder(config)
      cpSync(join(from, 'recording'), join(dir, 'recording'), { recursive: true })
      return dir
    },
    async stop() {
      await Promise.all(h.browsers.map((b) => b.close()))
      for (const d of dirs) rmSync(d, { recursive: true, force: true })
    },
  }
  return h
}

export const BASE = { viewports: [{ width: 390, height: 844 }], schemes: ['light'], clock: '2026-01-15T09:00:00Z' }
