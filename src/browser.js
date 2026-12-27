import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { UsageError } from './cli.js'

function places(env, platform) {
  if (platform === 'darwin') {
    return ['Google Chrome', 'Chromium', 'Microsoft Edge', 'Google Chrome Canary'].map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`)
  }
  if (platform === 'win32') {
    const roots = [env.LOCALAPPDATA, env.PROGRAMFILES, env['PROGRAMFILES(X86)']].filter(Boolean)
    return roots.flatMap((root) => [join(root, 'Google/Chrome/Application/chrome.exe'), join(root, 'Chromium/Application/chrome.exe'), join(root, 'Microsoft/Edge/Application/msedge.exe')])
  }
  return ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'].flatMap((name) => [`/usr/bin/${name}`, `/usr/local/bin/${name}`])
    .concat(['/snap/bin/chromium', '/opt/google/chrome/chrome'])
}

/** The Chrome, Chromium or Edge to use, or null. CHROME_PATH wins. */
export function findChrome(env = process.env, platform = process.platform) {
  if (env.CHROME_PATH) return existsSync(env.CHROME_PATH) ? env.CHROME_PATH : null
  return places(env, platform).find((path) => existsSync(path)) ?? null
}

// Every running Chrome, so an exit or Ctrl-C never leaves one behind.
const live = new Set()
let hooked = false
function hook() {
  if (hooked) return
  hooked = true
  const killAll = () => { for (const browser of live) browser.killSync() }
  process.on('exit', killAll)
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { killAll(); process.exit(130) })
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url)
    const pending = new Map()
    const sessions = new Map()
    let last = 0
    const conn = {
      send(method, params = {}, sessionId) {
        return new Promise((res, rej) => {
          if (ws.readyState !== WebSocket.OPEN) return rej(new Error(`Chrome closed before ${method}`))
          const id = ++last
          const timer = setTimeout(() => { pending.delete(id); rej(new Error(`Chrome did not answer ${method} within 30 s`)) }, 30_000).unref()
          pending.set(id, { res, rej, method, timer })
          ws.send(JSON.stringify({ id, method, params, sessionId }))
        })
      },
      listen: (sessionId, fn) => sessions.set(sessionId, fn),
      forget: (sessionId) => sessions.delete(sessionId),
      close: () => ws.close(),
    }
    ws.onopen = () => resolve(conn)
    ws.onerror = () => reject(new Error(`Could not connect to Chrome at ${url}`))
    ws.onclose = () => {
      for (const p of pending.values()) { clearTimeout(p.timer); p.rej(new Error(`Chrome closed during ${p.method}`)) }
      pending.clear()
    }
    ws.onmessage = (event) => {
      const msg = JSON.parse(event.data)
      if (msg.id) {
        const p = pending.get(msg.id)
        if (!p) return
        pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.rej(new Error(`${p.method}: ${msg.error.message}`))
        else p.res(msg.result)
      } else if (msg.sessionId) sessions.get(msg.sessionId)?.(msg.method, msg.params)
    }
  })
}

async function devtoolsUrl(profile, proc, log) {
  const file = join(profile, 'DevToolsActivePort')
  for (let waited = 0; waited < 20_000; waited += 50) {
    if (proc.failed) throw new UsageError(`Could not start ${proc.spawnfile}: ${proc.failed.message}. Set CHROME_PATH to a working Chrome.`)
    if (proc.exitCode !== null || proc.signalCode) throw new Error(`Chrome stopped while starting:\n${log()}`)
    const [port, path] = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
    if (port && path) return `ws://127.0.0.1:${port.trim()}${path.trim()}`
    await sleep(50)
  }
  throw new Error(`Chrome did not open its debugging port within 20 s:\n${log()}`)
}

function exited(proc, ms) {
  if (proc.exitCode !== null || proc.signalCode) return Promise.resolve(true)
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), ms)
    proc.once('exit', () => { clearTimeout(timer); resolve(true) })
  })
}

/**
 * Start headless Chrome with a fresh profile. close() always stops it and deletes the profile.
 * newPage() opens a tab in its own browser context, so pages never share storage.
 */
export async function launch({ chromePath = findChrome() } = {}) {
  if (!chromePath) {
    throw new UsageError(process.env.CHROME_PATH
      ? `CHROME_PATH is set to ${process.env.CHROME_PATH}, which does not exist.`
      : 'No Chrome, Chromium or Edge found. Install one, or set CHROME_PATH to its program file.')
  }
  const profile = mkdtempSync(join(tmpdir(), 'one-anything-chrome-'))
  const args = [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-port=0', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--disable-component-update', '--disable-default-apps', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--mute-audio',
    '--disable-features=Translate,MediaRouter,OptimizationHints', '--hide-scrollbars', '--force-color-profile=srgb',
    '--password-store=basic', '--use-mock-keychain', '--lang=en-US', '--accept-lang=en-US', 'about:blank',
  ]
  if (process.platform === 'linux' && process.env.CI) args.push('--no-sandbox')
  // Its own process group, so killing the group also stops Chrome's helper processes.
  const group = process.platform !== 'win32'
  const proc = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe'], detached: group })
  let log = ''
  proc.stderr.on('data', (chunk) => { log = (log + chunk).slice(-2000) })
  proc.on('error', (error) => { proc.failed = error })
  const kill = () => {
    try { if (group && proc.pid) process.kill(-proc.pid, 'SIGKILL'); else proc.kill('SIGKILL') } catch {}
    proc.stderr.destroy()
  }
  let conn = null
  let closed = false
  const browser = {
    pid: proc.pid,
    profile,
    killSync() {
      live.delete(browser)
      kill()
      try { rmSync(profile, { recursive: true, force: true }) } catch {}
    },
    async close() {
      if (closed) return
      closed = true
      live.delete(browser)
      // The profile is thrown away, so there is nothing to shut down gracefully.
      conn?.close()
      kill()
      await exited(proc, 5000)
      await rm(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
    },
    async newPage() {
      const { browserContextId } = await conn.send('Target.createBrowserContext', { disposeOnDetach: true })
      const { targetId } = await conn.send('Target.createTarget', { url: 'about:blank', browserContextId })
      const { sessionId } = await conn.send('Target.attachToTarget', { targetId, flatten: true })
      const listeners = new Map()
      conn.listen(sessionId, (method, params) => { for (const fn of listeners.get(method) ?? []) fn(params) })
      return {
        send: (method, params) => conn.send(method, params, sessionId),
        on(method, fn) { listeners.set(method, [...(listeners.get(method) ?? []), fn]) },
        async close() {
          conn.forget(sessionId)
          await conn.send('Target.disposeBrowserContext', { browserContextId }).catch(() => {})
        },
      }
    },
  }
  live.add(browser)
  hook()
  try {
    conn = await connect(await devtoolsUrl(profile, proc, () => log))
    return browser
  } catch (error) {
    await browser.close()
    throw error
  }
}
