/** A separate Cordis Host for tests of shared on-disk supervisor ownership. */
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { startTestKernel } from '../support/kernel.ts'

const [root, gap] = process.argv.slice(2)
assert.ok(root && root === process.env.HOME && root === process.env.TMPDIR)
await delay(Number(gap))
const { kernel, stop } = startTestKernel({ root, environment: process.env, providers: {} })
process.once('message', () => {
  void stop().then(() => process.exit(0), () => process.exit(1))
})
for await (const status of kernel.observe(new AbortController().signal)) {
  process.send?.({ state: status.state, pid: kernel.process?.pid })
}
