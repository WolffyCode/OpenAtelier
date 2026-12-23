/** The table's stylesheet as the build writes it. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { transform } from 'lightningcss'
import { expect, it } from 'vitest'

const FILE = fileURLToPath(new URL('../src/client/markdown/MarkdownTable.module.css', import.meta.url))

it('keeps the timeline that moves a wide table\'s heading apart from its animation, which browsers need', () => {
  const built = transform({ filename: FILE, code: readFileSync(FILE), minify: true }).code.toString()
  const heading = /\.over \.scroll thead\{([^}]*)\}/u.exec(built)?.[1]?.split(';')
  expect(heading).toEqual(expect.arrayContaining(['animation-name:head-stays', 'animation-timeline:--md-table']))
  expect(built).not.toMatch(/animation:[^;}]*--md-table/u)
})
