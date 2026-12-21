/**
 * The page the real-browser pointer tests load (card-pointer.e2e.ts): the real `CanvasStage`, `CardFrame`,
 * `StageController` and `CanvasModel` over an in-memory Host, with four cards whose bodies hold a link and keep their own
 * presses. A and B hold one tab each and B is focused; C holds two tabs, the first with a title far wider than the card;
 * P is a card whose first tab still waits for its `init`. The page publishes what the tests read on
 * `window.oaCanvasFixture`, and stands in for another window writing to the same Host.
 */
import { createElement, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { DeviceStorage } from '../../src/client/device-storage.ts'
import { GestureHints } from '../../src/client/gesture-hints.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { StageController } from '../../src/client/stage.ts'
import { CanvasStage } from '../../src/client/ui/CanvasStage.tsx'
import type { CanvasLabel } from '../../src/client/ui/CanvasMenu.tsx'
import type { CardId, CardPatchFields } from '../../src/types.ts'
import { DEFAULT_PROJECT_COLOR } from '@openatelier/ui-brand/client/palette'
import { writeCanvasTone } from '../../../shell/src/client/canvas-tone.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { memoryCanvas } from './memory-canvas.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './test-note.client.ts'
import type { CanvasExtent } from '../../src/extent.ts'
import { recordingShell } from './stage-services.client.ts'

declare global {
  // The e2e test owns the shape it reads (card-pointer.e2e.ts, CanvasFixture).
  interface Window { oaCanvasFixture?: unknown }
}

function selectorHook<T>(source: HostObservable<T>) {
  return function useSelected<R>(selector: (value: T) => R): R {
    return useSyncExternalStore(listener => source.subscribe(listener), () => selector(source.getSnapshot()))
  }
}

/** Clicks the link inside a card body received; a ⌘ click that does not drag must still land there. */
let linkClicks = 0

/**
 * Card content scrolls itself from its own wheel listener, as DSH's draft input hands the wheel on to the conversation
 * (view-binding.ts installDraftWheel): preventing the default does not stop it, only taking the event before it does.
 */
function scrollsItself(element: HTMLDivElement | null): void {
  element?.addEventListener('wheel', (event) => {
    event.preventDefault()
    element.scrollTop += event.deltaY
  }, { passive: false })
}

/**
 * Card content that keeps its own pointer presses, as editors and terminals do: a pan must start in the capture phase.
 * It is taller than the card, in a scroller that scrolls itself on the wheel.
 */
function renderSlot(name: string): ReactNode {
  if (name !== 'canvas.component.body') return null
  return <div data-fixture-scroller='' ref={scrollsItself} style={{ height: '100%', overflow: 'auto' }}>
    <p data-fixture-body='' onPointerDown={(event) => { event.stopPropagation() }}>
      body text to press on <a href='#link' data-fixture-link='' onClick={(event) => {
        event.preventDefault()
        linkClicks += 1
      }}>link</a>
    </p>
    <div style={{ height: 1000 }} />
  </div>
}

/** A storage that lives as long as the page. */
function memoryStorage(): DeviceStorage {
  const items = new Map<string, string>()
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) } }
}

