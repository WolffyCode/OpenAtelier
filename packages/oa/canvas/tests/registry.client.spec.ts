import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostId } from '@openatelier/hosts/client/contract'
import { derived, ValueSource } from '../src/client/observable.ts'
import { TypeRegistry } from '../src/client/registry.ts'
import type { CardId, ComponentId } from '../src/types.ts'
import { TEST_NOTE_KIND, testNoteType, testPluginIcons } from './support/test-note.client.ts'

const place = { id: brandString<ComponentId>('k'), cardId: brandString<CardId>('c'), hostId: brandString<HostId>('h') }

describe('type registry', () => {
  it('passes only checked states to title and availability', () => {
    const registry = new TypeRegistry(testPluginIcons())
    const title = new ValueSource('t')
    const available = new ValueSource({ kind: 'ok' as const })
    const seen: unknown[] = []
    registry.register(testNoteType({
      title: (ref) => { seen.push(ref); return title },
      availability: () => available,
    }))
    const type = registry.effective(TEST_NOTE_KIND)
    expect(type?.title(place, { note: 'x' })).toBe(title)
    expect(seen).toEqual([{ ...place, state: { note: 'x' } }])
    expect(type?.title(place, { note: 1 })).toBeUndefined()
    expect(type?.availability(place, { note: 'x' })).toBe(available)
    expect(type?.availability(place, null)).toBeUndefined()
    const bare = new TypeRegistry(testPluginIcons())
    bare.register(testNoteType({ implementation: 'bare#note' }))
    expect(bare.effective(TEST_NOTE_KIND)?.title(place, { note: 'x' })).toBeUndefined()
    expect(bare.effective(TEST_NOTE_KIND)?.availability(place, { note: 'x' })).toBeUndefined()
  })

  it('lists kinds in force with extensions first, and the grid\'s kinds by order, then by name in Chinese order', () => {
    const registry = new TypeRegistry(testPluginIcons())
    registry.register(testNoteType({ kind: 'b' as never, implementation: 'b#b', order: 5 }))
    registry.register(testNoteType({ kind: 'a' as never, implementation: 'a#a', order: 1 }))
    registry.register(testNoteType({ kind: 'c' as never, implementation: 'c#c', priority: 'extension', label: () => '对话' }))
    registry.register(testNoteType({ kind: 'e' as never, implementation: 'e#e', label: () => '编辑器' }))
    const { start: _start, ...plain } = testNoteType({ kind: 'd' as never, implementation: 'd#d' })
    registry.register(plain)
    registry.register(testNoteType({ kind: 'f' as never, implementation: 'f#f', inGrid: false }))
    const { order: _order, ...unordered } = testNoteType({ kind: 'g' as never, implementation: 'g#g' })
    registry.register(unordered)
    expect(registry.inForce().map(type => type.kind)).toEqual(['c', 'b', 'a', 'e', 'd', 'f', 'g'])
    // 编辑器 (biān) sorts before 对话 (duì); a kind without an order goes after them at 1000.
    expect(registry.gridItems().map(type => type.kind)).toEqual(['a', 'b', 'e', 'c', 'g'])
    expect(registry.effective('d')?.isInGrid).toBe(false)
    expect(registry.effective('g')?.order).toBe(1000)
    expect(registry.effective('a')?.identityOf({ note: 1 })).toBeUndefined()
  })

  it('draws a kind naming a drawing outside the icon table with the warning', () => {
    const registry = new TypeRegistry(testPluginIcons())
    registry.register(testNoteType({ glyph: 'not-in-the-table' as never }))
    expect(registry.effective(TEST_NOTE_KIND)?.glyph).toBe('status/warning')
  })

})

describe('observables', () => {
  it('keeps a derived value fresh without listeners and stops following sources after the last one leaves', () => {
    const source = new ValueSource(1)
    const doubled = derived([source], () => source.getSnapshot() * 2)
    source.set(2)
    expect(doubled.getSnapshot()).toBe(4)
    const heard: number[] = []
    const first = doubled.subscribe(() => { heard.push(doubled.getSnapshot()) })
    const second = doubled.subscribe(() => {})
    source.set(3)
    source.set(3)
    first()
    source.set(4)
    second()
    source.set(5)
    expect(heard).toEqual([6])
    expect(doubled.getSnapshot()).toBe(10)
  })
})
