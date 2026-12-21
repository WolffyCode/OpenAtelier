/** The orders a directory can be shown in, and ordering a long list a piece at a time. */
import { describe, expect, it } from 'vitest'
import { firstInOrder, orderInSlices } from '../src/listing.ts'
import { DEFAULT_DIRECTORY_ORDER, entryOrder, type OrderableEntry } from '../src/order.ts'
import type { WorkspaceDirectoryOrder } from '../src/types.ts'

const file = (name: string, modifiedMs?: number): OrderableEntry => ({ name, type: 'file', modifiedMs })
const directory = (name: string): OrderableEntry => ({ name, type: 'directory' })

function ordered(entries: readonly OrderableEntry[], order: Partial<WorkspaceDirectoryOrder> = {}): string[] {
  return entries.toSorted(entryOrder({ ...DEFAULT_DIRECTORY_ORDER, ...order })).map(entry => entry.name)
}

describe('entryOrder', () => {
  it('puts directories first, then names whatever their case, digits by value and Chinese by pinyin', () => {
    const entries = [file('file10'), file('File2'), file('b'), directory('z'), file('文件'), file('A'), file('阿'), directory('a')]
    expect(ordered(entries)).toEqual(['a', 'z', '阿', '文件', 'A', 'b', 'File2', 'file10'])
  })

  it('keeps directories first when reversed, and mixes them in when asked', () => {
    const entries = [file('a'), directory('b'), file('c'), directory('d')]
    expect(ordered(entries, { isReversed: true })).toEqual(['d', 'b', 'c', 'a'])
    expect(ordered(entries, { directoriesFirst: false })).toEqual(['a', 'b', 'c', 'd'])
  })

  it('orders by type, or with the newest first, and by name where that is equal', () => {
    expect(ordered([file('b.ts'), file('a.ts'), file('z.md'), file('.env'), file('Makefile')], { by: 'type' }))
      .toEqual(['.env', 'Makefile', 'z.md', 'a.ts', 'b.ts'])
    const dated = [file('old', 1), file('new', 3), file('b', 2), file('a', 2)]
    expect(ordered(dated, { by: 'modified' })).toEqual(['new', 'a', 'b', 'old'])
    expect(ordered(dated, { by: 'modified', isReversed: true })).toEqual(['old', 'b', 'a', 'new'])
  })

  it('puts names in one case before the other when asked, and leaves names of neither at the top', () => {
    const entries = [file('b'), file('A'), file('a'), file('B'), file('_x'), file('1')]
    expect(ordered(entries, { letterCase: 'upper' })).toEqual(['_x', '1', 'A', 'B', 'a', 'b'])
    expect(ordered(entries, { letterCase: 'lower' })).toEqual(['_x', '1', 'a', 'b', 'A', 'B'])
  })

  it('never calls two names equal', () => {
    const compare = entryOrder(DEFAULT_DIRECTORY_ORDER)
    for (const [first, second] of [['a', 'A'], ['v7', 'v007'], ['é', 'e\u0301']] as const) {
      expect(Math.sign(compare(file(first), file(second)))).toBe(-Math.sign(compare(file(second), file(first))))
      expect(compare(file(first), file(second))).not.toBe(0)
    }
  })
})

describe('ordering a long list', () => {
  const compare = (first: number, second: number): number => first - second
  const numbers = Array.from({ length: 10_001 }, (_, index) => (index * 7919) % 10_007)

  it('gives what ordering it whole does, in pieces and for the first few', async () => {
    const whole = numbers.toSorted(compare)
    await expect(orderInSlices(numbers, compare, new AbortController().signal)).resolves.toEqual(whole)
    expect(firstInOrder(numbers, 200, compare)).toEqual(whole.slice(0, 200))
    expect(firstInOrder([], 200, compare)).toEqual([])
    await expect(orderInSlices([], compare, new AbortController().signal)).resolves.toEqual([])
  })

  it('stops between pieces', async () => {
    const controller = new AbortController()
    const ordering = orderInSlices(numbers, compare, controller.signal)
    controller.abort()
    await expect(ordering).rejects.toThrow()
  })
})
