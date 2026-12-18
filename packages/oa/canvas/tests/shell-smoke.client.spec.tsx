// @vitest-environment jsdom
// Smoke: the real shell plugin hosts the canvas and a test kind, as in the 1a composition (shell + canvas).
import { act, fireEvent } from '@testing-library/react'
import { expect, it } from 'vitest'
import { themeSnapshot } from '@deepseek-ai/dsh-client-test-runtime'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import * as shell from '@openatelier/shell/client'
import type { CanvasService } from '../src/contract.ts'
import { installCanvas } from '../src/client/plugin.ts'
import { INSTANT_MOTION } from './support/memory-canvas.client.ts'
import { prepareCanvasRuntime } from './support/canvas-ui.client.tsx'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'
import { memoryOutbox } from './support/waiting-writes.client.ts'

function NoteBody({ useComponentInfo }: PropsRuntime<'canvas.component.body'>) {
  const info = useComponentInfo<typeof TEST_NOTE_KIND>()
  return <p data-testid='smoke-note'>{info.component.state.note}</p>
}

it('draws the canvas in the shell stage and its name on the canvas button, and opens a card from the empty-canvas menu', async () => {
  const { runtime, store, storage, menus } = await prepareCanvasRuntime({ standInShell: false })
  runtime.releasePanelInfoSource()
  runtime.ctx.provide('theme', { getTheme: () => themeSnapshot(), overrideTokens: () => () => {} } as never)
  await runtime.mount(shell)
  let release: (() => Promise<void>) | undefined
  let next = 0
  await act(async () => {
    release = await installCanvas(runtime.ctx, store, {
      window, storage, newId: () => `smoke-${String(++next)}`, now: () => 1, motion: INSTANT_MOTION, outbox: memoryOutbox(),
    })
  })
  const canvas = runtime.ctx.get('canvas') as CanvasService
  act(() => {
    canvas.registerType(testNoteType())
    runtime.slots.register({ name: 'canvas.component.body', key: testNoteType().implementation }, NoteBody)
  })
  const view = runtime.renderRoot()
  expect(runtime.slots.entries('root')).toHaveLength(1)
  expect(view.container.querySelector('[data-oa-canvas-name]')?.textContent).toBe('Canvas 1')
  const stage = view.container.querySelector('[data-oa-canvas]')
  if (!(stage instanceof HTMLElement)) throw new Error('the canvas is not in the shell stage')
  await act(async () => {
    await canvas.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'hello' } }, userInitiated: true })
  })
  expect(view.getByTestId('smoke-note').textContent).toBe('hello')
  fireEvent.contextMenu(stage, { clientX: 500, clientY: 400 })
  expect(menus.opened.at(-1)?.target.kind).toBe('canvas')
  await act(async () => { await release?.() })
  expect(view.container.querySelector('[data-oa-canvas]')).toBeNull()
})
