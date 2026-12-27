// Tiny web apps for the tests: the original, an honest port with different markup,
// and the port with ONE planted fault. Each fault maps to the `what` that must catch it.
import { createServer } from 'node:http'
import { more, upgrade } from './more.js'

export { MORE, MORE_FAULTS, part } from './more.js'

export const FAULTS = {
  'wrong title': 'title',
  'missing line': 'text',
  'swapped lines': 'text',
  'wrong link': 'links',
  'status 200 instead of 404': 'status',
  'missing redirect': 'path',
  'unlabeled button': 'controls',
  'disabled control': 'controls',
  'uncaught error': 'errors',
  'button does nothing': 'text',
  'wrong value after typing': 'controls',
  'horizontal overflow at 390px': 'overflow',
}

const doc = (title, body, origin, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>${title}</title>
<meta name="description" content="A small todo list"><link rel="canonical" href="${origin}/">${extra}</head>
<body>${body}</body></html>`

function nav(port, fault) {
  const about = fault === 'wrong link' ? '/about-us' : '/about'
  return port
    ? `<div role="navigation"><a href="/"><span>Home</span></a> <a href="${about}"><span>About</span></a></div>`
    : `<nav><a href="/">Home</a> <a href="${about}">About</a></nav>`
}

function home(port, fault, origin) {
  const add = fault === 'unlabeled button' ? '<svg width="12" height="12" aria-hidden="true"><path d="M0 6h12M6 0v12" stroke="black"/></svg>' : 'Add'
  const disabled = fault === 'disabled control'
  const form = port
    ? `<div><span id="l">New todo</span> <input id="t" aria-labelledby="l"> <div role="button" tabindex="0" id="add" style="display:inline-block;padding:2px 6px;border:1px solid"${disabled ? ' aria-disabled="true"' : ''}>${add}</div></div>`
    : `<form id="f"><label for="t">New todo</label> <input id="t"> <button id="add"${disabled ? ' disabled' : ''}>${add}</button></form>`
  const list = port ? '<div id="list"></div>' : '<ul id="list"></ul>'
  const item = port ? 'div' : 'li'
  const script = `<script>
const input = document.getElementById('t'), list = document.getElementById('list'), empty = document.getElementById('empty')
const items = []
const render = () => { list.innerHTML = ''; for (const text of items) { const el = document.createElement('${item}'); el.textContent = text; list.append(el) }; empty.textContent = items.length ? '' : 'No todos yet' }
fetch('/api/todos').then((r) => r.json()).then((got) => { items.push(...got); render() })
const add = () => { ${fault === 'button does nothing' || disabled ? '' : "if (input.value) { items.push(input.value); input.value = ''; render() }"} }
${port ? "document.getElementById('add').addEventListener('click', add)" : "document.getElementById('f').addEventListener('submit', (e) => { e.preventDefault(); add() })"}
${fault === 'wrong value after typing' ? "input.addEventListener('input', () => { input.value = input.value.toUpperCase() })" : ''}
${fault === 'uncaught error' ? "setTimeout(() => { throw new Error('boom') })" : ''}
</script>`
  const wide = fault === 'horizontal overflow at 390px' ? '<div style="width:600px;height:1px"></div>' : ''
  const heading = port ? '<div role="heading" aria-level="1" style="font-size:2em">Todos</div>' : '<h1>Todos</h1>'
  const main = port ? `<div role="main">${heading}${form}${list}<div id="empty">Loading</div>${wide}</div>` : `<main>${heading}${form}${list}<p id="empty">Loading</p>${wide}</main>`
  return doc('Todos', nav(port, fault) + main + script, origin)
}

function about(port, fault, origin) {
  let lines = ['We make small lists.', 'Lists help you remember.']
  if (fault === 'missing line') lines = lines.slice(0, 1)
  if (fault === 'swapped lines') lines = [...lines].reverse()
  const body = port
    ? `<div role="main"><div role="heading" aria-level="1">About us</div>${lines.map((l) => `<div><span>${l}</span></div>`).join('')}<div><a href="/">Back home</a></div></div>`
    : `<main><h1>About us</h1>${lines.map((l) => `<p>${l}</p>`).join('')}<p><a href="/">Back home</a></p></main>`
  return doc(fault === 'wrong title' ? 'About' : 'About us', nav(port, fault) + body, origin)
}

/** Start one app. kind: 'original' or 'port'; fault: a key of FAULTS (port only). */
export function serve(kind, fault = null) {
  const port = kind === 'port'
  // The port's counter starts elsewhere, so the unstable line differs from the recording too.
  let visits = port ? 7 : 0
  const state = { once: 0, flip: 0 }
  const server = createServer((req, res) => {
    const origin = `http://${req.headers.host}`
    const path = new URL(req.url, origin).pathname
    const send = (status, body, type = 'text/html') => { res.writeHead(status, { 'content-type': `${type}; charset=utf-8` }); res.end(body) }
    if (more(path, { port, fault, origin, res, state })) return
    if (path === '/') return send(200, home(port, fault, origin))
    if (path === '/about') return send(200, about(port, fault, origin))
    if (path === '/old') {
      if (fault === 'missing redirect') return send(200, about(port, fault, origin))
      res.writeHead(301, { location: '/about' })
      return res.end()
    }
    if (path === '/api/todos') return setTimeout(() => send(200, '[]', 'application/json'), 150)
    if (path === '/login') return send(200, doc('Sign in', '<label for="p">Password</label> <input id="p" type="password" value="hunter2">', origin))
    if (path === '/live') {
      const price = fault === 'price changed' ? 99 : 10
      return send(200, doc('Live', `<p>Served ${++visits} times</p><p>Terms apply</p><p>Price: ${price} USD</p>`, origin))
    }
    const notFound = doc('Not found', `${nav(port, fault)}<h1>Page not found</h1><p><a href="/">Back home</a></p>`, origin)
    return send(fault === 'status 200 instead of 404' ? 200 : 404, notFound)
  })
  const sockets = new Set()
  server.on('upgrade', (req, socket) => { sockets.add(socket); upgrade(req, socket, fault) })
  const close = () => new Promise((r) => { for (const s of sockets) s.destroy(); server.closeAllConnections(); server.close(r) })
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ url: `http://127.0.0.1:${server.address().port}`, close })
  }))
}
