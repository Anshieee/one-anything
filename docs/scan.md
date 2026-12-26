# one-anything scan

```
one-anything scan [dir] [--json]
```

`scan` reads a React app and lists what moving it to One involves. It reads files only: it never runs the app's code or config, never uses the network and never writes into the app. Every mapping comes from One's docs at the version and commit in `src/one-map.json` (One 3.26.3, commit `27c0c10`). Where those docs say nothing, scan says "not covered in One's docs" instead of guessing.

Exit codes: 0 when it could scan, even if much needs work. 2 when the folder is missing, has no readable `package.json`, or more than one folder is given.

## What it reads

- `package.json`: dependencies, and `workspaces` (or `pnpm-workspace.yaml`) to spot a monorepo root.
- Config file names only: `one.config.*`, `vite.config.*`. Their contents are not read.
- `tsconfig.json` and `jsconfig.json` (comments and trailing commas allowed, relative `extends` followed): `paths` and `baseUrl`, so `@/x` is not taken for a package.
- Every `.js .jsx .ts .tsx .mjs .cjs .mts .cts` file under the folder, except `node_modules`, dot folders, `dist`, `build`, `out`, `coverage`, `web-build`, `ios`, `android`. Symlinks that point out of the app are not followed.
- `node_modules/<package>` folder names, only to look for native code (`ios/`, `android/`, `*.podspec`, `expo-module.config.json`).

Imports are found by a small tokenizer that skips comments, strings, template literals and regexes. It reads `import ... from`, `export ... from`, side-effect `import 'x'`, `import('x')` and `require('x')` with a literal specifier. `import type` and `export type` are listed as types only.

## What each part means

**Source.** One of: Expo Router, bare React Native / Expo, Next.js app router, Next.js pages router, React Router / Vite SPA, One v2, One v3, or Unknown. The evidence that decided it is printed next to it.

**Routes.** Each file route, the URL it serves and the One file it becomes under `routes/`. Dynamic segments (`[id]`), catch-alls (`[...rest]`), groups (`(name)`), layouts (`_layout`), API routes (`+api`), middleware (`_middleware`), the not-found page (`+not-found`) and the document shell (`+html`, `_layout.web`) follow One's routing docs. Pages router files with `getServerSideProps` get `+ssr`, with `getStaticProps` get `+ssg`. React Router and bare React Native declare routes in code, so none are listed.

**Needs a person.** Things scan will not decide for you: two files serving the same URL on the same platform, Next.js parallel routes (`@slot`), intercepting routes (`(.)x`), optional catch-alls (`[[...x]]`), `loading`, `error`, `template`, metadata files, `pages/500` and `_error`, and any file with a `'use server'` string (server actions). One's docs cover none of these.

**Packages imported**, with the number of files that import each:

- *Built in to One*: One has its own equivalent, from the Expo package map and the v2 upgrade table. Change the import.
- *Works with native.reactNative*: React Native core, React Navigation, `react-native-screens` and Nitro packages run while `native.reactNative: true` is set during a native cut-over.
- *Needs a replacement*: has native code (found in `node_modules`, or the name is a React Native or Expo module when not installed). One's docs say other libraries with native code are not compiled yet.
- *Not covered in One's docs*: everything else, including plain JS libraries. Not a claim that they fail; One's docs just do not say.
- *Types only*: imported only with `import type`.
- *Declared, never imported*: in `dependencies` but imported by no source file.

**React Native primitives.** Names imported from `react-native`, with file counts. `View`, `Text`, `Pressable`, `StyleSheet` and `FlatList` have a One mapping; others show as not covered (`--json` has the mapping).

**Client env.** `EXPO_PUBLIC_`, `NEXT_PUBLIC_` and `VITE_` variables named in code, with their `ONE_PUBLIC_` name.

**Monorepo.** At a workspace root, scan lists the workspace apps and what each one is, and asks you to scan an app instead.

## What it cannot see

- Code that builds a specifier at run time: `import(name)`, `require(\`./x/${y}\`)`.
- Routes declared in code (React Router, React Navigation, One `routes.ts`) and Next.js `config.matcher` or rewrites.
- Whether a plain JS package works in One, and whether an uninstalled package really has native code (only its name is checked).
- JSX that uses React without importing it: with the automatic JSX runtime, `react` can show as declared but never imported.
- Env variables read through a computed key, and env names in `.env` files.
- The tokenizer is not a full parser. A quote or slash in plain JSX text can hide the rest of that line from it; a lone backtick in JSX text can hide the rest of the file.
