import { execFile } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'

const here = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(here, '../../../..')
const compiler = resolve(repoRoot, 'node_modules/typescript7/bin/tsc')
const run = promisify(execFile)
// A cold build compiles every referenced project of the sample first.
const COMPILE_TIMEOUT_MS = 300_000

/** Each sample is its own program; compiling it proves the contract holds without the packages it does not import. */
const SAMPLES = [
  // No component kind is merged in, so `ComponentKind` is `never`; the canvas implementation still type-checks.
  'canvas-alone',
  // One package with two kinds that does not know the chat component.
  'test-note',
  // Another package adds a conversation target kind; the canvas and chat packages stay unchanged.
  'cli-target',
  // Two component plugins that do not know each other share one program.
  'both',
] as const

describe('isolated contract samples', () => {
  it.each(SAMPLES)('compiles %s on its own', async (sample) => {
    const project = resolve(here, 'isolated', sample, 'tsconfig.json')
    const result = await run(process.execPath, [compiler, '-b', project], { cwd: repoRoot })
    expect(result.stdout).toBe('')
  }, COMPILE_TIMEOUT_MS)
})
