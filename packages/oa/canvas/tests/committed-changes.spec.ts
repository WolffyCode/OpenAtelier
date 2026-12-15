import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import { cardPatchOf, committedChanges } from '../src/records.ts'
import type { CanvasId, CardId, CardRecord } from '../src/types.ts'

const id = brandString<CardId>('card')
const card: CardRecord = { id, canvasId: brandString<CanvasId>('canvas'), x: 1, y: 2, w: 30, h: 40, z: 0, status: 'open' }

describe('settling one write', () => {
  it('applies a patch to a card written earlier in the same write', () => {
    expect(committedChanges([{ type: 'card', value: card }, { type: 'card-patch', id, fields: { x: 9 } }], () => undefined))
      .toEqual([{ type: 'card', value: card }, { type: 'card', value: { ...card, x: 9 } }])
  })

  it('refuses a patch of a card deleted earlier in the same write, and keeps other deletes as they are', () => {
    expect(() => committedChanges([{ type: 'delete', table: 'cards', id }, { type: 'card-patch', id, fields: { x: 9 } }], () => card))
      .toThrow('is gone')
    const removal = { type: 'delete', table: 'components', id: 'k' } as const
    expect(committedChanges([removal], () => undefined)).toEqual([removal])
  })

  it('patches only the fields that differ, and removes a cleared optional field', () => {
    expect(cardPatchOf({ ...card, status: 'closed', closedAt: 5 }, card)).toEqual({ status: 'open', closedAt: null })
  })
})
