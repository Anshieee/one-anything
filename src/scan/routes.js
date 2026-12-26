// Maps file routes to One's routing conventions (routing.md, routing-layouts.md,
// routing-api-routes.md, routing-middlewares.md, render-modes.md).

const PLATFORM = /\.(ios|android|web|native|macos|linux)$/
const MODE = /\+(ssr|ssg|spa|api)$/
const NOT_COVERED = "not covered in One's docs"

const splitExt = (name) => {
  const m = name.match(/^(.*?)(\.[cm]?[jt]sx?)$/)
  return m ? [m[1], m[2]] : [name, '']
}

/** The URL a One route file serves, e.g. "notes/[id]+ssr.tsx" -> "/notes/[id]". */
export function oneUrl(relPath) {
  const parts = relPath.split('/')
  let [base] = splitExt(parts.pop())
  base = base.replace(PLATFORM, '').replace(MODE, '')
  const segs = parts.filter((s) => !/^\(.*\)$/.test(s)).map((s) => s.replace(MODE, ''))
  if (base !== 'index') segs.push(base)
  return `/${segs.join('/')}`
}

/** The role of a One route file. */
export function oneRole(relPath) {
  const parts = relPath.split('/')
  const [base] = splitExt(parts.pop())
  const name = base.replace(PLATFORM, '')
  if (/^_layout(\+(ssr|ssg|spa))?$/.test(name)) return 'layout'
  if (name === '_middleware') return 'middleware'
  if (name === '+not-found') return 'not-found'
  if (name === '+html') return 'document'
  if (name.startsWith('_')) return 'special'
  if (name.endsWith('+api') || parts.some((p) => p.endsWith('+api'))) return 'api'
  return 'page'
}

const route = (source, one, extra = {}) => ({
  source,
  one: one && `routes/${one}`,
  url: one && ['page', 'api'].includes(oneRole(one)) ? oneUrl(one) : null,
  role: one ? oneRole(one) : extra.role ?? 'unknown',
  ...extra,
})

// --- Expo Router and One v2: same file conventions as One, under app/ ---
function mapOneStyle(dir, rel) {
  const [base, ext] = splitExt(rel.split('/').pop())
  const folder = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : ''
  if (base === '+middleware') {
    return route(`${dir}/${rel}`, `${folder}_middleware${ext}`, { note: 'Expo +middleware becomes One _middleware (routing-middlewares.md)' })
  }
  if (base.startsWith('+') && !['+html', '+not-found'].includes(base.replace(PLATFORM, ''))) {
    return route(`${dir}/${rel}`, null, { role: 'special', needsPerson: `${base} is ${NOT_COVERED}` })
  }
  return route(`${dir}/${rel}`, rel)
}

// --- Next.js app router ---
const NEXT_UNCOVERED = new Set(['loading', 'error', 'global-error', 'template', 'default', 'opengraph-image', 'twitter-image', 'icon', 'apple-icon', 'sitemap', 'robots', 'manifest'])

function segmentProblem(seg) {
  if (seg.startsWith('@')) return `parallel route slot "${seg}" is ${NOT_COVERED}`
  if (/^\((\.{1,3}|\.\.\)\(\.\.)\)/.test(seg)) return `intercepting route "${seg}" is ${NOT_COVERED}`
  if (/^\[\[\.\.\..+\]\]$/.test(seg)) return `optional catch-all "${seg}" is ${NOT_COVERED} for file routes`
  return null
}

function mapNextApp(dir, rel) {
  const parts = rel.split('/')
  const [base, ext] = splitExt(parts.pop())
  if (parts.some((p) => p.startsWith('_'))) return null // private folder: not a route in Next.js
  const kinds = { page: 1, layout: 1, route: 1, 'not-found': 1 }
  if (!kinds[base] && !NEXT_UNCOVERED.has(base)) return null // colocated file, not a route
  const source = `${dir}/${rel}`
  const problem = parts.map(segmentProblem).find(Boolean)
  const folder = parts.length ? `${parts.join('/')}/` : ''
  if (NEXT_UNCOVERED.has(base)) return route(source, null, { role: base, needsPerson: `Next.js ${base} file is ${NOT_COVERED}` })
  let one
  let note
  if (base === 'page') one = `${folder}index${ext}`
  else if (base === 'not-found') one = `${folder}+not-found${ext}`
  else if (base === 'route') one = parts.length ? `${parts.join('/')}+api${ext}` : `index+api${ext}`
  else if (!parts.length) {
    one = `_layout.web${ext}`
    note = 'Root layout renders <html>: One puts the document shell in _layout.web.tsx (routing-layouts.md)'
  } else one = `${folder}_layout${ext}`
  return route(source, one, { ...(note && { note }), ...(problem && { needsPerson: problem }) })
}

