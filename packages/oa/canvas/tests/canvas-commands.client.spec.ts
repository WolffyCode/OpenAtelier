import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ShortcutContext } from '@deepseek-ai/dsh-client-shortcuts/client'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import type { CanvasesService } from '../src/canvases-contract.ts'
import { cameraCommands } from '../src/client/camera-commands.ts'
import { CANVAS_LIST_COMMANDS } from '../src/canvases-contract.ts'
import { canvasListCommands } from '../src/client/canvas-commands.ts'
import type { StageController } from '../src/client/stage.ts'
import type { CanvasId } from '../src/types.ts'

const label = () => 'label'
const copy = { openSwitcher: label, createDefault: label, askRemove: label, openCreating: label }

function fakeCanvases() {
  return {
    current: { getSnapshot: () => brandString<CanvasId>('shown'), subscribe: () => () => {} },
    openSwitcher: vi.fn(),
    createDefault: vi.fn(async () => brandString<CanvasId>('new')),
    askRemove: vi.fn(),
    openCreating: vi.fn(),
  }
}

describe('the canvas list keys (C7, spec 画布交互 §6.1)', () => {
  it('registers on every platform DSH runs on, next to the camera keys, with no default clashing', () => {
    const cameraCopy = {
      zoomIn: label, zoomOut: label, actualSize: label, fitAll: label, revealFocused: label, maximized: label, noFocus: label,
    }
    const camera = cameraCommands({} as StageController, cameraCopy)
    for (const runtime of ['desktop', 'web'] as const) {
      for (const platform of ['macos', 'windows', 'linux'] as const) {
        const registry = new ShortcutRegistry(runtime, platform)
        for (const command of [...camera, ...canvasListCommands(fakeCanvases() as unknown as CanvasesService, copy)]) {
          expect(() => registry.register(command)).not.toThrow()
        }
      }
    }
  })

  it('keeps ⇧⌘J ⇧⌘E ⇧⌘⌫ on the desktop, ⌥⇧⌘⌫ on the web, and no delete key on Linux', () => {
    const commands = canvasListCommands(fakeCanvases() as unknown as CanvasesService, copy)
    const defaultsOf = (id: string) => commands.find(command => command.id === id)?.defaults
    expect(defaultsOf(CANVAS_LIST_COMMANDS.openSwitcher)?.['web:macos']).toEqual({ code: 'KeyJ', modifiers: ['primary', 'shift'] })
    expect(defaultsOf(CANVAS_LIST_COMMANDS.createDefault)?.['desktop:macos']).toEqual({ code: 'KeyE', modifiers: ['primary', 'shift'] })
    const remove = defaultsOf(CANVAS_LIST_COMMANDS.askRemove)
    expect(remove?.['desktop:macos']).toEqual({ code: 'Backspace', modifiers: ['primary', 'shift'] })
    expect(remove?.['web:macos']).toEqual({ code: 'Backspace', modifiers: ['primary', 'shift', 'alt'] })
    expect(remove?.['desktop:linux']).toBeUndefined()
  })

  it('only changes the canvas list: open the switcher, make a canvas, ask about the canvas shown, open the naming card', () => {
    const canvases = fakeCanvases()
    const run = (id: string) => {
      const command = canvasListCommands(canvases as unknown as CanvasesService, copy).find(candidate => candidate.id === id)
      const resolved = command?.resolve({} as ShortcutContext)
      if (resolved?.status !== 'handled') throw new Error('not handled')
      resolved.run()
    }
    run(CANVAS_LIST_COMMANDS.openSwitcher)
    run(CANVAS_LIST_COMMANDS.createDefault)
    run(CANVAS_LIST_COMMANDS.askRemove)
    run(CANVAS_LIST_COMMANDS.openCreating)
    expect(canvases.openCreating).toHaveBeenCalledOnce()
    // 「新建画布…」 has no key of its own; it is in the command list.
    const commands = canvasListCommands(canvases as unknown as CanvasesService, copy)
    expect(commands.find(command => command.id === CANVAS_LIST_COMMANDS.openCreating)?.defaults).toEqual({})
    expect(canvases.openSwitcher).toHaveBeenCalledOnce()
    expect(canvases.createDefault).toHaveBeenCalledOnce()
    expect(canvases.askRemove).toHaveBeenCalledWith('shown')
  })
})
