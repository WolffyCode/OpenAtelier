/** How a place an open tab is in is said as structure (S11 2.10「去哪一张」, S12 5.1「已经开着」). */
import { CHAT_SCENES } from '@openatelier/component-chat/client/contract'
import { describe, expect, it } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { OaSessionId } from '@openatelier/agent-contracts/ids'
import type { IconName } from '@openatelier/ui-brand/client/icons'
import type { OpenResult, SceneRequest } from '../src/contract.ts'
import { GRID_KIND } from '../src/client/grid-kind.ts'
import { describePlace, type ShownCardFacts } from '../src/client/place-description.ts'
import type { CanvasId, CardId, ComponentId } from '../src/types.ts'
import { CANVAS_ID, canvasHarness, settle } from './support/canvas-harness.client.ts'
import { testNoteType } from './support/test-note.client.ts'

const tab = (id: string, title: string, kind = 'note') => ({ id: id as ComponentId, kind, title })
const glyph = 'g-note' as IconName
const inSight: ShownCardFacts = { sight: { side: 'left', isOnScreen: true }, isMaximized: false, isVisible: true, isSummarized: false }

describe('the rule', () => {
  it('names a tab of a card of one tab by the tab alone, and says where the card is', () => {
    expect(describePlace({ tab: tab('a', 'A').id, tabs: [tab('a', 'A')], givenCardName: undefined, glyph, shown: inSight })).toEqual({
      glyph, name: { tab: 'A' }, side: 'left', sideOfTabs: { index: 1, count: 1 }, state: 'seen',
    })
  })

  it('names the card too when its name comes from another tab, and counts the tab from 1', () => {
    const tabs = [tab('grid', 'Grid', GRID_KIND), tab('a', 'session.ts'), tab('b', '修登录')]
    expect(describePlace({ tab: tab('b', '').id, tabs, givenCardName: undefined, glyph, shown: inSight })).toMatchObject({
      name: { tab: '修登录', card: 'session.ts' }, sideOfTabs: { index: 3, count: 3 },
    })
    expect(describePlace({ tab: tab('a', '').id, tabs, givenCardName: undefined, glyph, shown: inSight })?.name).toEqual({ tab: 'session.ts' })
    // A card the user named is not named by any tab.
    expect(describePlace({ tab: tab('b', '').id, tabs, givenCardName: '发版', glyph, shown: inSight })?.name).toEqual({ tab: '修登录' })
  })

  it('says how the card is drawn: maximized, off screen, summarized, in sight; and nothing of a side on another canvas', () => {
    const stateWith = (shown: Partial<ShownCardFacts> | undefined) => describePlace({
      tab: tab('a', 'A').id, tabs: [tab('a', 'A')], givenCardName: undefined, glyph, shown: shown === undefined ? undefined : { ...inSight, ...shown },
    })
    expect(stateWith({ isMaximized: true, isVisible: true })?.state).toBe('maximized')
    expect(stateWith({ isVisible: false, isSummarized: true })?.state).toBe('offScreen')
    expect(stateWith({ isSummarized: true })?.state).toBe('summarized')
    expect(stateWith({})?.state).toBe('seen')
    expect(stateWith(undefined)).toMatchObject({ state: 'otherCanvas', side: undefined })
  })

  it('says nothing of a tab that is not one of the card\'s', () => {
    expect(describePlace({ tab: tab('x', '').id, tabs: [tab('a', 'A')], givenCardName: undefined, glyph, shown: inSight })).toBeUndefined()
  })
})

const sessionNote = testNoteType({
  accepts: { [CHAT_SCENES.conversation]: target => ({ note: target.target.session }) },
})

function conversation(session: string): SceneRequest {
  return { scene: CHAT_SCENES.conversation, target: { target: { type: 'session', session: brandString<OaSessionId>(session) } } }
}

function opened(result: OpenResult): { readonly cardId: CardId; readonly componentId: ComponentId } {
  if (result.status !== 'opened' && result.status !== 'revealed') throw new Error(`not opened: ${result.status}`)
  return result
}

describe('the canvas service', () => {
  it('describes a place from the records and the window: in sight, maximized, summarized, off screen, on another canvas', async () => {
    const harness = canvasHarness()
    harness.model.registerType(sessionNote)
    const stopTier = harness.cameraControl.followZoomTier()
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    await settle()
    const place = { canvasId: CANVAS_ID, ...first }
    expect(harness.model.describePlace(place)).toMatchObject({
      glyph: 'g-note', name: { tab: 'Note' }, sideOfTabs: { index: 1, count: 1 }, state: 'seen',
    })
    expect(harness.model.describePlace(place)?.side).toBeDefined()

    harness.model.maximize(first.cardId)
    expect(harness.model.describePlace(place)?.state).toBe('maximized')
    harness.model.restore()

    const home = harness.camera.getSnapshot()
    harness.camera.set({ ...home, zoom: 0.1 })
    expect(harness.model.describePlace(place)?.state).toBe('summarized')
    harness.camera.set({ ...home, x: home.x + 100_000 })
    expect(harness.model.describePlace(place)?.state).toBe('offScreen')
    harness.camera.set(home)

    harness.shownCanvas.set('canvas-other' as CanvasId)
    expect(harness.model.describePlace(place)).toMatchObject({ state: 'otherCanvas', side: undefined })
    stopTier()
  })

  it('says nothing of a place that is not an open tab there', async () => {
    const harness = canvasHarness()
    harness.model.registerType(sessionNote)
    const first = opened(await harness.model.open(conversation('a'), { userInitiated: true }))
    await settle()
    expect(harness.model.describePlace({ canvasId: 'canvas-other' as CanvasId, ...first })).toBeUndefined()
    expect(harness.model.describePlace({ canvasId: CANVAS_ID, cardId: 'nowhere' as CardId, componentId: first.componentId })).toBeUndefined()
    await harness.model.close(first.cardId)
    await settle()
    expect(harness.model.describePlace({ canvasId: CANVAS_ID, ...first })).toBeUndefined()
  })
})
