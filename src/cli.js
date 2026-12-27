import { readFileSync } from 'node:fs'

const COMMANDS = {
  scan: ['Read an app and list what One has for each route, package and component', () => import('./scan/index.js')],
  record: ['Play the original in headless Chrome and keep what it shows', () => import('./record.js')],
  check: ['Play the port the same way and compare it with the recording', () => import('./check.js')],
  report: ['Write the last check as one HTML file', () => import('./report.js')],
  mcp: ['Run an MCP server on stdio, so a coding agent can scan, record and check', () => import('./mcp.js')],
  setup: ['Register the MCP server and skill for Claude Code, Cursor and Codex', () => import('./setup.js')],
}

/** A mistake in how the tool was called or set up. Printed without a stack; exits 2. */
export class UsageError extends Error {}

export function help() {
  const rows = Object.entries(COMMANDS).map(([name, [text]]) => `  ${name.padEnd(8)} ${text}`)
  return `Usage: one-anything <command> [options]\n\n${rows.join('\n')}\n\nExit codes: 0 pass, 1 a check failed, 2 usage or setup error.\nRun one-anything <command> --help for its options.\n`
}

export async function main(argv, io = { out: (s) => process.stdout.write(s), err: (s) => process.stderr.write(s) }) {
  const [name, ...rest] = argv
  if (!name || name === '--help' || name === '-h' || name === 'help') {
    io.out(help())
    return name ? 0 : 2
  }
  if (name === '--version' || name === '-v') {
    io.out(`${JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version}\n`)
    return 0
  }
  if (!Object.hasOwn(COMMANDS, name)) {
    io.err(`Unknown command "${name}".\n\n${help()}`)
    return 2
  }
  try {
    const { run } = await COMMANDS[name][1]()
    return await run(rest, io)
  } catch (error) {
    // node:util parseArgs reports a wrong flag as a TypeError with one of these codes.
    if (error instanceof UsageError || String(error?.code).startsWith('ERR_PARSE_ARGS')) {
      io.err(`${error.message}\n`)
      return 2
    }
    throw error
  }
}
