// Decides what counts as different. Pure: no browser, no files.
// Do not loosen this to make a port pass; plant a test fault instead.

/** Fields compared one value against one value. */
export const SINGLE = ['status', 'path', 'step', 'title', 'lang', 'description', 'canonical', 'overflow', 'focus', 'settled']
/** Fields compared as ordered lists, line by line. */
export const LISTS = ['text', 'headings', 'links', 'controls', 'images', 'dialogs', 'errors', 'console', 'requests']
export const FIELDS = [...SINGLE.slice(0, 3), ...LISTS, ...SINGLE.slice(3)]

export const screenKey = (s) => `${s.where}\n${s.viewport}\n${s.scheme}`

/**
 * Line diff through a longest common subsequence, so one missing line is one difference.
 * Returns [was, now] pairs; a removed line has now null, an added line has was null.
 */
export function diffLists(a, b) {
  let start = 0
  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++
  const x = a.slice(start, a.length - end)
  const y = b.slice(start, b.length - end)
  const n = x.length
  const m = y.length
  const out = []
  let gone = []
  let added = []
  const flush = () => {
    for (let k = 0; k < Math.max(gone.length, added.length); k++) out.push([gone[k] ?? null, added[k] ?? null])
    gone = []
    added = []
  }
  if (n * m > 4_000_000) {
    gone = x
    added = y
    flush()
    return out
  }
  const lcs = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1])
  }
  let i = 0
  let j = 0
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { flush(); i++; j++ } else if (j >= m || (i < n && lcs[i + 1][j] >= lcs[i][j + 1])) gone.push(x[i++])
    else added.push(y[j++])
  }
  flush()
  return out
}

// Only the place may be "*", every screen. What changed must always be written out in full.
const matches = (entry, d) => (entry.where === '*' || entry.where === d.where) && entry.what === d.what && entry.was === d.was && entry.now === d.now

/**
 * Compare two lists of captured screens. Returns every difference as
 * {where, viewport, scheme, what, was, now}; an accepted one also has `accepted` (the reason).
 * Fields listed in `unstable` ({where, viewport, scheme, what}) are not judged.
 */
export function compare(original, port, { accept = [], unstable = [] } = {}) {
  const skip = new Set(unstable.map((u) => `${screenKey(u)}\n${u.what}`))
  const ported = new Map(port.map((s) => [screenKey(s), s]))
  const out = []
  for (const a of original) {
    const at = { where: a.where, viewport: a.viewport, scheme: a.scheme }
    const b = ported.get(screenKey(a))
    if (!b) {
      if (!skip.has(`${screenKey(a)}\nscreen`)) out.push({ ...at, what: 'screen', was: 'captured', now: null })
      continue
    }
    for (const what of FIELDS) {
      if (skip.has(`${screenKey(a)}\n${what}`)) continue
      const x = a.capture?.[what]
      const y = b.capture?.[what]
      if (LISTS.includes(what)) {
        for (const [was, now] of diffLists(x ?? [], y ?? [])) out.push({ ...at, what, was, now })
      } else if ((x ?? '') !== (y ?? '')) out.push({ ...at, what, was: x ?? '', now: y ?? '' })
    }
  }
  for (const d of out) {
    const entry = accept.find((e) => matches(e, d))
    if (entry) d.accepted = entry.why
  }
  return out
}

/** Accept entries that matched no difference. */
export const unusedAccepts = (differences, accept) => accept.filter((e) => !differences.some((d) => matches(e, d)))

/** Fields of these screens that were not judged because they were unstable on the original. */
export function notJudged(screens, unstable) {
  const keys = new Set(screens.map(screenKey))
  return unstable.filter((u) => keys.has(screenKey(u)))
}
