import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { verdict } from './check.js'
import { UsageError } from './cli.js'
import { parseOptions } from './config.js'

const HELP = `Usage: one-anything report [-C <dir>]

Writes the last check as one self-contained HTML file: .one-anything/report.html.
`
// Only our own screenshot names are ever read, whatever check.json says.
const SHOT = /^(recording|\.one-anything)\/shots\/\d{4}\.png$/

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const val = (v) => (v === null || v === undefined ? '<i>(none)</i>' : `<code>${esc(v)}</code>`)

// A plain file that really is where its name says: a symlink, of the file or a folder, could point anywhere.
function plainFile(dir, shot) {
  try {
    const path = join(dir, shot)
    return lstatSync(path).isFile() && realpathSync(path) === join(realpathSync(dir), shot)
  } catch {
    return false
  }
}

function image(dir, shot, label) {
  const path = typeof shot === 'string' && SHOT.test(shot) ? join(dir, shot) : null
  const body = path && plainFile(dir, shot)
    ? `<img alt="${esc(label)} screenshot" src="data:image/png;base64,${readFileSync(path).toString('base64')}">`
    : '<p class="none">No screenshot</p>'
  return `<figure><figcaption>${esc(label)}</figcaption>${body}</figure>`
}

function rows(list, why) {
  if (!list.length) return ''
  const head = `<tr><th>What</th><th>Original</th><th>Port</th>${why ? '<th>Why accepted</th>' : ''}</tr>`
  const body = list.map((d) => `<tr><td>${esc(d.what)}</td><td>${val(d.was)}</td><td>${val(d.now)}</td>${why ? `<td>${esc(d.accepted)}</td>` : ''}</tr>`).join('')
  return `<table>${head}${body}</table>`
}

// A whole field ("text"), or the lines of a list that changed between the two recorded runs.
const skipped = (u) => (typeof u === 'string' || !u.lines ? `<li>${esc(u.what ?? u)}</li>` : `<li>${esc(u.what)}: ${u.lines.map(val).join(', ')}</li>`)

function screen(dir, s) {
  const state = s.differences.length ? 'different' : s.notJudged?.length ? 'partly' : 'same'
  const parts = [
    rows(s.differences, false),
    `<div class="shots">${image(dir, s.original, 'Original')}${image(dir, s.port, 'Port')}</div>`,
    s.accepted.length ? `<h3>Accepted</h3>${rows(s.accepted, true)}` : '',
    s.notJudged.length ? `<h3>Not judged</h3><p>Unstable on the original:</p><ul>${s.notJudged.map(skipped).join('')}</ul>` : '',
  ]
  return `<details class="screen ${state}"${state === 'different' ? ' open' : ''}><summary><span class="badge">${state}</span> ${esc(s.where)} <small>${esc(s.viewport)} · ${esc(s.scheme)}</small></summary>${parts.join('')}</details>`
}

const STYLE = `
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#1f2328;--muted:#667;--line:#dcdcd8;--card:#fff;--bad:#b42318;--ok:#1a7f37}
@media (prefers-color-scheme:dark){:root{--bg:#16181b;--fg:#e6e6e3;--muted:#9aa0a6;--line:#33363b;--card:#1e2024;--bad:#ff7b72;--ok:#56d364}}
body{margin:0 auto;max-width:1200px;padding:24px;font:15px/1.5 system-ui,sans-serif;background:var(--bg);color:var(--fg)}
h1{font-size:22px;margin:0 0 4px}p.meta,small,.none{color:var(--muted)}
.summary{display:flex;gap:12px;flex-wrap:wrap;margin:16px 0}.summary div{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:8px 14px}
.summary b{display:block;font-size:20px}
.screen{background:var(--card);border:1px solid var(--line);border-radius:8px;margin:10px 0;padding:10px 14px}
summary{cursor:pointer;font-weight:600}.badge{font-size:12px;border-radius:4px;padding:1px 6px;color:#fff;background:var(--ok)}
.different .badge{background:var(--bad)}.partly .badge{background:#9a6700}.shots{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:14px}table{margin-top:10px}td:first-child{width:7em}.shots img{display:block}
figure{margin:0}figcaption{font-size:13px;color:var(--muted)}img{max-width:100%;border:1px solid var(--line)}
table{border-collapse:collapse;width:100%;font-size:14px}th,td{text-align:left;border-top:1px solid var(--line);padding:4px 8px;vertical-align:top}
h2{font-size:17px;margin:24px 0 4px}.all-same{margin:24px 0}.all-same>summary{font-size:17px}code{white-space:pre-wrap;word-break:break-word}h3{font-size:15px;margin:14px 0 4px}`

/** What needs a look comes first and open; screens that are the same wait in one closed list. */
function sections(dir, screens) {
  const different = screens.filter((s) => s.differences.length)
  const partly = screens.filter((s) => !s.differences.length && s.notJudged?.length)
  const same = screens.filter((s) => !s.differences.length && !s.notJudged?.length)
  const all = (list) => list.map((s) => screen(dir, s)).join('\n')
  return [
    different.length ? `<h2>${different.length} different</h2>${all(different)}` : '',
    partly.length ? `<h2>${partly.length} not fully judged</h2><p>No differences, but some lines or fields were unstable on the original and were not compared.</p>${all(partly)}` : '',
    same.length ? `<details class="all-same"><summary>${same.length} the same</summary>${all(same)}</details>` : '',
  ].join('\n')
}

const PLAIN = 'The port behaves like the recording.'
const full = (check) => ({ passed: check.passed, only: check.only, summary: check.summary ?? {} })
// A pass reads as a plain pass only when everything was checked and judged.
function headline(check) {
  if (!check.passed) return 'The port behaves differently'
  return verdict(full(check)) === PLAIN ? 'The port behaves like the recording' : 'No differences in what was judged'
}

/** The whole report as one HTML string. Everything from the app is escaped. */
export function render(dir, check) {
  const s = check.summary ?? {}
  const unused = check.unused?.length
    ? `<h2>Unused accept entries</h2><p>These matched nothing. Remove them from one-anything.json.</p>${rows(check.unused.map((e) => ({ ...e, accepted: e.why })), true)}`
    : ''
  const tiles = [['Same', s.same], ['Different', s.different], ['Accepted', s.accepted], ['Not judged', s.notJudged]]
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>one-anything check: ${esc(headline(check))}</title><style>${STYLE}</style></head><body>
<h1>${headline(check)}</h1>
${check.only !== undefined || (check.passed && verdict(full(check)) !== PLAIN) ? `<p>${esc(verdict(full(check)))}</p>` : ''}
<p class="meta">Original ${esc(check.original)} · port ${esc(check.port)} · checked ${esc(check.checkedAt)}</p>
<div class="summary">${tiles.map(([k, v]) => `<div><b>${esc(v ?? 0)}</b>${k}</div>`).join('')}</div>
${unused}${sections(dir, check.screens ?? [])}
</body></html>\n`
}

export async function run(argv, io) {
  const opts = parseOptions(argv)
  if (opts.help) { io.out(HELP); return 0 }
  let check
  try { check = JSON.parse(readFileSync(join(opts.dir, '.one-anything', 'check.json'), 'utf8')) } catch {
    throw new UsageError(`No check in ${opts.dir}. Run one-anything check first.`)
  }
  const file = join(opts.dir, '.one-anything', 'report.html')
  writeFileSync(file, render(opts.dir, check))
  io.out(`Wrote ${file}. Open it in a browser.\n`)
  return 0
}
