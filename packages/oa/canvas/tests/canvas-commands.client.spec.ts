import { describe, expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ShortcutContext } from '@deepseek-ai/dsh-client-shortcuts/client'
import { ShortcutRegistry } from '@deepseek-ai/dsh-client-shortcuts/src/client/registry.ts'
import { CAMERA_COMMANDS, cameraCommands } from '../src/client/camera-commands.ts'
import { CANVAS_LIST_COMMANDS } from '../src/canvases-contract.ts'
import { canvasListCommands } from '../src/client/canvas-commands.ts'
import type { StageController } from '../src/client/stage.ts'
import type { CanvasId } from '../src/types.ts'

const label = () => 'label'
const copy = { openSwitcher: label, createDefault: label, askRemove: label, openCreating: label, openRenaming: label }
const cameraCopy = {
  zoomIn: label, zoomOut: label, zoomInKeypad: label, zoomOutKeypad: label, actualSize: label, fitAll: label,
  revealFocused: label, maximized: label, noFocus: label,
  pan: { left: label, right: label, up: label, down: label },
}
const keyPan = { press: vi.fn() }

function fakeCanvases() {
  return {
    current: { getSnapshot: () => brandString<CanvasId>('shown'), subscribe: () => () => {} },
    openSwitcher: vi.fn(),
    createDefault: vi.fn(async () => brandString<CanvasId>('new')),
    askRemove: vi.fn(),
    openCreating: vi.fn(),
    openRenaming: vi.fn(),
  }
}

describe('the canvas list keys (C7, spec 画布交互 §6.1)', () => {
  it('registers on every platform DSH runs on, next to the camera keys, with no default clashing', () => {
    const camera = cameraCommands({} as StageController, keyPan, cameraCopy)
    for (const runtime of ['desktop', 'web'] as const) {
      for (const platform of ['macos', 'windows', 'linux'] as const) {
        const registry = new ShortcutRegistry(runtime, platform)
        for (const command of [...camera, ...canvasListCommands(fakeCanvases(), copy)]) {
          expect(() => registry.register(command)).not.toThrow()
        }
      }
    }
  })

  it('registers each canvas and camera command with its icon, for the search panel\'s commands (S12 图 06)', () => {
    const camera = cameraCommands({} as StageController, keyPan, cameraCopy)
    const icons = Object.fromEntries([...camera, ...canvasListCommands(fakeCanvases(), copy)].map(command => [command.id, command.icon]))
    expect(icons).toEqual({
      'canvas.zoomIn': 'oi/general/zoomIn', 'canvas.zoomOut': 'oi/general/zoomOut',
      'canvas.zoomInKeypad': 'oi/general/zoomIn', 'canvas.zoomOutKeypad': 'oi/general/zoomOut', 'canvas.actualSize': 'general/refresh',
      'canvas.fitAll': 'image/fitContent', 'canvas.revealFocused': 'general/locate',
      'canvas.panLeft': 'arrow-left', 'canvas.panRight': 'arrow-right', 'canvas.panUp': 'arrow-up', 'canvas.panDown': 'arrow-down',
      'canvas.openSwitcher': 'canvas-default', 'canvas.createDefault': 'general/add', 'canvas.askRemove': 'general/delete',
      'canvas.openCreating': 'general/add', 'canvas.openRenaming': 'general/edit',
    })
  })

  it('keeps ⇧⌘J ⇧⌘E ⇧⌘⌫ on the desktop, ⌥⇧⌘⌫ on the web, and no delete key on Linux', () => {
    const commands = canvasListCommands(fakeCanvases(), copy)
    const defaultsOf = (id: string) => commands.find(command => command.id === id)?.defaults
    expect(defaultsOf(CANVAS_LIST_COMMANDS.openSwitcher)?.['web:macos']).toEqual({ code: 'KeyJ', modifiers: ['primary', 'shift'] })
    expect(defaultsOf(CANVAS_LIST_COMMANDS.createDefault)?.['desktop:macos']).toEqual({ code: 'KeyE', modifiers: ['primary', 'shift'] })
    const remove = defaultsOf(CANVAS_LIST_COMMANDS.askRemove)
    expect(remove?.['desktop:macos']).toEqual({ code: 'Backspace', modifiers: ['primary', 'shift'] })
    expect(remove?.['web:macos']).toEqual({ code: 'Backspace', modifiers: ['primary', 'shift', 'alt'] })
    expect(remove?.['desktop:linux']).toBeUndefined()
  })

  it('only changes the canvas list: open the switcher, make a canvas, ask about the canvas shown, open the naming card, rename the one shown', () => {
    const canvases = fakeCanvases()
    const run = (id: string) => {
      const command = canvasListCommands(canvases, copy).find(candidate => candidate.id === id)
      const resolved = command?.resolve({} as ShortcutContext)
      if (resolved?.status !== 'handled') throw new Error('not handled')
      resolved.run()
    }
    run(CANVAS_LIST_COMMANDS.openSwitcher)
    run(CANVAS_LIST_COMMANDS.createDefault)
    run(CANVAS_LIST_COMMANDS.askRemove)
    run(CANVAS_LIST_COMMANDS.openCreating)
    run(CANVAS_LIST_COMMANDS.openRenaming)
    expect(canvases.openCreating).toHaveBeenCalledOnce()
    expect(canvases.openRenaming).toHaveBeenCalledWith(canvases.current.getSnapshot())
    // 「新建画布…」 has no key of its own; it is in the command list.
    const commands = canvasListCommands(canvases, copy)
    expect(commands.find(command => command.id === CANVAS_LIST_COMMANDS.openCreating)?.defaults).toEqual({})
    expect(canvases.openSwitcher).toHaveBeenCalledOnce()
    expect(canvases.createDefault).toHaveBeenCalledOnce()
    expect(canvases.askRemove).toHaveBeenCalledWith('shown')
  })
})

