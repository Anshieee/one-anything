# For coding agents working on this repository

- Node 22.13 or later, ES modules, no dependencies, no build step. `npm test` is the gate.
- `src/cli.js` dispatches. Each command module exports `run(argv, io)` and returns the exit code: 0 pass, 1 a check failed, 2 usage or setup error (throw `UsageError`). Print through `io.out` and `io.err` only.
- `src/scan/` reads an app and never runs its code. `src/one-map.json` states the One version and commit it was taken from. Change an entry only together with what One's docs say at that commit.
- `src/compare.js` decides what counts as different. Do not loosen it to make a port pass. Every kind of wrong port that was ever missed gets a planted fault in the tests.
- Never edit files under a recording folder by hand. `one-anything record` writes them and a lock guards them.
- User-facing text: short, plain, says what to do next. No claim in the README without a command that shows it.
- One pull request per issue. Say what you ran and on which system.
