// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { SlotAssemblyError } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ErrorBoundary } from '../src/client/error-boundary.tsx'

const report = vi.spyOn(console, 'error').mockImplementation(() => {})
afterEach(cleanup)
beforeEach(() => { report.mockClear() })

let failure: Error | undefined
function Drawn() {
  if (failure) throw failure
  return <p>drawn</p>
}
const text = () => document.body.textContent

it('leaves the rest alone, tells the console, and draws again for another revision only', () => {
  failure = new Error('no')
  const view = (revision: string) => <><p>before </p><ErrorBoundary place="the test" revision={revision} fallback="failed"><Drawn /></ErrorBoundary></>
  const { rerender } = render(view('one'))
  expect(text()).toBe('before failed')
  expect(report).toHaveBeenCalledWith('the test could not be drawn:', failure)
  failure = undefined
  rerender(view('one'))
  expect(text()).toBe('before failed')
  rerender(view('two'))
  expect(text()).toBe('before drawn')
})

it('tries again when asked to, and stays failed when that fails too', () => {
  failure = new Error('no')
  const { getByRole } = render(<ErrorBoundary place="the test" fallback={again => <button onClick={again}>again</button>}><Drawn /></ErrorBoundary>)
  fireEvent.click(getByRole('button'))
  expect(text()).toBe('again')
  failure = undefined
  fireEvent.click(getByRole('button'))
  expect(text()).toBe('drawn')
})

it('passes on a slot that was put together wrongly', () => {
  failure = new SlotAssemblyError('no provider')
  expect(() => render(<ErrorBoundary place="the test" fallback="failed"><Drawn /></ErrorBoundary>)).toThrow('no provider')
})
