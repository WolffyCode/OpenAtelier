import { normalizeBinding, presentBinding, type ShortcutBinding, type ShortcutPlatform } from '@deepseek-ai/dsh-client-shortcuts/protocol'
import { expect, it } from 'vitest'
import { formatHint } from '../src/client/composer/hint.ts'

function shortcuts(platform: ShortcutPlatform) {
  return { platform, describeBinding: (key: ShortcutBinding | null) => {
    const binding = key && normalizeBinding(key, platform)
    return { binding, keys: presentBinding(binding, platform).keys, issue: null, conflicts: [] }
  } }
}

it('writes the primary Enter chord for the current platform', () => {
  const key = { key: 'Enter', ctrl: true }
  expect(formatHint(key, 'Queue', shortcuts('macos'))).toBe('⌘↩ Queue')
  expect(formatHint(key, 'Queue', shortcuts('windows'))).toBe('Ctrl+Enter Queue')
  expect(formatHint(key, 'Queue', shortcuts('linux'))).toBe('Ctrl+Enter Queue')
})
