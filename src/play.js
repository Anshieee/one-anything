import { setTimeout as sleep } from 'node:timers/promises'
import { UsageError } from './cli.js'
import { parseStep } from './config.js'
import { capture, prepare, settle, targets } from './capture.js'

const CLICKS = { hover: 0, click: 1, 'double-click': 2 }
const TYPEABLE = ['textbox', 'searchbox', 'combobox', 'spinbutton']
const KEYS = {
  Enter: [13, 'Enter', '\r'], Tab: [9, 'Tab'], Escape: [27, 'Escape'], Backspace: [8, 'Backspace'], Delete: [46, 'Delete'],
  Space: [32, 'Space', ' ', ' '], ArrowUp: [38, 'ArrowUp'], ArrowDown: [40, 'ArrowDown'], ArrowLeft: [37, 'ArrowLeft'],
  ArrowRight: [39, 'ArrowRight'], Home: [36, 'Home'], End: [35, 'End'], PageUp: [33, 'PageUp'], PageDown: [34, 'PageDown'],
}

export const size = (v) => `${v.width}x${v.height}`

/** Every route and flow, at every viewport and scheme. --only keeps one route or flow. */
export function plan(config, only) {
  const sources = [
    ...config.routes.map((route) => ({ source: route, kind: 'route', steps: [parseStep(`open ${route}`)] })),
    ...Object.entries(config.flows).map(([name, steps]) => ({ source: name, kind: 'flow', steps: steps.map(parseStep) })),
  ]
  const picked = only === undefined ? sources : sources.filter((s) => s.source === only)
  if (!picked.length) throw new UsageError(`--only ${JSON.stringify(only)} is not a route or flow in one-anything.json. Choose one of: ${sources.map((s) => s.source).join(', ')}`)
  return picked.flatMap((s) => config.viewports.flatMap((viewport) => config.schemes.map((scheme) => ({ ...s, viewport, scheme }))))
}

async function find(page, target, kind) {
  const nodes = await targets(page, target.role)
  const fits = (n) => (target.role ? n.role === target.role : kind !== 'type' || TYPEABLE.includes(n.role))
  let hits = nodes.filter((n) => fits(n) && n.name === target.name)
  if (!hits.length) hits = nodes.filter((n) => fits(n) && n.name.toLowerCase() === target.name.toLowerCase())
  if (hits.length === 1 && hits[0].id) return hits[0].id
  const names = [...new Set(nodes.filter(fits).map((n) => `${n.role} "${n.name}"`))].slice(0, 30)
  const what = `${target.role ?? (kind === 'type' ? 'field' : 'control')} named "${target.name}"`
  throw new Error(`${hits.length ? 'More than one' : 'No'} ${what}. On screen: ${names.join(', ') || 'none'}`)
}

async function act(page, t, step, base) {
  if (step.kind === 'open') {
    t.loaded = false
    const r = await page.send('Page.navigate', { url: new URL(step.path, base).href })
    if (r.errorText) { t.loaded = true; throw new Error(`Could not open ${step.path}: ${r.errorText}`) }
  } else if (step.kind in CLICKS) {
    const backendNodeId = await find(page, step.target, 'click')
    await page.send('DOM.scrollIntoViewIfNeeded', { backendNodeId })
    const { quads } = await page.send('DOM.getContentQuads', { backendNodeId })
    if (!quads.length) throw new Error(`"${step.target.name}" has no size on screen, so the pointer cannot reach it`)
    const q = quads[0]
    const at = { x: (q[0] + q[2] + q[4] + q[6]) / 4, y: (q[1] + q[3] + q[5] + q[7]) / 4 }
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at })
    for (let clickCount = 1; clickCount <= CLICKS[step.kind]; clickCount++) {
      await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', buttons: 1, clickCount })
      await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', buttons: 0, clickCount })
    }
  } else if (step.kind === 'type') {
    await page.send('DOM.focus', { backendNodeId: await find(page, step.target, 'type') })
    await page.send('Input.insertText', { text: step.value })
  } else if (step.kind === 'press') {
    const [code, name, text, key] = KEYS[step.key] ?? [step.key.toUpperCase().charCodeAt(0), '', step.key]
    const base = { windowsVirtualKeyCode: code, key: key ?? (name || step.key), code: name }
    await page.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...base })
    await page.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  } else if (step.kind === 'wait') {
    await sleep(step.ms)
  }
}

async function runJob(browser, job, base, clock) {
  const page = await browser.newPage()
  const origin = new URL(base).origin
  const screens = []
  try {
    const t = await prepare(page, { clock, viewport: job.viewport, scheme: job.scheme, origin })
    for (const [i, step] of job.steps.entries()) {
      let error = ''
      try { await act(page, t, step, base) } catch (e) { error = e.message }
      const settled = await settle(page, t)
      let shot
      try { shot = await capture(page, t, origin) } catch (e) { shot = { capture: {}, png: null }; error ||= `Could not capture the screen: ${e.message}` }
      Object.assign(shot.capture, { step: error, settled: settled ? 'yes' : 'no' })
      const where = job.kind === 'route' ? job.source : `${job.source} › ${i + 1}. ${step.text}`
      screens.push({ source: job.source, where, viewport: size(job.viewport), scheme: job.scheme, ...shot })
      if (error) break
    }
  } finally {
    await page.close()
  }
  return screens
}

/** Play the plan against one app. Each route or flow runs in its own browser context. */
export async function play(browser, config, base, { only, concurrency = 4 } = {}) {
  const jobs = plan(config, only)
  const results = new Array(jobs.length)
  let next = 0
  const worker = async () => {
    while (next < jobs.length) {
      const i = next++
      results[i] = await runJob(browser, jobs[i], base, config.clock)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, jobs.length) }, worker))
  return results.flat()
}
