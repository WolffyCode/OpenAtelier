// @vitest-environment jsdom
/** Whom the keyboard belongs to while a request waits above the composer. */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useFocusReturn, useRequestField } from '../src/client/skeleton/use-request-focus.ts'

interface SceneProps {
  readonly request?: string
  readonly isHandover?: boolean
  readonly hasDraft?: boolean
}

/** Told of each key in the composer, with whether the caret has only just come back. */
const onKey = vi.fn<(isJustBack: boolean) => void>()

/** A conversation with its input and, while one waits, a request to fill in; beside it another place to type in. */
function Scene({ request, isHandover = false, hasDraft = false }: SceneProps) {
  const [body, setBody] = useState<HTMLElement | null>(null)
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const isJustBack = useFocusReturn(request !== undefined, root, () => { root?.focus() })
  useRequestField(body, request, isHandover, hasDraft)
  return <>
    <div ref={setBody} data-conversation-content="">
      <div data-composer-request="">
        {request !== undefined && <><input key={request} data-request-field="" aria-label="field" /><button>answer</button></>}
      </div>
      <input ref={setRoot} data-composer-input="" aria-label="composer" onKeyDown={() => { onKey(isJustBack()) }} />
    </div>
    <input aria-label="elsewhere" />
    <div data-testid="canvas" />
  </>
}

const focus = (name: string) => { act(() => { screen.getByLabelText(name).focus() }) }
const focused = () => document.activeElement?.getAttribute('aria-label') ?? null

// jsdom draws nothing, so nothing in it is out of sight unless a test says so.
beforeEach(() => { Object.assign(Element.prototype, { checkVisibility: () => true }) })
afterEach(() => { cleanup(); Reflect.deleteProperty(Element.prototype, 'checkVisibility'); vi.restoreAllMocks() })

it('puts the caret into the field of a request, and back into the composer it came from', () => {
  const { rerender } = render(<Scene />)
  focus('composer')
  rerender(<Scene request="one" />)
  expect(focused()).toBe('field')
  rerender(<Scene />)
  expect(focused()).toBe('composer')
})

it('waits with the field of a request that takes the place of another until it takes an answer', () => {
  const { rerender } = render(<Scene request="one" />)
  expect(focused()).toBe('field')
  rerender(<Scene request="two" isHandover />)
  expect(focused()).toBeNull()
  rerender(<Scene request="two" />)
  expect(focused()).toBe('field')
})

it('leaves the caret in a draft that is being written, unless the composer is out of sight', () => {
  const { rerender } = render(<Scene hasDraft />)
  focus('composer')
  rerender(<Scene request="one" hasDraft />)
  expect(focused()).toBe('composer')
  Object.assign(Element.prototype, { checkVisibility: () => false })
  rerender(<Scene request="two" hasDraft />)
  expect(focused()).toBe('field')
})

it('takes the keyboard from no other place, neither for a field nor for the composer', () => {
  const { rerender } = render(<Scene />)
  focus('elsewhere')
  rerender(<Scene request="one" />)
  expect(focused()).toBe('elsewhere')
  rerender(<Scene />)
  expect(focused()).toBe('elsewhere')
  focus('composer')
  rerender(<Scene request="two" />)
  focus('elsewhere')
  act(() => { screen.getByLabelText('elsewhere').blur() })
  rerender(<Scene />)
  expect(focused()).toBeNull()
})

it('goes back after an answer given with the pointer, and not once the user pressed outside the conversation', () => {
  const { rerender } = render(<Scene />)
  focus('composer')
  rerender(<Scene request="one" hasDraft />)
  act(() => { screen.getByRole('button').focus() })
  rerender(<Scene />)
  expect(focused()).toBe('composer')
  rerender(<Scene request="two" />)
  fireEvent.pointerDown(screen.getByTestId('canvas'))
  rerender(<Scene />)
  expect(focused()).toBeNull()
})

it('tells for half a second that the caret has come back, unless something is written', () => {
  vi.useFakeTimers({ toFake: ['performance'] })
  const press = () => {
    onKey.mockClear()
    fireEvent.keyDown(screen.getByLabelText('composer'), { key: 'Enter' })
    return onKey.mock.lastCall?.[0]
  }
  const { rerender } = render(<Scene />)
  focus('composer')
  expect(press()).toBe(false)
  rerender(<Scene request="one" />)
  rerender(<Scene />)
  expect(press()).toBe(true)
  vi.advanceTimersByTime(499)
  expect(press()).toBe(true)
  vi.advanceTimersByTime(1)
  expect(press()).toBe(false)
  rerender(<Scene request="two" />)
  rerender(<Scene />)
  expect(press()).toBe(true)
  fireEvent(screen.getByLabelText('composer'), new Event('beforeinput'))
  expect(press()).toBe(false)
  vi.useRealTimers()
})
