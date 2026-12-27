import { setTimeout as sleep } from 'node:timers/promises'

const KEY = '__oneAnythingQuietMs'
const QUIET = 300
const CONTROLS = ['button', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'combobox', 'listbox', 'slider', 'spinbutton', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem']

/** Runs before any page script: fixed clock, seeded Math.random, a DOM-quiet timer. */
export function initScript(clock, seed = 1) {
  return `(() => {
  const RealDate = Date, offset = ${Date.parse(clock)} - RealDate.now()
  class FixedDate extends RealDate {
    constructor(...a) { if (a.length) super(...a); else super(RealDate.now() + offset) }
    static now() { return RealDate.now() + offset }
  }
  globalThis.Date = new Proxy(FixedDate, { apply: () => new FixedDate().toString() })
  let s = ${seed >>> 0}
  Math.random = () => {
    s = (s + 0x6D2B79F5) | 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  let last = performance.now()
  new MutationObserver(() => { last = performance.now() }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
  Object.defineProperty(globalThis, '${KEY}', { value: () => performance.now() - last })
})()`
}

// Runs in the page. Returns plain data only.
function collect() {
  const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim()
  const skip = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'SELECT', 'TEXTAREA', 'svg'])
  const lines = []
  let line = ''
  const flush = () => { const t = clean(line); if (t) lines.push(t); line = '' }
  const walk = (parent) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === 3) { line += node.data; continue }
      if (node.nodeType !== 1 || skip.has(node.tagName) || node.getAttribute('aria-hidden') === 'true') continue
      const display = getComputedStyle(node).display
      if (display === 'contents') { walk(node); continue }
      if (!node.checkVisibility({ visibilityProperty: true })) continue
      if (node.tagName === 'BR') { flush(); continue }
      if (node.tagName === 'INPUT' && ['submit', 'button', 'reset'].includes(node.type)) line += ` ${node.value} `
      const block = !display.startsWith('inline')
      if (block) flush(); else if (display !== 'inline') line += ' '
      walk(node.shadowRoot ?? node)
      if (block) flush(); else if (display !== 'inline') line += ' '
    }
  }
  walk(document.body ?? document.documentElement)
  flush()
  const shown = (el) => el.checkVisibility({ visibilityProperty: true }) && !el.closest('[aria-hidden="true"]')
  const images = [...document.querySelectorAll('img, [role="img"]')].filter(shown).map((el) => {
    const alt = el.tagName === 'IMG' ? el.getAttribute('alt') : el.getAttribute('aria-label')
    return alt === null ? 'img (no alt)' : `img "${clean(alt)}"`
  })
  const canonical = document.querySelector('link[rel="canonical"]')?.href
  const root = document.documentElement
  return {
    lines,
    images,
    path: location.pathname + location.search + location.hash,
    title: clean(document.title),
    lang: root.lang,
    description: clean(document.querySelector('meta[name="description"]')?.content),
    canonical: canonical ? new URL(canonical).pathname + new URL(canonical).search : '',
    overflow: root.scrollWidth > root.clientWidth,
  }
}

async function evaluate(page, expression) {
  const r = await page.send('Runtime.evaluate', { expression, returnByValue: true })
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text)
  return r.result.value
}

const firstLine = (s) => String(s ?? '').split('\n')[0].trim()

/** Set up a fresh page: emulation, the init script, and listeners for status, errors and requests. */
export async function prepare(page, { clock, viewport, scheme, origin }) {
  const t = { inflight: new Set(), urls: new Map(), lastNet: Date.now(), status: null, loaded: true, errors: [], console: [], failed: new Set() }
  const local = (url) => { try { return new URL(url).origin === origin } catch { return false } }
  const pathOf = (url) => { const u = new URL(url); return u.pathname + u.search }
  page.on('Network.requestWillBeSent', (p) => {
    // "Other" is the browser's own fetching, such as the favicon.
    if (['EventSource', 'WebSocket', 'Other'].includes(p.type) || !/^https?:/.test(p.request.url)) return
    t.inflight.add(p.requestId)
    t.urls.set(p.requestId, p.request.url)
    t.lastNet = Date.now()
  })
  const done = (p) => { t.inflight.delete(p.requestId); t.lastNet = Date.now() }
  page.on('Network.loadingFinished', done)
  page.on('Network.loadingFailed', (p) => {
    done(p)
    const url = t.urls.get(p.requestId)
    if (!p.canceled && url && local(url)) t.failed.add(`failed ${pathOf(url)}`)
  })
  page.on('Network.responseReceived', (p) => {
    if (p.type === 'Document' && p.frameId === t.frameId) t.status = p.response.status
    else if (p.type !== 'Other' && p.response.status >= 400 && local(p.response.url)) t.failed.add(`${p.response.status} ${pathOf(p.response.url)}`)
  })
  page.on('Page.frameStartedLoading', (p) => { if (p.frameId === t.frameId) t.loaded = false })
  page.on('Page.frameStoppedLoading', (p) => { if (p.frameId === t.frameId) t.loaded = true })
  page.on('Runtime.exceptionThrown', (p) => t.errors.push(firstLine(p.exceptionDetails.exception?.description ?? p.exceptionDetails.text)))
  page.on('Runtime.consoleAPICalled', (p) => {
    if (p.type === 'error') t.console.push(firstLine(p.args.map((a) => a.value ?? a.description ?? '').join(' ')))
  })
  await Promise.all(['Page.enable', 'Network.enable', 'Runtime.enable', 'DOM.enable'].map((m) => page.send(m)))
  t.frameId = (await page.send('Page.getFrameTree')).frameTree.frame.id
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript(clock) })
  await page.send('Emulation.setDeviceMetricsOverride', { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false })
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }, { name: 'prefers-reduced-motion', value: 'reduce' }] })
  await page.send('Emulation.setTimezoneOverride', { timezoneId: 'UTC' })
  await page.send('Emulation.setLocaleOverride', { locale: 'en-US' })
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true })
  return t
}

