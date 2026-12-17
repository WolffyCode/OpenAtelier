import { describe, expect, it, vi } from 'vitest'
import { resolvePageCommand } from '../src/client/page-commands.ts'
import { ValueSource } from '../src/client/observable.ts'
import { StageController } from '../src/client/stage.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { recordingClosing } from './support/card-closing.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const reasons = { noFocus: () => 'no focus', closing: () => 'closing', noRefresh: () => 'no refresh' }

/** ⌘W's target as the plugin hands it over: the stage's, closing the way a tab's × does. */
function pageTargetOf(harness: ReturnType<typeof canvasHarness>) {
  const menus = { open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null) }
  const closing = recordingClosing().services
  const stage = new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), menus, closing)
  return stage.pageCommandTarget()
}

async function focusedTabs() {
  const harness = canvasHarness()
  harness.model.registerType(testNoteType())
  const first = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true })
  if (first.status !== 'opened') throw new Error('not opened')
  const second = await harness.model.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: true })
  if (second.status !== 'opened') throw new Error('not opened')
  return { harness, target: pageTargetOf(harness), cardId: first.cardId, first: first.componentId, second: second.componentId }
}

describe('page commands on the canvas', () => {
  it('blocks refresh and a close with nothing focused, so the window never closes', () => {
    const target = pageTargetOf(canvasHarness())
    expect(resolvePageCommand('refresh', target, reasons)).toEqual({ status: 'blocked', reason: 'no refresh' })
    expect(resolvePageCommand('close', target, reasons)).toEqual({ status: 'blocked', reason: 'no focus' })
  })

  it('closes the focused tab once however often the decision runs', async () => {
    const { harness, target, cardId, first, second } = await focusedTabs()
    const resolution = resolvePageCommand('close', target, reasons)
    if (resolution.status !== 'handled') throw new Error('not handled')
    resolution.run()
    resolution.run()
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toEqual([first])
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId, componentId: first })
    expect(harness.model.component(second)).toBeUndefined()
  })

  it('blocks while the focused tab is closing and does nothing when focus moved before running', async () => {
    const { harness, target, cardId, first, second } = await focusedTabs()
    const resolution = resolvePageCommand('close', target, reasons)
    await harness.model.selectTab(cardId, first)
    harness.model.focus({ cardId, componentId: first }, false)
    if (resolution.status !== 'handled') throw new Error('not handled')
    resolution.run()
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toEqual([first, second])
    const closing = harness.model.close(first)
    expect(resolvePageCommand('close', target, reasons)).toEqual({ status: 'blocked', reason: 'closing' })
    await closing
  })

  it('leaves both cards alone when focus moved to another card before running', async () => {
    const { harness, target, cardId, first, second } = await focusedTabs()
    const resolution = resolvePageCommand('close', target, reasons)
    const other = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'c' } }, userInitiated: true })
    if (other.status !== 'opened') throw new Error('not opened')
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId: other.cardId, componentId: other.componentId })
    if (resolution.status !== 'handled') throw new Error('not handled')
    resolution.run()
    await settle()
    const cards = harness.model.cards.getSnapshot()
    expect(cards.find(card => card.id === cardId)?.componentIds).toEqual([first, second])
    expect(cards.find(card => card.id === other.cardId)).toMatchObject({ status: 'open', componentIds: [other.componentId] })
  })

  it('takes no ⌘W for a focused tab a waiting tab has covered, without any record changing (N2)', async () => {
    const { harness, target, cardId, second } = await focusedTabs()
    const waiting = harness.model.addComponent(cardId, { kind: TEST_NOTE_KIND, mode: 'init', init: () => new Promise(() => {}) }, { userInitiated: false })
    await settle()
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId, componentId: second })
    expect(resolvePageCommand('close', target, reasons)).toEqual({ status: 'blocked', reason: 'no focus' })
    void waiting
  })

  it('closes nothing when a waiting tab covers the focused one between deciding ⌘W and running it (N2)', async () => {
    const { harness, target, cardId, first, second } = await focusedTabs()
    const resolution = resolvePageCommand('close', target, reasons)
    if (resolution.status !== 'handled') throw new Error('not handled')
    const waiting = harness.model.addComponent(cardId, { kind: TEST_NOTE_KIND, mode: 'init', init: () => new Promise(() => {}) }, { userInitiated: false })
    await settle()
    resolution.run()
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toEqual([first, second])
    void waiting
  })

  it('reports a close that fails', async () => {
    const { harness, target } = await focusedTabs()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    harness.failures.push(new Error('disk full'))
    const resolution = resolvePageCommand('close', target, reasons)
    if (resolution.status !== 'handled') throw new Error('not handled')
    resolution.run()
    await settle()
    expect(error).toHaveBeenCalledWith('canvas: a card change failed', expect.any(Error))
    error.mockRestore()
  })
})
