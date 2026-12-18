/**
 * Small observable values the canvas publishes: a settable value and a value derived from others. Both keep the
 * snapshot identity while the value is equal, as `useSyncExternalStore` requires.
 * @module
 */
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'

/** Equality used to keep a snapshot's identity. */
export type Equality<T> = (left: T, right: T) => boolean

/** A value that is set from outside and notifies on change. */
export class ValueSource<T> implements HostObservable<T> {
  private readonly listeners = new Set<() => void>()

  /**
   * @param value - the initial value.
   * @param equals - when a new value counts as unchanged.
   */
  constructor(private value: T, private readonly equals: Equality<T> = Object.is) {}

  /** @returns the current value. */
  readonly getSnapshot = (): T => this.value

  /**
   * @param listener - called after each change.
   * @returns the disposer.
   */
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  /**
   * Set the value; listeners hear only a real change.
   * @param next - the new value.
   */
  set(next: T): void {
    if (this.equals(this.value, next)) return
    this.value = next
    for (const listener of [...this.listeners]) listener()
  }
}

/**
 * A value computed from other observables. It subscribes to them only while it has listeners and recomputes on
 * each read without listeners, so it never goes stale.
 * @param sources - what the value reads.
 * @param compute - computes the value.
 * @param equals - when a recomputed value counts as unchanged.
 * @returns the derived observable.
 */
export function derived<T>(
  sources: readonly HostObservable<unknown>[],
  compute: () => T,
  equals: Equality<T> = Object.is,
): HostObservable<T> {
  const listeners = new Set<() => void>()
  let current = compute()
  let releases: (() => void)[] = []
  const refresh = (): boolean => {
    const next = compute()
    if (equals(current, next)) return false
    current = next
    return true
  }
  const changed = (): void => {
    if (!refresh()) return
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => {
      if (listeners.size === 0) refresh()
      return current
    },
    subscribe: (listener) => {
      if (listeners.size === 0) {
        refresh()
        releases = sources.map(source => source.subscribe(changed))
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size > 0) return
        for (const release of releases) release()
        releases = []
      }
    },
  }
}

/**
 * A list computed from other observables whose items keep their identity while they are equal: an item of a new list
 * that equals the old list's item of the same key is that old item. A view drawing each item behind a memo then redraws
 * only the items that changed (0313 审查 1.5: one card raised redrew every card). The list itself keeps its identity
 * while every item does.
 * @param sources - what the list reads.
 * @param compute - computes the list.
 * @param keyOf - what an item is across lists.
 * @param equals - when an item counts as unchanged.
 * @returns the derived observable.
 */
export function derivedList<T>(
  sources: readonly HostObservable<unknown>[],
  compute: () => readonly T[],
  keyOf: (item: T) => string,
  equals: Equality<T>,
): HostObservable<readonly T[]> {
  let last: readonly T[] = []
  const shareWithLast = (): readonly T[] => {
    const previous = new Map(last.map(item => [keyOf(item), item]))
    last = compute().map((item) => {
      const before = previous.get(keyOf(item))
      return before !== undefined && equals(before, item) ? before : item
    })
    return last
  }
  return derived(sources, shareWithLast, sameItems)
}

/**
 * Element-wise equality of two arrays.
 * @param left - one array.
 * @param right - the other.
 * @returns true when both hold the same elements in the same order.
 */
export function sameItems<T>(left: readonly T[], right: readonly T[]): boolean {
  return left.length === right.length && left.every((item, index) => Object.is(item, right[index]))
}

/**
 * Element-wise equality of two arrays by an equality of their elements.
 * @param equals - when two elements are the same.
 * @returns the equality of two arrays: as long, the same elements in the same order.
 */
export function sameItemsBy<T>(equals: (left: T, right: T) => boolean): (left: readonly T[], right: readonly T[]) => boolean {
  return (left, right) => left.length === right.length && left.every((item, index) => {
    const other = right[index]
    return other !== undefined && equals(item, other)
  })
}

/**
 * Equality of two sets by what they hold.
 * @param left - one set.
 * @param right - the other.
 * @returns true when both hold the same members.
 */
export function sameSet<T>(left: ReadonlySet<T>, right: ReadonlySet<T>): boolean {
  return left.size === right.size && [...left].every(member => right.has(member))
}
