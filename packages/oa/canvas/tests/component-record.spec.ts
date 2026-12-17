/** A stored tab keeps the host and project directory it works in (S11 四, E5), with nothing showing them yet. */
import { expect, it } from 'vitest'
import { componentRecordSchema } from '../src/records.ts'

const tab = { id: 'tab-1', cardId: 'card-1', order: 1, kind: 'openatelier.chat', state: {}, release: 'none' }

it('keeps a tab\'s host and project directory, and a tab without them', () => {
  const parsed = componentRecordSchema.safeParse({ ...tab, hostId: 'local', projectDir: '/Users/me/app' })
  expect(parsed.success && [parsed.data.hostId, parsed.data.projectDir]).toEqual(['local', '/Users/me/app'])
  expect(componentRecordSchema.safeParse(tab).success).toBe(true)
})

it('sets aside a tab whose project directory is empty or not text', () => {
  expect(componentRecordSchema.safeParse({ ...tab, projectDir: '' }).success).toBe(false)
  expect(componentRecordSchema.safeParse({ ...tab, projectDir: 7 }).success).toBe(false)
})
