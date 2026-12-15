// @vitest-environment jsdom
// ⌘W and ⌘R through the real right-Sidebar shortcut path (G6, 0310 §4.4) with the canvas as the page command owner.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import { createSidebarRightController } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/service.ts'
import { registerSidebarShortcuts } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/shortcuts.ts'
import { SidebarRightTabRegistry } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/tab-registry.ts'
import { en as sidebarEn } from '@deepseek-ai/dsh-client-ui-sidebar-right/src/client/locales.ts'
import { en } from '../src/client/locales.ts'
import { resolvePageCommand } from '../src/client/page-commands.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './support/test-note.client.ts'

const releases: (() => void)[] = []
afterEach(() => {
  for (const release of releases.splice(0).reverse()) release()
})

const CLOSE = { code: 'KeyW', meta: true, control: false, alt: false, shift: false, repeat: false, composing: false, defaultPrevented: false }
const REFRESH = { ...CLOSE, code: 'KeyR' }
const PAGE = { target: null, region: 'page', modal: null } as const
const reasons = {
  noFocus: () => en['command.noFocus'],
  closing: () => en['command.closing'],
  noRefresh: () => en['command.noRefresh'],
}

/** A desktop macOS shortcut registry with the right Sidebar's commands and the canvas as page command owner. */
async function desktopWithCanvas(hostPageCommands: boolean | undefined) {
  const harness = canvasHarness()
  harness.model.registerType(testNoteType())
  const tabs = new SidebarRightTabRegistry(new Context())
  const { controller } = createSidebarRightController(tabs, vi.fn(), {
    autoFullscreen: () => false,
    openWithFocus: (_sessionId, open) => { open() },
    closeWithFocus: (_sessionId, _paneId, close) => { close() },
  })
  const registry = new ShortcutRegistry('desktop', 'macos')
  const closeWindow = vi.fn()
  releases.push(registerSidebarShortcuts({ register: command => registry.register(command), runtime: registry.runtime },
    controller, makeTranslate(sidebarEn), closeWindow, { get: () => hostPageCommands }))
  const own = (): (() => void) => controller.registerPageCommandHandler({
    resolve: command => resolvePageCommand(command, harness.model, reasons),
  })
  const press = (gesture: typeof CLOSE) => registry.dispatch(gesture, PAGE, () => {})
  const first = await harness.model.createCard({ first: { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'a' } }, userInitiated: true })
  if (first.status !== 'opened') throw new Error('not opened')
  const second = await harness.model.addComponent(first.cardId, { kind: TEST_NOTE_KIND, mode: 'state', state: { note: 'b' } }, { userInitiated: true })
  if (second.status !== 'opened') throw new Error('not opened')
  return { harness, registry, closeWindow, own, press, cardId: first.cardId, first: first.componentId, second: second.componentId }
}

describe('⌘W and ⌘R on the canvas', () => {
  it('closes the focused tab, then the card with its last tab, and never the window', async () => {
    const { harness, closeWindow, own, press, cardId, first } = await desktopWithCanvas(true)
    releases.push(own())
    expect(press(CLOSE).status).toBe('handled')
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toEqual([first])
    expect(harness.model.focused.getSnapshot()).toEqual({ cardId, componentId: first })
    expect(press(CLOSE).status).toBe('handled')
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.status).toBe('closed')
    expect(press(CLOSE)).toMatchObject({ status: 'blocked', reason: en['command.noFocus'] })
    expect(press(REFRESH)).toMatchObject({ status: 'blocked', reason: en['command.noRefresh'] })
    expect(closeWindow).not.toHaveBeenCalled()
  })

  it('closes one tab while the key is held down', async () => {
    const { harness, own, press } = await desktopWithCanvas(true)
    releases.push(own())
    press(CLOSE)
    press({ ...CLOSE, repeat: true })
    press({ ...CLOSE, repeat: true })
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toHaveLength(1)
  })

  it('keeps the window while the canvas is between owners, and while the configuration has not arrived', async () => {
    const { harness, closeWindow, own, press } = await desktopWithCanvas(true)
    const release = own()
    release()
    expect(press(CLOSE)).toMatchObject({ status: 'blocked' })
    releases.push(own())
    expect(press(CLOSE).status).toBe('handled')
    await settle()
    expect(harness.model.cards.getSnapshot()[0]?.componentIds).toHaveLength(1)
    const early = await desktopWithCanvas(undefined)
    expect(early.press(CLOSE)).toMatchObject({ status: 'blocked' })
    expect(closeWindow).not.toHaveBeenCalled()
    expect(early.closeWindow).not.toHaveBeenCalled()
  })

  it('runs a native menu Close once', async () => {
    const { harness, registry, closeWindow, own, first } = await desktopWithCanvas(true)
    releases.push(own())
    registry.invoke('page.close' as never, PAGE)
    await settle()
    expect(harness.model.cards.getSnapshot()[0]).toMatchObject({ status: 'open', componentIds: [first] })
    expect(closeWindow).not.toHaveBeenCalled()
  })
})