/** Wait until loaded, no request in flight and no DOM change for 300 ms. False after `max` ms. */
export async function settle(page, t, max = 10_000) {
  const end = Date.now() + max
  while (Date.now() < end) {
    await sleep(50)
    if (!t.loaded || t.inflight.size || Date.now() - t.lastNet < QUIET) continue
    const quiet = await evaluate(page, `globalThis.${KEY}?.() ?? ${QUIET}`).catch(() => 0)
    if (quiet >= QUIET) return true
  }
  return false
}

/** Accessibility tree nodes in document order, without ignored ones. */
async function axNodes(page) {
  const { nodes } = await page.send('Accessibility.getFullAXTree')
  const byId = new Map(nodes.map((n) => [n.nodeId, n]))
  const out = []
  const stack = nodes.filter((n) => !n.parentId || !byId.has(n.parentId)).reverse()
  while (stack.length) {
    const n = stack.pop()
    if (!n.ignored) out.push(n)
    for (const id of [...(n.childIds ?? [])].reverse()) if (byId.has(id)) stack.push(byId.get(id))
  }
  const prop = (n, name) => n.properties?.find((p) => p.name === name)?.value?.value
  return out.map((n) => ({
    role: n.role?.value ?? '', name: String(n.name?.value ?? '').replace(/\s+/g, ' ').trim(), value: String(n.value?.value ?? ''),
    id: n.backendDOMNodeId, level: prop(n, 'level'), url: prop(n, 'url'), checked: prop(n, 'checked'),
    disabled: prop(n, 'disabled'), expanded: prop(n, 'expanded'), focused: prop(n, 'focused'),
  }))
}

/** What a flow step can act on: controls and links, or everything with the role the step names. */
export async function targets(page, role) {
  const nodes = (await axNodes(page)).map((n) => (n.role === 'StaticText' ? { ...n, role: 'text' } : n))
  return nodes.filter((n) => (role ? n.role === role : CONTROLS.includes(n.role) || n.role === 'link'))
}

async function isPassword(page, id) {
  try {
    const { node } = await page.send('DOM.describeNode', { backendNodeId: id })
    const attrs = node.attributes ?? []
    for (let i = 0; i < attrs.length; i += 2) if (attrs[i] === 'type' && attrs[i + 1].toLowerCase() === 'password') return true
  } catch {}
  return false
}

/** Everything compared for one screen, plus a PNG. Clears errors seen so far. */
export async function capture(page, t, origin) {
  const dom = await evaluate(page, `(${collect})()`)
  const ax = await axNodes(page)
  const strip = (s) => s.split(origin).join('')
  const named = (n) => `${n.role} "${n.name}"`
  const controls = []
  for (const n of ax.filter((n) => CONTROLS.includes(n.role))) {
    let value = n.value
    if (value && ['textbox', 'searchbox'].includes(n.role) && (await isPassword(page, n.id))) value = '(filled)'
    let text = named(n) + (value ? ` = "${value}"` : '')
    if (n.checked !== undefined) text += n.checked === 'true' || n.checked === true ? ' checked' : n.checked === 'mixed' ? ' mixed' : ' not checked'
    if (n.disabled) text += ' disabled'
    if (n.expanded !== undefined) text += n.expanded ? ' expanded' : ' collapsed'
    controls.push(text)
  }
  const focused = ax.find((n) => n.focused && n.role !== 'RootWebArea')
  const { data } = await page.send('Page.captureScreenshot', { format: 'png' })
  const taken = { errors: [...new Set(t.errors.map(strip))], console: [...new Set(t.console.map(strip))], requests: [...t.failed].sort() }
  t.errors.length = 0
  t.console.length = 0
  t.failed.clear()
  return {
    capture: {
      status: t.status === null ? '' : String(t.status),
      path: dom.path, title: dom.title, lang: dom.lang, description: dom.description, canonical: dom.canonical,
      text: dom.lines,
      headings: ax.filter((n) => n.role === 'heading').map((n) => `h${n.level ?? '?'} "${n.name}"`),
      links: ax.filter((n) => n.role === 'link').map((n) => `"${n.name}" → ${n.url ? strip(String(n.url)) || '/' : '(no href)'}`),
      controls,
      images: dom.images,
      dialogs: ax.filter((n) => n.role === 'dialog' || n.role === 'alertdialog').map(named),
      ...taken,
      overflow: dom.overflow ? 'yes' : 'no',
      focus: focused ? named(focused) : '',
    },
    png: Buffer.from(data, 'base64'),
  }
}