// --- Next.js pages router ---
function mapNextPages(dir, rel, info) {
  const parts = rel.split('/')
  const [base, ext] = splitExt(parts.pop())
  const source = `${dir}/${rel}`
  const folder = parts.length ? `${parts.join('/')}/` : ''
  if (!parts.length && base === '_app') return route(source, `_layout${ext}`, { note: '_app wraps every page: a root _layout.tsx with <Slot /> (routing-layouts.md)' })
  if (!parts.length && base === '_document') return route(source, `+html${ext}`, { note: 'A web root shell: +html.tsx or _layout.web.tsx (routing.md)' })
  if (!parts.length && base === '404') return route(source, `+not-found${ext}`)
  if (!parts.length && ['500', '_error'].includes(base)) return route(source, null, { role: 'error', needsPerson: `pages/${base} is ${NOT_COVERED}` })
  const problem = [...parts, base].map(segmentProblem).find(Boolean)
  if (parts[0] === 'api') {
    const note = "Next.js handlers take (req, res); One's take a Web Request and return a Response (routing-api-routes.md)"
    return route(source, `${folder}${base}+api${ext}`, { note, ...(problem && { needsPerson: problem }) })
  }
  const ids = info?.ids ?? new Set()
  let mode = ''
  let note
  if (ids.has('getServerSideProps')) { mode = '+ssr'; note = 'Move getServerSideProps into an exported loader (routing.md#loaders)' }
  else if (ids.has('getStaticProps')) {
    mode = '+ssg'
    note = `Move getStaticProps into an exported loader${ids.has('getStaticPaths') ? '; getStaticPaths becomes generateStaticParams' : ''} (render-modes.md)`
  }
  return route(source, `${folder}${base}${mode}${ext}`, { ...(note && { note }), ...(problem && { needsPerson: problem }) })
}

const firstRoot = (files, dirs) => dirs.find((d) => files.some((f) => f.startsWith(`${d}/`)))
const under = (files, dir) => files.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1))

/** Routes for a detected source kind. Returns { dirs, note, routes, conflicts }. */
export function mapRoutes(kind, files, infos) {
  const routes = []
  const dirs = []
  let note = null
  const add = (dir, mapper) => {
    dirs.push(dir)
    for (const rel of under(files, dir)) {
      const r = mapper(dir, rel, infos.get(`${dir}/${rel}`))
      if (r) routes.push(r)
    }
  }
  if (kind === 'expo-router' || kind === 'one-v2') {
    const dir = firstRoot(files, ['app', 'src/app'])
    if (dir) add(dir, mapOneStyle)
    note = "One reads routes/ by default; it also finds app/ when routesDirectory is not set (routing.md)."
  } else if (kind === 'one-v3') {
    if (files.some((f) => /^(src\/)?routes\.[cm]?[jt]s$/.test(f))) note = 'routes.ts declares the routes in code; only file routes are listed.'
    const dir = firstRoot(files, ['routes', 'src/routes', 'app'])
    if (dir) add(dir, (d, rel) => ({ source: `${d}/${rel}`, one: `${d}/${rel}`, url: ['page', 'api'].includes(oneRole(rel)) ? oneUrl(rel) : null, role: oneRole(rel) }))
  } else if (kind === 'next-app' || kind === 'next-pages') {
    const app = firstRoot(files, ['app', 'src/app'])
    const pages = firstRoot(files, ['pages', 'src/pages'])
    if (app) add(app, mapNextApp)
    if (pages) add(pages, mapNextPages)
    // Next.js 16 renamed middleware.ts to proxy.ts.
    for (const mw of files.filter((f) => /^(src\/)?(middleware|proxy)\.[jt]s$/.test(f))) {
      const renamed = /proxy\.[jt]s$/.test(mw) ? 'proxy.ts is Next.js 16\'s name for middleware. ' : ''
      routes.push(route(mw, `_middleware${mw.match(/\.[jt]s$/)[0]}`, { note: `${renamed}Next.js config.matcher has no One equivalent in the docs; _middleware runs for every request below its folder` }))
    }
  } else {
    note = kind === 'unknown' ? null : 'Routes are declared in code here; scan reads file routes only.'
  }

  // Two sources that serve the same URL on the same platform need a person to pick one.
  const conflicts = []
  const byKey = new Map()
  for (const r of routes) {
    if (!r.url) continue
    const platform = (splitExt(r.one.split('/').pop())[0].match(PLATFORM) ?? [''])[0]
    const key = `${r.role} ${r.url} ${platform}`
    if (byKey.has(key)) {
      const other = byKey.get(key)
      conflicts.push({ url: r.url, sources: [other.source, r.source] })
      for (const x of [other, r]) x.needsPerson ??= `same URL ${r.url} as another file`
    } else byKey.set(key, r)
  }
  return { dirs, note, routes, conflicts }
}
