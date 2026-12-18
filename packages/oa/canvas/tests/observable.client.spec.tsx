// @vitest-environment jsdom
/** The canvas's observables as views read them: a list whose unchanged items keep their identity, and a part of a value. */
import { act, render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { derivedList, ValueSource } from '../src/client/observable.ts'
import { useObserved } from '../src/client/ui/use-observed.ts'

interface Item {
  readonly id: string
  readonly size: number
}

const sameItem = (left: Item, right: Item): boolean => left.id === right.id && left.size === right.size

/** The items of a record of sizes, as a derived list keyed by their id. */
function listOf(sizes: ValueSource<Record<string, number>>) {
  return derivedList([sizes], () => Object.entries(sizes.getSnapshot()).map(([id, size]) => ({ id, size })), item => item.id, sameItem)
}

describe('a derived list', () => {
  it('keeps each item that did not change, by its key, and makes only the changed one anew', () => {
    const sizes = new ValueSource<Record<string, number>>({ a: 1, b: 2, c: 3 })
    const list = listOf(sizes)
    const heard: number[] = []
    list.subscribe(() => { heard.push(1) })
    const [a, b, c] = list.getSnapshot()
    sizes.set({ a: 1, b: 5, c: 3 })
    const after = list.getSnapshot()
    expect(heard).toHaveLength(1)
    expect(after[0]).toBe(a)
    expect(after[1]).not.toBe(b)
    expect(after[1]).toEqual({ id: 'b', size: 5 })
    expect(after[2]).toBe(c)
  })

  it('keeps the list itself while every item is unchanged, and tells no one', () => {
    const sizes = new ValueSource<Record<string, number>>({ a: 1, b: 2 })
    const list = listOf(sizes)
    const heard: number[] = []
    list.subscribe(() => { heard.push(1) })
    const before = list.getSnapshot()
    sizes.set({ a: 1, b: 2 })
    expect(heard).toEqual([])
    expect(list.getSnapshot()).toBe(before)
  })
})

describe('reading a part of an observable', () => {
  it('redraws a view only when its part changes', () => {
    const target = new ValueSource<string | undefined>(undefined)
    const draws: string[] = []
    function Card({ id }: { readonly id: string }) {
      const isTarget = useObserved(target, value => value === id)
      draws.push(`${id}:${String(isTarget)}`)
      return null
    }
    render(<><Card id='a' /><Card id='b' /></>)
    draws.length = 0
    act(() => { target.set('a') })
    expect(draws).toEqual(['a:true'])
    draws.length = 0
    act(() => { target.set('c') })
    expect(draws).toEqual(['a:false'])
  })
})
