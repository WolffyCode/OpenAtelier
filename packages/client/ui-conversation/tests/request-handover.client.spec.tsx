// @vitest-environment jsdom
/** A press meant for one request does not answer the next. */
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { REQUEST_HANDOVER_MS, useRequestHandover } from '../src/client/skeleton/use-request-handover.ts'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { cleanup(); vi.useRealTimers() })

type Shown = { readonly request: string | undefined }
const shown = (request: string | undefined) =>
  renderHook(({ request: key }: Shown) => useRequestHandover(key), { initialProps: { request } })
const pass = (ms: number) => { act(() => { vi.advanceTimersByTime(ms) }) }

it('takes an answer to a request that appears by itself at once', () => {
  const { result, rerender } = shown(undefined)
  rerender({ request: 'first' })
  expect(result.current).toBe(false)
})

it('leaves a request alone for a moment when it takes the place of another, of whatever kind', () => {
  const { result, rerender } = shown('approval:1')
  rerender({ request: 'question:1' })
  expect(result.current).toBe(true)
  pass(REQUEST_HANDOVER_MS - 1)
  expect(result.current).toBe(true)
  pass(1)
  expect(result.current).toBe(false)
  rerender({ request: 'approval:2' })
  expect(result.current).toBe(true)
})

it('does the same for one that follows right after the last one went, and not for a later one', () => {
  const { result, rerender } = shown('first')
  rerender({ request: undefined })
  expect(result.current).toBe(false)
  pass(100)
  rerender({ request: 'second' })
  expect(result.current).toBe(true)
  pass(REQUEST_HANDOVER_MS)
  expect(result.current).toBe(false)
  rerender({ request: undefined })
  pass(REQUEST_HANDOVER_MS)
  rerender({ request: 'third' })
  expect(result.current).toBe(false)
})
