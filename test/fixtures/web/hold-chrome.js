// Start Chrome, say where it is, and wait to be killed. Used to test what a dead parent leaves behind.
import { launch } from '../../../src/browser.js'

const browser = await launch()
process.stdout.write(`${JSON.stringify({ pid: browser.pid, profile: browser.profile })}\n`)
setInterval(() => {}, 1000)
