# How record and check work

You have two web builds of the same app: the original (Expo web, Next, Vite...) and its port to One.
`record` plays a set of steps on the original in headless Chrome and keeps what it shows.
`check` plays the same steps on the port and lists every place the behaviour differs.
This is not a pixel diff. The port may look different; its words, structure, names, links,
controls, navigation, status codes and errors must match.

## one-anything.json

```json
{
  "original": "http://localhost:3000",
  "port": "http://localhost:3001",
  "routes": ["/", "/about", "/missing"],
  "viewports": [{ "width": 390, "height": 844 }, { "width": 1024, "height": 768 }],
  "schemes": ["light"],
  "flows": { "add a todo": ["open /", "type New todo = Buy milk", "press Enter", "click Add", "wait 500ms"] },
  "clock": "2026-01-15T09:00:00Z",
  "accept": [{ "where": "/about", "what": "title", "was": "About us", "now": "About", "why": "Shorter title in the port" }]
}
```

Unknown keys are rejected by name. Both apps must be served at the root of their URL.
Leave out `routes`, `viewports`, `schemes` or `clock` to get the defaults: `["/"]`, 390x844 and 1024x768, `["light"]`, 2026-01-01.

Flow steps: `open /path`, `click <target>`, `double-click <target>`, `hover <target>`, `type <target> = <text>`, `press <key>`, `wait 500ms` or `wait 2s`.
A flow starts with `open`. A target is an accessible name (`Add`, `"Add"`) or a role and a name
(`button "Add"`), so the same step works on different markup. The role `text` finds
plain text: `double-click text "Buy milk"`. A missing or ambiguous target fails the
step and lists the names that were on screen.

Options for `record` and `check`: `-C <dir>` (where one-anything.json is), `--url <url>` (instead of
`original` or `port`), `--only <route or flow>`. `record --only` replaces that part of a full recording.

## What is recorded

Every route and every flow step, at every viewport and colour scheme, is one screen. Each route or flow
runs in a fresh browser context, so no storage is shared. Before any page script runs, Date and
Date.now start at `clock` (time then runs on), Math.random is seeded, the timezone is UTC, the locale
en-US, motion is reduced and the colour scheme is set.

After each step the page must settle: loaded, no request in flight and no DOM change for 300 ms.
A page that never settles is captured after 10 s and the screen says `settled: no`.

For each screen:

| what | from |
| --- | --- |
| `status` | HTTP status of the document |
| `path` | final path, query and hash after redirects, origin removed |
| `title`, `lang`, `description`, `canonical` | the document head; canonical as a path |
| `text` | visible text lines in reading order; hidden and aria-hidden content skipped, whitespace collapsed |
| `headings` | role heading with level and name |
| `links` | name and href; same-origin hrefs as paths |
| `controls` | role, name, value, checked, disabled, expanded. A password value is never stored, only `(filled)` |
| `images` | alt text, or `img (no alt)` |
| `dialogs` | dialogs and alert dialogs by name |
| `errors`, `console` | uncaught page errors and console errors, first line only |
| `requests` | same-origin requests that failed or answered 400 or more |
| `overflow` | whether the page scrolls sideways |
| `focus` | the focused element's role and name |
| `step` | why a flow step failed, if it did |

Roles and names come from Chrome's accessibility tree. A PNG screenshot is kept for the report, never compared.

`record` plays the original twice. Whatever differs between the two runs is unstable: it is printed,
stored in the recording and not judged by `check`. A step that fails on the original stops `record`.

The `recording/` folder holds `recording.json`, the screenshots and `lock.json` (a sha256 of every
file and the routes, viewports, schemes, clock and flows it was made with). Never edit it by hand.
If a file or one of those settings changed, `check` stops with exit 2 and asks you to record again.

## What is compared

`check` refuses to run when the port URL is the original's. It plays the port the same way and compares
each screen field by field. Lists are compared with a longest common subsequence, so one missing line
is one difference. A text line is the text of one block-level element; when the port lays out the same words
in different blocks (for example a flex row instead of inline elements), that counts as a difference.

An `accept` entry hides a difference only when `where`, `what`, `was` and `now` match exactly
(`null` for a missing line). `"where": "*"` means every screen; the rest has no wildcard. An entry that matches nothing is reported and fails the check.

Exit 0 when every screen is the same, 1 on any difference or unused accept entry, 2 for a usage or setup
problem. Zero compared screens is never a pass. `check` writes `.one-anything/check.json` and the port's
screenshots; `report` turns them into `.one-anything/report.html`, one file with no external requests.

## What a pass does not show

- Routes and flows you did not list. Only what is played is checked.
- Native targets. This checks the web build; iOS and Android are not run.
- Looks. Colours, fonts, spacing and layout are not compared; look at the screenshots in the report.
- Speed. Load time and responsiveness are not measured.
- Anything that needs a server state, a login or data you did not set up the same way for both apps.
- Fields that were unstable on the original.
