// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { initialShortcutConfig } from '../../../client/shortcuts/src/persistence.ts'
import { ValueSource } from '../src/client/observable.ts'
import { GRID_CARD_SIZE } from '../src/client/grid-kind.ts'
import { newCardCommand, NEW_CARD_COMMAND } from '../src/client/new-card-command.ts'
import { StageController } from '../src/client/stage.ts'
import { canvasHarness, settle } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'
import { recordingClosing } from './support/card-closing.client.ts'

/** A stage on the in-memory canvas, with menus that open nothing. */
function stageOf(harness: ReturnType<typeof canvasHarness>): StageController {
  harness.model.registerType(testNoteType())
  return new StageController(harness.model, harness.registry, harness.cameraControl, new ValueSource(true), {
    open: () => {},
    close: () => {},
    opener: new ValueSource<string | null>(null),
  }, recordingClosing().services)
}

/** The card that is not in `before`. */
function newCardOf(harness: ReturnType<typeof canvasHarness>, before: ReadonlySet<string>) {
  const added = [...harness.records.getSnapshot().cards.values()].filter(card => !before.has(card.id))
  expect(added).toHaveLength(1)
  return added[0]
}

describe('⇧⌘D new card command (S10 第四节)', () => {
  it.each(['macos', 'windows', 'linux'] as const)('passes DSH registration checks and is bound on %s', (platform) => {
    for (const runtime of ['desktop', 'web'] as const) {
      const registry = new ShortcutRegistry(runtime, platform, initialShortcutConfig())
      expect(() => registry.register(newCardCommand({} as StageController, () => 'New card'))).not.toThrow()
      const entry = registry.catalog.getSnapshot().find(candidate => candidate.id === NEW_CARD_COMMAND)
      const isBound = runtime === 'desktop' || platform !== 'linux'
      expect(entry?.binding === null).toBe(!isBound)
    }
  })

  it('opens a blank card with its header centred under the pointer, over the card there and on top, as the focus', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const below = await harness.model.createCard({ at: { x: 0, y: 0 }, userInitiated: false })
    if (below.status !== 'opened') throw new Error('no card')
    const before = new Set(harness.records.getSnapshot().cards.keys())
    const screen = { x: 240, y: 18 }
    stage.trackPointer(screen)
    const world = stage.camera.worldAt(screen)
    const run = newCardCommand(stage, () => 'New card').resolve({} as never)
    if (run.status !== 'handled') throw new Error('expected handled')
    run.run()
    await settle()
    const card = newCardOf(harness, before)
    expect(card).toMatchObject({ x: world.x - GRID_CARD_SIZE.w / 2, y: world.y - 18, ...GRID_CARD_SIZE })
    expect(card?.z).toBeGreaterThan(harness.records.getSnapshot().cards.get(below.cardId)?.z ?? 0)
    expect(harness.model.focused.getSnapshot()?.cardId).toBe(card?.id)
  })

  it('keeps the camera where it is for a card put down near the bottom edge, which shows only its header there', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const area = harness.cameraControl.viewport()
    const camera = stage.camera.camera.getSnapshot()
    const before = new Set(harness.records.getSnapshot().cards.keys())
    const screen = { x: 200, y: (area.h * camera.zoom) - 10 }
    const world = stage.camera.worldAt(screen)
    stage.trackPointer(screen)
    stage.newCardFromKeys()
    await settle()
    const card = newCardOf(harness, before)
    expect(card).toMatchObject({ x: world.x - GRID_CARD_SIZE.w / 2, y: world.y - 18 })
    expect(stage.camera.camera.getSnapshot()).toEqual(camera)
    expect(harness.model.focused.getSnapshot()?.cardId).toBe(card?.id)
  })

  it('restores a maximized card first and opens in the middle of the view once the pointer has left the canvas', async () => {
    const harness = canvasHarness()
    const stage = stageOf(harness)
    const maximized = await harness.model.createCard({ userInitiated: false })
    if (maximized.status !== 'opened') throw new Error('no card')
    stage.toggleMaximize(maximized.cardId)
    expect(harness.model.maximized.getSnapshot()).toBe(maximized.cardId)
    const before = new Set(harness.records.getSnapshot().cards.keys())
    stage.trackPointer({ x: 5, y: 5 })
    stage.trackPointer(undefined)
    stage.newCardFromKeys()
    await settle()
    expect(harness.model.maximized.getSnapshot()).toBeUndefined()
    const view = harness.cameraControl.viewport()
    expect(newCardOf(harness, before)).toMatchObject({
      x: view.x + (view.w - GRID_CARD_SIZE.w) / 2, y: view.y + (view.h - GRID_CARD_SIZE.h) / 2, ...GRID_CARD_SIZE,
    })
  })

  it('opens in the middle of the canvas area outside the bars when the pointer is on a bar (K13 ①)', async () => {
    const harness = canvasHarness({ area: { width: 1440, height: 900 }, insets: { top: 40, right: 0, bottom: 0, left: 0 } })
    const stage = stageOf(harness)
    const before = new Set(harness.records.getSnapshot().cards.keys())
    stage.trackPointer(undefined)
    stage.newCardFromKeys()
    await settle()
    const card = newCardOf(harness, before)
    // The middle of what the 40-high top bar leaves: (40 + 900) / 2.
    expect({ x: (card?.x ?? 0) + GRID_CARD_SIZE.w / 2, y: (card?.y ?? 0) + GRID_CARD_SIZE.h / 2 }).toEqual({ x: 720, y: 470 })
  })
})
