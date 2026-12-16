// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import { afterEach, expect, it, vi } from 'vitest'
import { useValueSource } from '../src/client/use-value-source.ts'

afterEach(() => { cleanup() })

it('keeps one source for the component lifetime and publishes each committed value once', () => {
  const sources: ObservableSnapshot<boolean>[] = []
  function Probe({ value }: { value: boolean }) {
    sources.push(useValueSource(value))
    return null
  }
  const view = render(<Probe value />)
  const source = sources[0]!
  const listener = vi.fn()
  const unsubscribe = source.subscribe(listener)
  expect(source.getSnapshot()).toBe(true)
  view.rerender(<Probe value={false} />)
  expect(sources.every(each => each === source)).toBe(true)
  expect(source.getSnapshot()).toBe(false)
  view.rerender(<Probe value={false} />)
  expect(listener).toHaveBeenCalledOnce()
  unsubscribe()
})
