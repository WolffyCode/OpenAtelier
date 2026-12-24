// @vitest-environment jsdom
/** Code blocks take their theme, line numbers and wrapping from whoever owns the part of the page they stand in. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { DEFAULT_CODE_LOOK, type CodeLook } from '@deepseek-ai/dsh-util-code-language'
import { AppearanceScope, CodeLookProvider } from '../src/client/code-look.tsx'
import { CodeBlock } from '../src/client/markdown/CodeBlock.tsx'
import { DiffBlock } from '../src/client/DiffBlock.tsx'
import { ReadBlock } from '../src/client/ReadBlock.tsx'
import { codeToolbarLabels } from '../src/client/CodeFrame.tsx'

afterEach(cleanup)

const labels = { ...codeToolbarLabels(key => key), copy: 'copy', copied: 'copied', window: () => '' }

function Blocks() {
  return <>
    <CodeBlock code={'const a = 1\nconst b = 2'} lang="ts" toolbarLabels={labels} copyLabel="copy" copiedLabel="copied" />
    <DiffBlock diffs={[{ path: 'a.ts', oldText: 'a\nb', newText: 'a\nc', starts: { old: 40, new: 41 } }]} labels={labels} />
    <ReadBlock lines={[{ number: 7, text: 'x' }]} totalLines={1} labels={labels} />
  </>
}

function draw(change: Partial<CodeLook> = {}) {
  return <CodeLookProvider look={{ ...DEFAULT_CODE_LOOK, ...change }}><Blocks /></CodeLookProvider>
}

const wrapped = (container: HTMLElement) => [...container.querySelectorAll('[data-code-wrap]')].map(block => block.getAttribute('data-code-wrap'))

it('wraps every block as the owner says, except one the reader switched', () => {
  const { container, rerender } = render(draw())
  expect(wrapped(container)).toEqual(['false', 'false', 'false'])
  rerender(draw({ wrap: true }))
  expect(wrapped(container)).toEqual(['true', 'true', 'true'])
  const [first] = screen.getAllByRole('button', { name: 'codeBlock.wrap' })
  if (first === undefined) throw new Error('the code block has no wrapping action')
  fireEvent.click(first)
  expect(wrapped(container)).toEqual(['false', 'true', 'true'])
  rerender(draw({ wrap: false }))
  rerender(draw({ wrap: true }))
  expect(wrapped(container)).toEqual(['false', 'true', 'true'])
})

it('numbers code, changes and files as the owner says', () => {
  const { container, rerender } = render(draw())
  const numbers = () => [...container.querySelectorAll('[data-number]')].map(row => row.getAttribute('data-number'))
  expect(container.querySelector('[data-line-numbers]')).not.toBeNull()
  // The removed line has the old file's number.
  expect(numbers()).toEqual(['41', '41', '42'])
  expect(container.querySelector('[data-code-gutter]')).toBeNull()
  rerender(draw({ lineNumbers: false }))
  expect(container.querySelector('[data-line-numbers]')).toBeNull()
  expect(numbers()).toEqual([])
  expect(container.querySelector('[data-read]')?.getAttribute('data-code-gutter')).toBe('none')
})

it('leaves lines unnumbered whose place in the file is not known, and numbers a new file from its start', () => {
  const { container } = render(<>
    <DiffBlock diffs={[{ path: 'a.ts', oldText: 'a', newText: 'b' }]} labels={labels} />
    <DiffBlock diffs={[{ path: 'new.ts', oldText: null, newText: 'a\nb' }]} labels={labels} />
  </>)
  expect([...container.querySelectorAll('[data-number]')].map(row => row.getAttribute('data-number'))).toEqual(['1', '2'])
})

it('goes on numbering after the hidden middle of a long block', () => {
  const code = Array.from({ length: 40 }, (_, index) => `line ${String(index + 1)}`).join('\n')
  const { container } = render(<CodeBlock code={code} lang="none" toolbarLabels={labels} copyLabel="copy" copiedLabel="copied" />)
  const parts = [...container.querySelectorAll('pre')]
  expect(parts.map(part => part.textContent?.split('\n')[0])).toEqual(['line 1', 'line 33'])
  expect(parts[1]?.closest<HTMLElement>('[style*="lines-before"]')?.style.getPropertyValue('--dsl-code-block-lines-before')).toBe('32')
})

it('puts a component\'s own sizes on the element around it', () => {
  const { container } = render(<AppearanceScope className="body" look={{ variables: { '--dsh-code-font-size': '15px' }, code: { ...DEFAULT_CODE_LOOK, wrap: true } }}>
    <Blocks />
  </AppearanceScope>)
  const scope = container.querySelector<HTMLElement>('[data-appearance-scope]')
  expect(scope?.className).toBe('body')
  expect(scope?.style.getPropertyValue('--dsh-code-font-size')).toBe('15px')
  expect(wrapped(container)).toEqual(['true', 'true', 'true'])
})
