<h1 align="center">one-anything</h1>

<p align="center"><b>Move your React app to One. Check that it is still the same app.</b></p>

<p align="center">
<a href="https://github.com/fatihuzuntas/one-anything/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/fatihuzuntas/one-anything/ci.yml?branch=main&style=flat&colorA=111111&colorB=2456c5&label=ci" alt="CI status"></a>
<a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-111111?style=flat&colorA=111111&colorB=2456c5" alt="MIT license"></a>
</p>

<p align="center"><sub>Unofficial. Not affiliated with the One project.</sub></p>

[One](https://github.com/onejs/one) runs one React codebase on the web, iOS, macOS, Android and Linux from a single binary. Moving an Expo, Next.js or Vite app to it means replacing the router, the components and most native packages. You, or a coding agent, can write that port. The hard question comes after: **does it still do what the original did?**

one-anything is a CLI for that question. It does not translate code.

| Command | What it is for | State |
| --- | --- | --- |
| `scan` | Read an app, without running it, and list what One has for each route, package and component | **works** |
| `record` | Play the original in headless Chrome and keep its words, links, controls, status codes and errors | in progress |
| `check` | Play the port the same way and exit 1 on any difference | in progress |
| `report` | Show both side by side in one HTML file | in progress |

**This is day one.** The commands land one at a time, and this table changes when one works. Watch the repository or pick up an [open issue](https://github.com/fatihuzuntas/one-anything/issues).

## Scan an app

Not on npm yet, so run it from a clone. It needs Node 22.13 or later and nothing else.

```sh
git clone https://github.com/fatihuzuntas/one-anything
node one-anything/bin/one-anything.js scan path/to/your/app
```

Part of what it says about [Next.js Commerce](https://github.com/vercel/commerce):

```text
Source: Next.js app router (package.json depends on "next"; app/ has page or route files). 66 source files read.

Routes: 16 from app/
  /[page]                app/[page]/page.tsx -> routes/[page]/index.tsx
  /api/revalidate        app/api/revalidate/route.ts -> routes/api/revalidate+api.ts
  loading                app/search/loading.tsx -> ?  [needs a person]
```

Every mapping comes from One's own docs at one commit. Where they say nothing, `scan` says "not covered in One's docs" and does not guess. [What it reads and what it cannot see](docs/scan.md)

## The first example

[examples/notes](examples/notes) is a small notes app written twice: with Expo Router and React Native components, and with One's routes and plain HTML. Both build today, and One's own `one check` reports 0 errors for the port (One 3.26.3). It is what the commands above are developed against.

```sh
cd examples/notes/expo && npm install && npm run build   # the original
cd examples/notes/one && one build && one serve          # the port; needs the One CLI
```

## Principles

- **The original decides.** Its behaviour is recorded first, and the port is held to that.
- **Not a pixel diff.** A port may look different. Words, links, controls, navigation and errors may not change without you saying so.
- **A pass says what it did not cover.** Routes and steps that were never played can still differ.
- **Local.** No account, no telemetry, no dependencies.

## License

[MIT](LICENSE)