describe('the camera keys (C3, spec 画布交互 §6.1)', () => {
  it('zooms with ⇧⌘+ and ⇧⌘−, and with the keypad\'s + and − under ⇧⌘ too, written ⇧⌘+ and ⇧⌘− either way', () => {
    const registry = new ShortcutRegistry('desktop', 'macos')
    for (const command of cameraCommands({} as StageController, keyPan, cameraCopy)) registry.register(command)
    const keysOf = (id: string) => registry.catalog.getSnapshot().find(row => row.id === id)?.keys
    expect(keysOf(CAMERA_COMMANDS.zoomIn)).toEqual(['⇧', '⌘', '+'])
    expect(keysOf(CAMERA_COMMANDS.zoomInKeypad)).toEqual(['⇧', '⌘', '+'])
    expect(keysOf(CAMERA_COMMANDS.zoomOut)).toEqual(['⇧', '⌘', '−'])
    expect(keysOf(CAMERA_COMMANDS.zoomOutKeypad)).toEqual(['⇧', '⌘', '−'])
    expect(keysOf(CAMERA_COMMANDS.actualSize)).toEqual(['⇧', '⌘', '0'])
  })

  it('takes the keypad\'s + and − with ⇧⌘ on every platform, the web as the desktop', () => {
    const commands = cameraCommands({} as StageController, keyPan, cameraCopy)
    const defaultsOf = (id: string) => commands.find(command => command.id === id)?.defaults
    for (const [id, code] of [[CAMERA_COMMANDS.zoomInKeypad, 'NumpadAdd'], [CAMERA_COMMANDS.zoomOutKeypad, 'NumpadSubtract']] as const) {
      expect(Object.values(defaultsOf(id) ?? {})).toEqual(Array.from({ length: 5 }, () => ({ code, modifiers: ['primary', 'shift'] })))
    }
  })

  it('moves the canvas with ⇧⌘ and an arrow on the page, not while typing, and binds no arrow on Linux', () => {
    const press = vi.fn()
    const stage = { isMaximized: () => false } as StageController
    const commands = cameraCommands(stage, { press }, cameraCopy)
    const pans = [
      [CAMERA_COMMANDS.panLeft, 'ArrowLeft', 'left'],
      [CAMERA_COMMANDS.panRight, 'ArrowRight', 'right'],
      [CAMERA_COMMANDS.panUp, 'ArrowUp', 'up'],
      [CAMERA_COMMANDS.panDown, 'ArrowDown', 'down'],
    ] as const
    for (const [id, code, direction] of pans) {
      const command = commands.find(candidate => candidate.id === id)
      const binding = { code, modifiers: ['primary', 'shift'] }
      expect(command?.defaults).toEqual({ 'desktop:macos': binding, 'desktop:windows': binding, 'web:macos': binding, 'web:windows': binding })
      expect(command?.regions).toEqual(['page'])
      const resolved = command?.resolve({} as ShortcutContext)
      if (resolved?.status !== 'handled') throw new Error('not handled')
      resolved.run()
      expect(press).toHaveBeenLastCalledWith(direction)
    }
  })

  it('leaves the canvas still under a maximized card', () => {
    const press = vi.fn()
    const stage = { isMaximized: () => true } as StageController
    const command = cameraCommands(stage, { press }, cameraCopy).find(candidate => candidate.id === CAMERA_COMMANDS.panRight)
    expect(command?.resolve({} as ShortcutContext)).toEqual({ status: 'blocked', reason: 'label' })
    expect(press).not.toHaveBeenCalled()
  })
})
