/** Terminal status positioning relative to the command's first visual line. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const css = readFileSync(fileURLToPath(new URL('../src/client/TerminalBlock.module.css', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, ' ')

it('centers the status dot on the first command line rather than the wrapped prompt height', () => {
  const state = /\.runState\s*\{([^{}]*)\}/.exec(css)?.[1]
  // The banner's padding, the prompt's, and half of a line.
  expect(state).toContain('top: 21px')
  expect(state).toContain('transform: translateY(-50%)')
})
