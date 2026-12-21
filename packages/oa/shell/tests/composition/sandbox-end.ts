/** What is left of a sandbox when its test is over. */
import assert from 'node:assert/strict'
import { rmSync } from 'node:fs'
import { basename } from 'node:path'
import { onTestFinished } from 'vitest'
import { stopLeftDaemon } from '../../../paseo-runtime/tests/support/left-daemon.ts'
import type { isolatedEnvironment } from './isolation.ts'

/**
 * Leave nothing of a sandbox behind once its test passed; a failed one keeps its files to look into. Call it right
 * after `isolatedEnvironment()`: clean-ups run last first, so this one runs once the Host has stopped.
 * @param sandbox - the sandbox of the running test.
 */
export function endSandbox({ home, env }: ReturnType<typeof isolatedEnvironment>): void {
  onTestFinished(async ({ task }) => {
    await stopLeftDaemon(env)
    if (task.result?.state !== 'pass') return
    assert.match(basename(home), /^canvas-web-/u)
    // The browser and the commands of the test may still be letting go of their files.
    rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  })
}
