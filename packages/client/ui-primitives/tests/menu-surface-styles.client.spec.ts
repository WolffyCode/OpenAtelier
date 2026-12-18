/** The shared way every menu opens and closes (OpenAtelier G2), as the stylesheet and the shared timings say it. */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { MENU_TRANSITION_MS } from '../src/client/MenuSurface.tsx'

const sheet = readFileSync(fileURLToPath(new URL('../src/client/MenuSurface.module.css', import.meta.url)), 'utf8')

it('opens every menu in 140ms sliding 4px from its side and closes it in 100ms, only fading with reduced motion', () => {
  expect(MENU_TRANSITION_MS).toMatchObject({ enter: 140, dismiss: 100 })
  expect(sheet).toContain('.backing { --dsh-menu-enter-from: -4px; }')
  expect(sheet).toContain('.backing[data-menu-opens-above] { --dsh-menu-enter-from: 4px; }')
  const reduced = sheet.slice(sheet.indexOf('@media (prefers-reduced-motion: reduce)'))
  expect(reduced.replaceAll(/\s+/gu, ' ')).toContain(
    ".surface[data-menu-phase='enter'] > *, .backing[data-menu-phase='enter'] { animation-name: dsh-context-menu-fade-in; }",
  )
  expect(sheet).toContain('@keyframes dsh-context-menu-fade-in { from { opacity: 0; } to { opacity: 1; } }')
})
