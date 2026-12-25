/** Where inline code and file links break, in a real browser: jsdom has no lines. */
import { join } from 'node:path'
import { chromium, type Browser, type Page } from 'playwright'
import { build } from 'vite'
import tsconfigPaths from 'vite-tsconfig-paths'
import { afterAll, beforeAll, expect, it } from 'vitest'
import type {} from './gallery/inline-code-window.d.ts'

/** The reply's column in a wide card, in a new one and in the narrowest. */
const WIDTHS = [608, 408, 228] as const
const NARROWEST = 228
const LONG_PATH = 'packages/oa/settings-roles/src/client/components/role-editor/skills-tab.module.css'

let browser: Browser | undefined
let page: Page

beforeAll(async () => {
  const result = await build({
    configFile: false, root: join(import.meta.dirname, '..'), logLevel: 'error',
    plugins: [tsconfigPaths({ projects: [join(import.meta.dirname, '../../../../tsconfig.base.json')] })],
    oxc: { jsx: { runtime: 'automatic', development: false } },
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    build: { write: false, minify: false, lib: {
      entry: join(import.meta.dirname, 'gallery/inline-code.client.tsx'), name: 'InlineCode', formats: ['iife'],
    } },
  })
  if ('on' in result) throw new Error('expected an in-memory build')
  const outputs = (Array.isArray(result) ? result : [result]).flatMap(bundle => bundle.output)
  const script = outputs.flatMap(item => item.type === 'chunk' ? [item.code] : []).join('\n')
  const css = outputs.flatMap((item) => {
    if (item.type !== 'asset' || !item.fileName.endsWith('.css')) return []
    return [typeof item.source === 'string' ? item.source : new TextDecoder().decode(item.source)]
  }).join('\n')
  browser = await chromium.launch({ headless: true })
  page = await browser.newPage({ colorScheme: 'dark' })
  await page.route('http://inline-code.test/', route => route.fulfill({
    contentType: 'text/html; charset=utf-8',
    body: `<!doctype html><style>${css}</style><body style="margin:16px"><div id="root"></div><script>${script}</script></body>`,
  }))
  await page.goto('http://inline-code.test/')
}, 60_000)

afterAll(() => browser?.close())

/** Draw a reply and read each line of each inline code or file link in it. */
async function linesOf(text: string, width: number, selector = ':not(pre) > code', variant: 'body' | 'compact' = 'body'): Promise<string[][]> {
  await page.evaluate(([reply, columnWidth, look]) => {
    window.oaShowReply?.(reply, columnWidth, look)
  }, [text, width, variant] as const)
  const drawn = page.locator(`#root ${selector}`)
  await drawn.first().waitFor()
  return drawn.evaluateAll(elements => elements.map((element) => {
    const lines: string[] = []
    const range = document.createRange()
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
    let top: number | undefined
    for (let node = texts.nextNode(); node !== null; node = texts.nextNode()) {
      const written = node.textContent ?? ''
      for (let index = 0; index < written.length; index++) {
        range.setStart(node, index)
        range.setEnd(node, index + 1)
        const charTop = Math.round(range.getBoundingClientRect().top)
        if (charTop !== top) lines.push('')
        top = charTop
        lines.push((lines.pop() ?? '') + written.charAt(index))
      }
    }
    return lines
  }))
}

it.each(WIDTHS)('keeps names that fit a line whole in a column of %i', async (width) => {
  const names = ['session.ts', 'refresh.ts', 'my-file.config.ts:42', '.env', 'src/auth/session-store.ts']
  const reply = `改了 ${names.map(name => `\`${name}\``).join(' 和 ')}，测试都过了。`
  expect(await linesOf(reply, width)).toEqual(names.map(name => [name]))
  expect(await linesOf(reply, width, ':not(pre) > code', 'compact')).toEqual(names.map(name => [name]))
})

it('keeps short names whole in a table cell', async () => {
  const table = '| 文件 | 做什么 |\n|---|---|\n| `session.ts` | 从配置里读 `expiresIn`，再交给 `refresh.ts` |'
  expect(await linesOf(table, NARROWEST, 'td code')).toEqual([['session.ts'], ['expiresIn'], ['refresh.ts']])
})

it.each([
  ['inline code', `\`${LONG_PATH}\``, ':not(pre) > code'],
  ['a table cell', `| 文件 | 说明 |\n|---|---|\n| \`${LONG_PATH}\` | 样式 |`, 'td code'],
  ['a file link', `[${LONG_PATH}](${LONG_PATH})`, 'p button'],
])('breaks a path too long for a line after / . or - in %s', async (_place, reply, selector) => {
  for (const width of WIDTHS) {
    const [lines = []] = await linesOf(reply, width, selector)
    expect(lines.join('')).toBe(LONG_PATH)
    for (const line of lines.slice(0, -1)) expect(line).toMatch(/[/.-]$/u)
  }
})

it('keeps the spaces of a command around the file it names', async () => {
  await linesOf('`vim src/client/session.ts:42 now`', WIDTHS[0])
  const gaps = await page.locator('#root code').evaluate((code) => {
    const link = code.querySelector('button')
    const after = link?.nextSibling
    if (link === null || after == null) return undefined
    const range = document.createRange()
    range.setStart(after, 1)
    range.setEnd(after, 2)
    return range.getBoundingClientRect().left - link.getBoundingClientRect().right
  })
  expect(gaps).toBeGreaterThan(3)
})
