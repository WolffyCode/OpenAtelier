import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { runtimeRemovals, verifyRuntimeRemovals } from '../scripts/runtime-overrides.ts'

const sdk = '@anthropic-ai/claude-agent-sdk@0.3.326'
const workspace = readFileSync(join(import.meta.dirname, '../../../pnpm-workspace.yaml'), 'utf8')

it('takes the removals under an exact parent release from the source workspace, and nothing else', () => {
  const removals = runtimeRemovals(workspace)
  const native = Object.keys(removals).filter(key => key.startsWith(sdk + '>'))
  expect(native).toHaveLength(8)
  expect(Object.values(removals).every(value => value === '-')).toBe(true)
  expect(Object.keys(removals).some(key => key.startsWith('undici'))).toBe(false)
  expect(runtimeRemovals("  'undici@^7': '7.30.2'\n  'a@^1.0.0>b': '-'\n  'c@1.2.3>d': '1.0.0'\n")).toEqual({})
})

it('refuses a runtime lockfile that still resolves a removed package at its parent release', () => {
  const removals = { [sdk + '>@anthropic-ai/claude-agent-sdk-darwin-arm64']: '-' }
  const clean = "packages:\n\n  '@anthropic-ai/claude-agent-sdk@0.3.326':\n    resolution: {}\n"
  expect(() => { verifyRuntimeRemovals(clean, removals) }).not.toThrow()
  const native = clean + "\n  '@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.326':\n    resolution: {}\n"
  expect(() => { verifyRuntimeRemovals(native, removals) }).toThrow('claude-agent-sdk-darwin-arm64@0.3.326')
  const otherRelease = clean + "\n  '@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.263':\n    resolution: {}\n"
  expect(() => { verifyRuntimeRemovals(otherRelease, removals) }).not.toThrow()
})
