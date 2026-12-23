// @vitest-environment jsdom
/** What a conversation makes a link of without link syntax: whole names only, as they are spelled. */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MarkdownDelegateProvider, TerminalBlock } from '../src/client/index.ts'
import { literalLinks } from '../src/client/markdown/literal-links.ts'
import { terminalBlockLabels } from './labels.client.ts'
import { MarkdownText } from './markdown-test-components.tsx'

afterEach(cleanup)

/** Each link as `spelling → destination`. */
function linksIn(text: string): string[] {
  return literalLinks(text).map((link) => {
    const destination = link.kind === 'url' ? link.href : `${link.path}#${String(link.line)}`
    return `${text.slice(link.start, link.end)} → ${destination}`
  })
}

/** Draw a command's output, open every link of it, and tell what was asked for. */
function openAll(output: string, command = 'eslint', cwd: string | undefined = '/repo/packages/a') {
  const openFile = vi.fn()
  const openExternalLink = vi.fn()
  const { container } = render(<MarkdownDelegateProvider openFile={openFile} openExternalLink={openExternalLink}>
    <TerminalBlock command={command} cwd={cwd} output={output} exitCode={0} labels={terminalBlockLabels} />
  </MarkdownDelegateProvider>)
  const links = [...container.querySelectorAll('[data-terminal-output] a, [data-terminal-output] button, [data-terminal-output] [role="link"]')]
  for (const link of links) fireEvent.click(link)
  return { container, files: openFile.mock.calls, urls: openExternalLink.mock.calls.flat(), spellings: links.map(link => link.textContent) }
}

describe('literal links', () => {
  it.each([
    ['Error at src/app.ts:42:5, then', ['src/app.ts:42:5 → src/app.ts#42']],
    ['at f (/repo/src/a.ts:12:5)', ['/repo/src/a.ts:12:5 → /repo/src/a.ts#12']],
    ['src/a.ts:12:const x', ['src/a.ts:12 → src/a.ts#12']],
    ['/usr/bin/tsc: src/a.ts:3', ['src/a.ts:3 → src/a.ts#3']],
    ['and/or\nsrc/a.ts:3', ['src/a.ts:3 → src/a.ts#3']],
    ['docs/a%20b.md:3', ['docs/a%20b.md:3 → docs/a%20b.md#3']],
    ['Local: http://localhost:5173/', ['http://localhost:5173/ → http://localhost:5173/']],
    ['(see https://example.com/a_(b)).', ['https://example.com/a_(b)) → https://example.com/a_(b))']],
    ['127.0.0.1:5173 and 0.0.0.0:3000.', ['127.0.0.1:5173 → http://127.0.0.1:5173', '0.0.0.0:3000 → http://0.0.0.0:3000']],
    ['localhost:5173/dev', ['localhost:5173/dev → http://localhost:5173/dev']],
  ])('finds what %j names', (text, links) => {
    expect(linksIn(text)).toEqual(links)
  })

  it.each([
    'at /Users/me/My Project/src/app.ts:42:5', 'in ~/My Big Project/src/app.ts:42', 'src/My File/app.ts:3', 'My\\ Project/src/app.ts:3',
    '"My Project/src/app.ts:3"', 'user@host.com:22', 'example.com:8080', 'v1.2.3:4', '999.1.1.1:80', 'localhost:5173@evil.com',
    'http://a.com@evil.com/', '//evil/share/a.ts:3', 'src/a.ts:0', 'localhost:99999', 'file:///repo/src/a.ts:3', 'javascript:alert(1)',
  ])('leaves %j alone', (text) => {
    expect(linksIn(text)).toEqual([])
  })

  it('reads a very long line at once', () => {
    const started = performance.now()
    for (const part of ['a.', '/a ', 'src/a.ts:3 ', '"a/', '.-/']) literalLinks(`:${part.repeat(40_000)}`)
    expect(performance.now() - started).toBeLessThan(2000)
  })

  it('opens an inline path as it is spelled, without decoding it', () => {
    const openFile = vi.fn()
    const { getByText } = render(<MarkdownDelegateProvider openFile={openFile}>
      <MarkdownText text={'`docs/a%20b.md` and `src/foo#bar.ts`'} />
    </MarkdownDelegateProvider>)
    fireEvent.click(getByText('docs/a%20b.md'))
    fireEvent.click(getByText('src/foo#bar.ts'))
    expect(openFile.mock.calls.map(([path]) => path as string)).toEqual(['docs/a%20b.md', 'src/foo#bar.ts'])
  })
})

describe('links in command output', () => {
  it('opens a relative path from the directory the command ran in, and an absolute one as it is', () => {
    const { files } = openAll('src/index.ts:12:5\n../b/x.ts:3\n/elsewhere/y.ts:4')
    expect(files).toEqual([
      ['/repo/packages/a/src/index.ts', { line: 12 }], ['/repo/packages/a/../b/x.ts', { line: 3 }], ['/elsewhere/y.ts', { line: 4 }],
    ])
  })

  it.each([
    ['eslint', undefined], ['eslint', 'packages/a'], ['cd packages/a && eslint', '/repo'], ['git pull; pushd x\neslint', '/repo'],
    ['pnpm --filter a build', '/repo'], ['make -C a', '/repo'],
  ])('makes no link of a relative path when %j run in %j may print it from elsewhere', (command, cwd) => {
    const { container } = render(<MarkdownDelegateProvider openFile={vi.fn()}>
      <TerminalBlock command={command} cwd={cwd} output="src/index.ts:12:5" exitCode={0} labels={terminalBlockLabels} />
    </MarkdownDelegateProvider>)
    expect(container.querySelector('[data-terminal-output]')?.textContent).toBe('src/index.ts:12:5')
    expect(container.querySelector('[data-terminal-output] a, [data-terminal-output] button')).toBeNull()
  })

  it('knows a position and an address whose parts are colored differently, and keeps the colors', () => {
    const { container, files, urls, spellings } = openAll(
      '\x1b[96msrc/a.ts\x1b[0m:\x1b[93m12\x1b[0m:\x1b[93m5\x1b[0m - error\n  Local: \x1b[36mhttp://localhost:\x1b[1m5173\x1b[22m/\x1b[39m',
    )
    expect(files).toEqual([['/repo/packages/a/src/a.ts', { line: 12 }]])
    expect(urls).toEqual(['http://localhost:5173/'])
    expect(spellings).toEqual(['src/a.ts:12:5', 'http://localhost:5173/'])
    expect(container.querySelector('[data-terminal-output]')?.textContent).toBe('src/a.ts:12:5 - error  Local: http://localhost:5173/')
    expect(container.querySelectorAll('[data-terminal-output] span[style]').length).toBeGreaterThanOrEqual(5)
  })
})
