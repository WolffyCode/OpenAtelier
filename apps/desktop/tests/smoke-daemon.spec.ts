import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { smokeDaemon } from '../scripts/smoke-daemon.ts'

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs() })

it('fails the package when the daemon cannot start, prints why, and leaves no directory behind', async () => {
  const temporary = mkdtempSync(join(tmpdir(), 'smoke-daemon-'))
  vi.stubEnv('TMPDIR', temporary)
  const printed: string[] = []
  vi.spyOn(process.stderr, 'write').mockImplementation((text) => { printed.push(String(text)); return true })
  await expect(smokeDaemon(join(temporary, 'missing'), process.execPath)).rejects.toThrow('Command failed')
  expect(printed.join('')).toContain('missing')
  expect(readdirSync(temporary)).toEqual([])
})
