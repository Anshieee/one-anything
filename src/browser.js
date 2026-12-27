import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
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

// Every running Chrome, so an exit, Ctrl-C or a closed terminal never leaves one behind.
const live = new Set()
let hooked = false
function hook() {
  if (hooked) return
  hooked = true
  const killAll = () => { for (const browser of live) browser.killSync() }
  process.on('exit', killAll)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => { killAll(); process.exit(130) })
}

const PREFIX = 'one-anything-chrome-'
const OWNER = 'one-anything-owner'

// A run that was killed hard could not delete its profile. Its owner is gone, so this one does it.
function removeDeadProfiles() {
  let names = []
  try { names = readdirSync(tmpdir()).filter((n) => n.startsWith(PREFIX)) } catch { return }
  for (const name of names) {
    const dir = join(tmpdir(), name)
    let owner
    try { owner = Number(readFileSync(join(dir, OWNER), 'utf8')) } catch { continue }
    if (!Number.isInteger(owner) || owner <= 0) continue
    try { process.kill(owner, 0); continue } catch (e) { if (e.code !== 'ESRCH') continue }
    try { rmSync(dir, { recursive: true, force: true }) } catch {}
  }
}

// CDP over --remote-debugging-pipe: Chrome reads fd 3 and writes fd 4, one JSON message per NUL.
// When this process dies the pipe closes, and Chrome exits on its own.
function connect(proc) {
  const pending = new Map()
  const sessions = new Map()
  let last = 0
  let open = true
  let buffer = ''
  const [, , , input, output] = proc.stdio
  const fail = () => {
    open = false
    for (const p of pending.values()) { clearTimeout(p.timer); p.rej(new Error(`Chrome closed during ${p.method}`)) }
    pending.clear()
  }
  output.setEncoding('utf8')
  output.on('data', (chunk) => {
    const parts = (buffer + chunk).split('\0')
    buffer = parts.pop()
    for (const part of parts) {
      const msg = JSON.parse(part)
      if (msg.id) {
        const p = pending.get(msg.id)
        if (!p) continue
        pending.delete(msg.id)
        clearTimeout(p.timer)
        if (msg.error) p.rej(new Error(`${p.method}: ${msg.error.message}`))
        else p.res(msg.result)
      } else if (msg.sessionId) sessions.get(msg.sessionId)?.(msg.method, msg.params)
    }
  })
  output.on('close', fail)
  output.on('error', fail)
  input.on('error', fail)
  return {
    send(method, params = {}, sessionId) {
      return new Promise((res, rej) => {
        if (!open) return rej(new Error(`Chrome closed before ${method}`))
        const id = ++last
        const timer = setTimeout(() => { pending.delete(id); rej(new Error(`Chrome did not answer ${method} within 30 s`)) }, 30_000).unref()
        pending.set(id, { res, rej, method, timer })
        input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`)
      })
    },
    listen: (sessionId, fn) => sessions.set(sessionId, fn),
    forget: (sessionId) => sessions.delete(sessionId),
    close() { open = false; input.destroy(); output.destroy() },
  }
}

async function started(conn, proc, log) {
  const exit = new Promise((_, reject) => {
    proc.once('exit', () => reject(new Error(`Chrome stopped while starting:\n${log()}`)))
    proc.once('error', (e) => reject(new UsageError(`Could not start ${proc.spawnfile}: ${e.message}. Set CHROME_PATH to a working Chrome.`)))
  })
  exit.catch(() => {})
  const { product } = await Promise.race([conn.send('Browser.getVersion'), exit])
  return product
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
  removeDeadProfiles()
  const profile = mkdtempSync(join(tmpdir(), PREFIX))
  writeFileSync(join(profile, OWNER), String(process.pid))
  const args = [
    '--headless=new', `--user-data-dir=${profile}`, '--remote-debugging-pipe', '--no-first-run',
    '--no-default-browser-check', '--disable-extensions', '--disable-sync', '--disable-background-networking',
    '--disable-component-update', '--disable-default-apps', '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--mute-audio',
    // No spare renderer: every page gets a fresh context anyway, and the spare costs a quarter of the CPU.
    '--disable-features=Translate,MediaRouter,OptimizationHints,SpareRendererForSitePerProcess,WebUIOmniboxPopup', '--hide-scrollbars', '--force-color-profile=srgb',
    '--password-store=basic', '--use-mock-keychain', '--lang=en-US', '--accept-lang=en-US',
    '--disable-component-extensions-with-background-pages', 'about:blank',
  ]
  if (process.platform === 'linux' && process.env.CI) args.push('--no-sandbox')
  // Its own process group, so killing the group also stops Chrome's helper processes.
  const group = process.platform !== 'win32'
  const proc = spawn(chromePath, args, { stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'], detached: group })
  let log = ''
  proc.stderr.on('data', (chunk) => { log = (log + chunk).slice(-2000) })
  proc.on('error', () => {}) // reported by started()
  const conn = connect(proc)
  const kill = () => {
    try { if (group && proc.pid) process.kill(-proc.pid, 'SIGKILL'); else proc.kill('SIGKILL') } catch {}
    conn.close()
    proc.stderr.destroy()
  }
  let closed = false
  const browser = {
    pid: proc.pid,
    profile,
    version: '',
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
        browser: browser.version,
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
    browser.version = await started(conn, proc, () => log)
    return browser
  } catch (error) {
    await browser.close()
    throw error
  }
}
