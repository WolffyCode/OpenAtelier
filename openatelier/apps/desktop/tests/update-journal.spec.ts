import { mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { recordEvent } from '../src/update-journal.ts'

it('keeps local events across two versions, bounds the journal and refuses links', () => {
  const profile = mkdtempSync(join(tmpdir(), 'update-journal-'))
  const journal = join(profile, 'logs/update.jsonl')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    const first = { profile, version: '0.1.0' }
    const next = { ...first, version: '0.1.1' }
    recordEvent(first, 'same', 'will-quit')
    recordEvent(next, 'same', 'launch-after-update')
    const records = readFileSync(journal, 'utf8').trim().split('\n').map(line => JSON.parse(line))
    expect(records.map(({ version, attempt, event }) => [version, attempt, event])).toEqual([
      [first.version, 'same', 'will-quit'], [next.version, 'same', 'launch-after-update'],
    ])
    expect(readFileSync(journal, 'utf8')).not.toContain(profile)
    expect(statSync(journal).mode & 0o777).toBe(0o600)
    writeFileSync(journal, Buffer.alloc(256 * 1024))
    recordEvent(next, 'same', 'window-show')
    expect(JSON.parse(readFileSync(journal, 'utf8')).event).toBe('window-show')
    unlinkSync(journal)
    const other = join(profile, 'other')
    writeFileSync(other, 'other')
    symlinkSync(other, journal)
    recordEvent(next, 'same', 'page-ready')
    expect(warning).toHaveBeenCalledOnce()
    expect(readFileSync(other, 'utf8')).toBe('other')
  } finally {
    warning.mockRestore()
    rmSync(profile, { recursive: true, force: true })
  }
})