async function start(): Promise<void> {
  // The stage sits under the shell's dark tokens, as in the window, so what the canvas draws from them shows here too.
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modes.dark)
  writeCanvasTone(document.body, DEFAULT_PROJECT_COLOR)
  const world = memoryCanvas({ area: { width: window.innerWidth, height: window.innerHeight }, notifyUnsupported: () => {} })
  const { model, registry, camera, cameraControl, area, records, echoes, externalWrite, failures, extent } = world
  // Tabs are titled by their note, so one card can carry a title far longer than its header.
  model.registerType(testNoteType({ title: ref => ({ getSnapshot: () => ref.state.note, subscribe: () => () => {} }) }))
  const note = (text: string) => ({ kind: TEST_NOTE_KIND, mode: 'state', state: { note: text } }) as const
  // P's init never ends, so its card stays waiting with a placeholder tab; nothing awaits it.
  void model.createCard({ at: { x: 40, y: 400 }, first: { kind: TEST_NOTE_KIND, mode: 'init', init: () => new Promise(() => {}) }, userInitiated: false })
  const c = await model.createCard({ at: { x: 900, y: 40 }, first: note('c1 '.padEnd(400, 'long conversation title ')), userInitiated: false })
  const a = await model.createCard({ at: { x: 40, y: 40 }, first: note('a'), userInitiated: false })
  const b = await model.createCard({ at: { x: 480, y: 40 }, first: note('b'), userInitiated: true })
  const pending = model.drawn.getSnapshot().find(card => card.record.status === 'pending')
  if (pending === undefined || c.status !== 'opened' || a.status !== 'opened' || b.status !== 'opened') throw new Error('fixture: cards not opened')
  await model.addComponent(c.cardId, note('c2'), { userInitiated: false })
  // C carries two tabs: wide enough for its strip beside the header's buttons, which a narrower card puts all into
  // 「⌄ n」 (卡片实现规格 4.4). A and B are as wide as a card that keeps all its header buttons out (5.1).
  await model.moveCard(c.cardId, { w: 440 })
  await model.moveCard(a.cardId, { w: 360 })
  await model.moveCard(b.cardId, { w: 360 })
  const stage = new StageController(model, registry, cameraControl, new ValueSource(true), {
    // The pointer tests open no menu; the stage's menus are the canvas suite's.
    open: () => {},
    close: () => {},
    opener: new ValueSource<string | null>(null),
  }, recordingShell().services)
  window.oaCanvasFixture = {
    ids: { a: a.cardId, b: b.cardId, c: c.cardId, p: pending.record.id },
    focusedCard: () => model.focused.getSnapshot()?.cardId,
    cards: () => [...records.getSnapshot().cards.values()].map(card => ({
      id: card.id, x: card.x, y: card.y, w: card.w, h: card.h, status: card.status, selected: card.selected, pinned: card.pinned,
      tabs: model.drawn.getSnapshot().find(drawn => drawn.record.id === card.id)?.tabs.length ?? 0,
      components: [...records.getSnapshot().components.values()].filter(component => component.cardId === card.id).length,
    })),
    // Another window: it changes sides of a card or closes it; this window hears of it when the echoes are released.
    elsewhere: {
      move: (id: CardId, fields: CardPatchFields) => { externalWrite([{ type: 'card-patch', id, fields }]) },
      closeCard: (id: CardId) => { externalWrite([{ type: 'close-card', id }]) },
    },
    holdEchoes: () => { echoes.hold() },
    refuseNextWrite: () => { failures.push(new Error('fixture: the Host refused this write')) },
    releaseEchoes: () => { echoes.release() },
    setExtent: (next: CanvasExtent) => { extent.set(next) },
    camera: () => camera.getSnapshot(),
    linkClicks: () => linkClicks,
  }
  const props: ComponentProps<typeof CanvasStage> = {
    renderSlot,
    t: (key: string) => key,
    stage,
    useDrawn: selectorHook(model.drawn),
    useFocused: selectorHook(model.focused),
    useCamera: selectorHook(camera),
    useMaximized: selectorHook(model.maximized),
    useArea: selectorHook(area),
    useGuides: selectorHook(stage.guides),
    useCanvas: selectorHook(model.currentCanvas),
    useCanvasColor: selectorHook(new ValueSource<CanvasLabel['color'] | undefined>(undefined)),
    // No canvas list here: the 「去哪一张」 chooser, which names the canvas, does not come up.
    useCanvasLabel: selectorHook(new ValueSource<CanvasLabel | undefined>(undefined)),
    useContextMenu: () => ({ getTriggerProps: () => ({}) }),
    // The page is about:blank, which has no storage of its own: the hint counts live in memory for one test.
    hints: new GestureHints(memoryStorage(), { show: () => ({ dismiss: () => {}, nudge: () => {} }) }, (key: string) => key),
    // No shortcut service here: the header tips show no keys.
    headKeys: new ValueSource({ maximize: [], close: [] }),
    // No shell here: the bars never hide or peek.
    barVisibility: new ValueSource({ isHidden: false }),
    // Nothing posts notices here: no dots at the edges.
    edgeDots: new ValueSource([]),
  }
  const container = document.getElementById('root')
  if (container === null) throw new Error('fixture: no root')
  createRoot(container).render(createElement(CanvasStage, props))
}

start().catch((error: unknown) => { console.error('fixture failed', error) })
