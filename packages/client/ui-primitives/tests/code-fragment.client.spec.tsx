// @vitest-environment jsdom
// The frames draw with the viewers their owner has: the file editor's in a conversation, plain text without one.
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import {
  CodeBlock, CodeFragmentProvider, CodeLines, ReadBlock, languageForPath, type CodeFragmentViews, type SelectCodeFragment,
} from '../src/client/index.ts'
import { codeToolbarLabels, readBlockLabels } from './labels.client.ts'

afterEach(cleanup)

const code = (props: { code: string; lang?: string; streaming?: boolean }): ReactNode => (
  <CodeBlock {...props} copyLabel="复制" copiedLabel="复制成功" toolbarLabels={codeToolbarLabels} />
)
const colored: CodeFragmentViews = {
  lines: ({ name, ...input }) => <CodeLines {...input} lang={languageForPath(name)} />,
}
const within = (select: SelectCodeFragment, children: ReactNode): ReactNode => (
  <CodeFragmentProvider select={select}>{children}</CodeFragmentProvider>
)
const isColored = (container: HTMLElement): boolean => container.querySelector('span[style*="--dsw-code-"]') !== null

describe('viewers of a conversation\'s code', () => {
  it('are chosen by the language, under the name of a file the editor would open', () => {
    const asked: string[] = []
    const select: SelectCodeFragment = (name) => {
      asked.push(name)
      return colored
    }
    for (const lang of ['typescript', 'tsx', 'python', 'json', 'mermaid']) render(within(select, code({ code: 'x = 1', lang })))
    expect(asked).toEqual(['fragment.ts', 'fragment.tsx', 'fragment.py', 'fragment.json', 'fragment.mermaid'])
  })

  it('leave the text plain and whole when there is none', () => {
    const { container } = render(within(() => undefined, code({ code: 'const a = 1\nconst b = 2', lang: 'ts' })))
    expect(isColored(container)).toBe(false)
    expect(container.querySelector('pre')?.textContent).toBe('const a = 1\nconst b = 2')
    expect(screen.getByRole('button', { name: '复制' })).toBeTruthy()
  })

  it('change what is shown as soon as the owner selects others', () => {
    const block = code({ code: 'const a = 1', lang: 'ts' })
    const view = render(within(() => colored, block))
    expect(isColored(view.container)).toBe(true)
    view.rerender(within(() => ({ lines: () => <b>drawn elsewhere</b> }), block))
    expect(screen.getByText('drawn elsewhere')).toBeTruthy()
    view.rerender(within(() => undefined, block))
    expect(isColored(view.container)).toBe(false)
  })

  it('get the plain text to show in their place', () => {
    render(within(() => ({ lines: (_input, plain) => plain }), code({ code: 'const a = 1', lang: 'ts' })))
    expect(screen.getByText('const a = 1')).toBeTruthy()
  })

  it('draw a read file by its own name, with its line numbers', () => {
    const asked: string[] = []
    const select: SelectCodeFragment = (name) => {
      asked.push(name)
      return colored
    }
    const lines = [{ number: 41, text: 'const a = 1' }, { number: 42, text: 'const b = 2' }]
    const { container } = render(within(select, <ReadBlock label="src/a.ts" lang="ts" lines={lines} totalLines={2} labels={readBlockLabels} />))
    expect(asked).toEqual(['src/a.ts'])
    expect([...container.querySelectorAll('[class*="_gutter_"]')].map(cell => cell.textContent)).toEqual(['41', '42'])
    expect(isColored(container)).toBe(true)
  })
})

describe('a laid-out text', () => {
  const views: CodeFragmentViews = { ...colored, document: ({ text }) => <article>{text.length} characters</article> }

  it('is read first, and its source is one press away', () => {
    const { container } = render(within(() => views, code({ code: '# Tree', lang: 'md' })))
    expect(screen.getByText('6 characters')).toBeTruthy()
    expect(screen.queryByRole('button', { name: '自动换行' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '源码' }))
    expect(container.querySelector('pre')?.textContent).toBe('# Tree')
    expect(screen.getByRole('button', { name: '自动换行' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '预览' }))
    expect(screen.getByText('6 characters')).toBeTruthy()
  })

  it('is cut short when it is long, unless it was read while it was written', () => {
    const text = Array.from({ length: 21 }, (_, index) => `line ${index}`).join('\n')
    const view = render(within(() => views, code({ code: text, lang: 'md', streaming: true })))
    expect(screen.queryByRole('button', { name: '展开全部' })).toBeNull()
    const settled = within(() => views, code({ code: text, lang: 'md' }))
    view.rerender(settled)
    expect(view.container.querySelector('[aria-expanded="true"]')?.textContent).toBe('收起')
    view.unmount()
    const reopened = render(settled)
    const all = screen.getByRole('button', { name: '展开全部' })
    expect(all.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(all)
    expect(reopened.container.querySelector('[aria-expanded="true"]')?.textContent).toBe('收起')
  })

  it('is uncovered at once by a find that goes to words in it', () => {
    const text = Array.from({ length: 21 }, (_, index) => `line ${index}`).join('\n')
    const { container } = render(within(() => views, code({ code: text, lang: 'md' })))
    expect(container.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false')
    screen.getByText(`${text.length} characters`).dispatchEvent(new Event('beforematch', { bubbles: true }))
    expect(container.querySelector('[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true')
  })
})
