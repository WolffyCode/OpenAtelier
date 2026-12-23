// @vitest-environment jsdom
/** Text a folded block keeps off the page, put there for a find. */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DiffBlock, TerminalBlock, codeToolbarLabels, findInFolded } from '../src/client/index.ts'

const labels = codeToolbarLabels((key: string) => key)
const lines = Array.from({ length: 40 }, (_, index) => index === 20 ? 'the Needle' : `row ${String(index)}`)

afterEach(cleanup)

it.each([
  ['a diff', () => <DiffBlock diffs={[{ path: 'a.txt', oldText: null, newText: lines.join('\n') }]} labels={labels as never} />],
  ['a terminal', () => <TerminalBlock command="ls" cwd="/w" output={lines.join('\n')} exitCode={0} labels={labels as never} />],
])('puts the middle of %s on the page only for words it has, and only where the find looks', (_name, block) => {
  const { container } = render(<><section>{block()}</section><aside>{block()}</aside></>)
  const [here, there] = [container.querySelector('section')!, container.querySelector('aside')!]
  act(() => { findInFolded(here, 'missing') })
  expect(container.querySelector('[hidden]')).toBeNull()
  act(() => { findInFolded(here, 'needle') })
  const middle = here.querySelector('[hidden="until-found"]')!
  expect(middle.textContent).toContain('the Needle')
  expect(there.textContent).not.toContain('Needle')
  fireEvent(middle, new Event('beforematch', { bubbles: true }))
  // Opened where it is, and there still once the find is over.
  expect([middle.isConnected, middle.hasAttribute('hidden')]).toEqual([true, false])
  act(() => { findInFolded(here, '') })
  expect(middle.isConnected).toBe(true)
  const buttons = [...here.querySelectorAll('button[aria-expanded="true"]')]
  fireEvent.click(buttons.at(-1)!)
  expect(here.textContent).not.toContain('Needle')
})

it('finds a word a terminal prints in several colors, in the hidden middle and in a closed block', () => {
  const colored = lines.map((line, index) => index === 20 ? '\u001B[31mNee\u001B[32mdle\u001B[0m' : line).join('\n')
  const { container, getByRole } = render(
    <TerminalBlock command="ls" cwd="/w" output={colored} copyText="ls" exitCode={0} labels={labels as never} />)
  act(() => { findInFolded(container, 'needle') })
  expect(container.querySelector('[hidden="until-found"]')?.textContent).toContain('Needle')
  act(() => { findInFolded(container, '') })
  fireEvent.click(getByRole('button', { name: labels.closeLabel }))
  expect(container.textContent).not.toContain('row 1')
  act(() => { findInFolded(container, 'needle') })
  expect(container.querySelector('[hidden="until-found"]')?.textContent).toContain('Needle')
})
