# one-anything scan

```
one-anything scan [dir] [--json]
```

`scan` reads a React app and lists what moving it to One involves. It reads files only: it never runs the app's code or config, never uses the network and never writes into the app. Every mapping comes from One's docs at the version and commit in `src/one-map.json` (One 3.26.3, commit `27c0c10`). Where those docs say nothing, scan says "not covered in One's docs" instead of guessing.

Exit codes: 0 when it could scan, even if much needs work. 2 when the folder is missing, has neither a readable `package.json` nor a One project (`one.config.*`, `routes.ts`, or a `routes/` folder with `index` or `_layout`), or more than one folder is given. A One v3 project needs no `package.json`, because the One CLI carries the framework.

## What it reads

- `package.json`: dependencies, and `workspaces` (or `pnpm-workspace.yaml`) to spot a monorepo root.
- Config file names only: `one.config.*`, `vite.config.*`. Their contents are not read.
- `tsconfig.json` and `jsconfig.json` (comments and trailing commas allowed, relative `extends` followed): `paths` and `baseUrl`, so `@/x` is not taken for a package. A path that only points at `.d.ts` files or into `node_modules` still names a package.
- Every `.js .jsx .ts .tsx .mjs .cjs .mts .cts` file under the folder, except `node_modules`, dot folders other than `.storybook`, `dist`, `build`, `out`, `coverage`, `web-build`, `ios`, `android`. Symlinks that point out of the app are not followed.
- `node_modules/<package>` folder names, only to look for native code (`ios/`, `android/`, `*.podspec`, `expo-module.config.json`).

Imports are found by a small tokenizer that skips comments, strings, template literals, regexes and JSX text. It reads `import ... from`, `export ... from`, side-effect `import 'x'`, `import('x')` and `require('x')` with a literal specifier. `import type` and `export type` are listed as types only. In `.js`, `.jsx` and `.tsx` files it reads JSX elements as markup: only the code inside `{...}` and quoted attribute values count, so a quote, apostrophe or backtick in JSX text hides nothing. Generics such as `<T,>(x) =>` and comparisons such as `a < b` are not taken for JSX. `.ts` files are read without JSX.

## What each part means

**Source.** One of: Expo Router, bare React Native / Expo, Next.js app router, Next.js pages router, React Router / Vite SPA, client-side React (any app with `react-dom` and none of the others, naming `react-scripts` for Create React App), One v2, One v3, or Unknown. The evidence that decided it is printed next to it.

**Routes.** Each file route, the URL it serves and the One file it becomes under `routes/`. Dynamic segments (`[id]`), catch-alls (`[...rest]`), groups (`(name)`), layouts (`_layout`), API routes (`+api`), middleware (`_middleware`), the not-found page (`+not-found`) and the document shell (`+html`, `_layout.web`) follow One's routing docs. Next.js `middleware.ts` and `proxy.ts` (its Next.js 16 name) become `_middleware.ts`. Pages router files with `getServerSideProps` get `+ssr`, with `getStaticProps` get `+ssg`. React Router, client-side React and bare React Native declare routes in code, so none are listed.

**Needs a person.** Things scan will not decide for you: two files serving the same URL on the same platform, Next.js parallel routes (`@slot`), intercepting routes (`(.)x`), optional catch-alls (`[[...x]]`), `loading`, `error`, `template`, metadata files, `pages/500` and `_error`, and server actions: a `'use server'` directive as the first statement of a file or of a function body. One's docs cover none of these.

**Packages imported by the app**, with the number of files that import each. A list of more than 3 prints one package per line.

- *Built in to One*: One has its own equivalent, from the Expo package map, the v2 upgrade table and the FAQ (React is bundled; there is no `react-native-web` layer). Change the import.
- *Works with native.reactNative*: React Native core, React Navigation, `react-native-screens` and Nitro packages run while `native.reactNative: true` is set during a native cut-over.
- *Needs a replacement (has native code)*: native code found in its `node_modules` folder. One's docs say other libraries with native code are not compiled yet.
- *May have native code (not installed, judged by name)*: not installed, and named like a React Native or Expo module (`react-native-*`, `@react-native-*`, `expo-*`). Install dependencies and scan again to know.
- *Not covered in One's docs*: everything else, including plain JS libraries. Not a claim that they fail; One's docs just do not say.
- *Types only*: imported only with `import type`.
- *Tooling and tests only*: imported only from config, tooling or test files: `*.config.*`, `.eslintrc*`, `.babelrc*`, `*.test.*`, `*.spec.*`, `*.stories.*`, `jest.setup.*`, `setupTests.*`, and anything under `__tests__`, `__mocks__`, `e2e`, `scripts` or `.storybook`. These files are not used for routes, primitives, env or server actions.
- *Declared, never imported*: in `dependencies` but imported by no source file.

**React Native primitives.** Names imported from `react-native`, with file counts and their One equivalent: `View`, `Text`, `Pressable`, `StyleSheet` and `FlatList` have one; the rest are listed as not covered. TypeScript type names imported without `type` (`StyleProp`, `ViewStyle`, `ColorSchemeName`, names ending in `Props`, `Style`, `Event` ...) are left out.

**Client env.** `EXPO_PUBLIC_`, `NEXT_PUBLIC_` and `VITE_` variables named in code, with their `ONE_PUBLIC_` name.

**Monorepo.** At a workspace root, scan lists the workspace apps and what each one is, and asks you to scan an app instead.

## What it cannot see

- Code that builds a specifier at run time: `import(name)`, `require(\`./x/${y}\`)`.
- Routes declared in code (React Router, React Navigation, One `routes.ts`) and Next.js `config.matcher` or rewrites.
- Whether a plain JS package works in One, and whether an uninstalled package really has native code (only its name is checked).
- JSX that uses React without importing it: with the automatic JSX runtime, `react` can show as declared but never imported.
- Env variables read through a computed key, and env names in `.env` files.
- Type names from `react-native` are recognised by name; a type with an unusual name can still show as a primitive.
- The tokenizer is not a full parser. Old-style `<Type>value` casts are only understood in `.ts` files.
