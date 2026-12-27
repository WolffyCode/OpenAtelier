/**
 * The page the real-browser state tests load (card-status.e2e.ts): the real `CanvasStage` and `CardFrame` over an
 * in-memory Host, in Chinese, with twelve cards laid out as S7 一 lays them (焦点 + 执行中, 执行中, 等你批准, 回了话,
 * 出错, 正在看, 正在创建, 没建成, 已归档, 打不开 · 插件被卸了, 不在线, 打不开 · 内容找不到了) and one card of three
 * tabs. Each note's state is set from the test (`setActivity`, `setAvailability`); the card on the second host goes
 * offline with that host's link (`setLink`). Bodies stand in for a conversation: a few lines, an input that counts its
 * ↩, a send button and an approve button that count their clicks.
 * @module
 */
import { createElement, useSyncExternalStore, type ComponentProps, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { HostObservable } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { HostId, HostLink, HostLinkStatus } from '@openatelier/hosts/client/contract'
import type { Availability, NewComponent, TabActivity } from '../../src/contract.ts'
import type { DeviceStorage } from '../../src/client/device-storage.ts'
import { GestureHints } from '../../src/client/gesture-hints.ts'
import { zh } from '../../src/client/locales.ts'
import { ValueSource } from '../../src/client/observable.ts'
import { StageController } from '../../src/client/stage.ts'
import { recordingShell } from './stage-services.client.ts'
import { CanvasStage } from '../../src/client/ui/CanvasStage.tsx'
import type { CanvasLabel } from '../../src/client/ui/CanvasMenu.tsx'
import { DEFAULT_PROJECT_COLOR } from '@openatelier/ui-brand/client/palette'
import { writeCanvasTone } from '../../../shell/src/client/canvas-tone.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { LOCAL_HOST, memoryCanvas } from './memory-canvas.client.ts'
import { TEST_NOTE_KIND, testNoteType } from './test-note.client.ts'

declare global {
  // The e2e test owns the shape it reads (card-status.e2e.ts, StatusFixture).
  interface Window { oaStatusFixture?: unknown }
}

/** The host the offline card's tab is on; the others are on the local one. */
const SECOND_HOST = brandString<HostId>('host-second')
/** S7 一's grid of twelve cards at 1440 × 900. */
const GRID = { x: [40, 380, 720, 1060], y: [66, 340, 614], w: 320, h: 250 } as const
/** What each card of the grid shows, by row: its note names its state in the test. */
const NOTES = [
  ['focusRun', 'running', 'approval', 'replied'],
  ['error', 'viewing', 'creating', 'failed'],
  ['archived', 'plugin', 'offline', 'missing'],
] as const
/** The titles S7 gives them. */
const TITLES: Readonly<Record<string, string>> = {
  focusRun: '修登录被踢出', running: '补会话过期的测试', approval: '迁移会话表', replied: '整理发版说明', error: '画布卡顿排查',
  viewing: '查限流顺序', creating: '新对话', failed: '新对话', archived: '换宫格图标', plugin: 'Git 面板', offline: '部署脚本',
  missing: '整理周报', tabA: 'session.ts', tabB: 'middleware.ts', tabC: '终端',
}

function selectorHook<T>(source: HostObservable<T>) {
  return function useSelected<R>(selector: (value: T) => R): R {
    return useSyncExternalStore(listener => source.subscribe(listener), () => selector(source.getSnapshot()))
  }
}

function memoryStorage(): DeviceStorage {
  const items = new Map<string, string>()
  return { getItem: key => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) } }
}

/** The canvas's copy in Chinese, as the window would say it. */
function translate(key: string, params: Record<string, unknown> = {}): string {
  const text = (zh as Readonly<Record<string, string>>)[key] ?? key
  return text.replace(/\{(\w+)\}/gu, (whole, name: string) => {
    const value = params[name]
    return typeof value === 'string' || typeof value === 'number' ? String(value) : whole
  })
}

/** ↩ in a body's input and clicks on its send and approve buttons: what an offline card must not let through. */
const sends = { enter: 0, click: 0, approve: 0 }

/** A conversation's stand-in: a question, an answer, and the input with its send button at the foot. */
function renderSlot(name: string): ReactNode {
  if (name !== 'canvas.component.body') return null
  return <div style={{ display: 'flex', flexDirection: 'column', height: '100%', fontSize: 12.5, lineHeight: 1.6, color: '#dfe1e5' }}>
    <div style={{ flex: 1, padding: '10px 14px 0', overflow: 'auto' }}>
      <div style={{ margin: '0 0 8px auto', width: 'fit-content', padding: '6px 10px', borderRadius: 8, background: '#2b2d30' }}>登录后 15 分钟被踢出，帮我修掉。</div>
      <div style={{ color: '#9fa2a8' }}>已读取文件 session.ts</div>
      <div>过期时间只在登录时写了一次，我加了 touchSession()。</div>
      <button type='button' data-fixture-approve='' onClick={() => { sends.approve += 1 }}>允许一次</button>
    </div>
    <div style={{ display: 'flex', gap: 6, padding: 8, borderTop: '1px solid #26282c' }}>
      <input
        data-fixture-input=''
        style={{ flex: 1, minWidth: 0, background: '#191a1c', color: '#dfe1e5', border: '1px solid #40434a', borderRadius: 6 }}
        onKeyDown={(event) => { if (event.key === 'Enter') sends.enter += 1 }}
      />
      <button type='button' data-fixture-send='' onClick={() => { sends.click += 1 }}>发送</button>
    </div>
  </div>
}

async function start(): Promise<void> {
  for (const [token, modes] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modes.dark)
  // The isolated page has no design-platform stylesheet. Both palettes map on-color to white.
  document.body.style.setProperty('--dsw-alias-label-on-color', 'white')
  document.body.style.setProperty('--oa-shell-font-size', '13px')
  document.body.style.setProperty('--oa-shell-font-delta', '0px')
  document.body.style.fontFamily = 'var(--dsh-font-family-text-default)'
  writeCanvasTone(document.body, DEFAULT_PROJECT_COLOR)
  const links = new Map<HostId, ValueSource<HostLinkStatus>>([
    [LOCAL_HOST, new ValueSource<HostLinkStatus>({ state: 'connected', since: 0 })],
    [SECOND_HOST, new ValueSource<HostLinkStatus>({ state: 'connected', since: 0 })],
  ])
  const reconnects: HostId[] = []
  const linkOf = (hostId: HostId | undefined): HostLink | undefined => {
    const id = hostId ?? LOCAL_HOST
    const status = links.get(id)
    return status === undefined ? undefined : { status, reconnect: () => { reconnects.push(id) } }
  }
  const world = memoryCanvas({ area: { width: window.innerWidth, height: window.innerHeight }, notifyUnsupported: () => {}, linkOf })
  const { model, registry, camera, cameraControl, area } = world
  const activities = new Map<string, ValueSource<TabActivity | undefined>>()
  const availabilities = new Map<string, ValueSource<Availability>>()
  const activityOf = (note: string): ValueSource<TabActivity | undefined> => {
    const source = activities.get(note) ?? new ValueSource<TabActivity | undefined>(undefined)
    activities.set(note, source)
    return source
  }
  const availabilityOf = (note: string): ValueSource<Availability> => {
    const source = availabilities.get(note) ?? new ValueSource<Availability>({ kind: 'ok' })
    availabilities.set(note, source)
    return source
  }
  model.registerType(testNoteType({
    label: () => '对话',
    accepts: { [CHAT_SCENES.code]: target => ({ note: target.address }) },
    opens: [{ scene: CHAT_SCENES.code, label: () => '代码', look: { icon: 'fileTypes/typeScript', color: 'lime' }, rule: 'pin' }],
    title: ref => ({ getSnapshot: () => TITLES[ref.state.note] ?? ref.state.note, subscribe: () => () => {} }),
    status: ref => activityOf(ref.state.note),
    availability: ref => availabilityOf(ref.state.note),
    filesDropLabel: () => '放进输入框',
  }))
  model.statuses.follow()
  model.view.follow()
  const note = (text: string): NewComponent => ({
    kind: TEST_NOTE_KIND, mode: 'state', state: { note: text }, ...text === 'offline' ? { host: SECOND_HOST } : {},
  })
  const cards = new Map<string, string>()
  for (const [row, notes] of NOTES.entries()) {
    for (const [column, text] of notes.entries()) {
      const at = { x: GRID.x[column] ?? 0, y: GRID.y[row] ?? 0 }
      if (text === 'creating' || text === 'failed') {
        // Its init never ends, or fails: the card stays waiting with its placeholder tab; nothing awaits it.
        const init = (): Promise<undefined> => text === 'failed' ? Promise.reject(new Error('fixture: not made')) : new Promise(() => {})
        void model.createCard({ at, first: { kind: TEST_NOTE_KIND, mode: 'init', init }, userInitiated: false }).catch(() => {})
        continue
      }
      const opened = await model.createCard({ at, first: note(text), userInitiated: false })
      if (opened.status !== 'opened') throw new Error(`fixture: ${text} not opened`)
      await model.moveCard(opened.cardId, { w: GRID.w, h: GRID.h })
      cards.set(text, opened.cardId)
    }
  }
  // The making and failed cards are drawn while pending: find them by where they were put.
  for (const drawn of model.drawn.getSnapshot()) {
    const column = GRID.x.findIndex(x => x === drawn.record.x)
    const row = GRID.y.findIndex(y => y === drawn.record.y)
    const text = NOTES[row]?.[column]
    if (text !== undefined && !cards.has(text)) cards.set(text, drawn.record.id)
  }
  // Below the grid, out of the shot: a card of three tabs for the tab marks.
  const multi = await model.createCard({ at: { x: 40, y: 1200 }, first: note('tabA'), userInitiated: false })
  if (multi.status !== 'opened') throw new Error('fixture: multi-tab card not opened')
  await model.addComponent(multi.cardId, note('tabB'), { userInitiated: false })
  await model.addComponent(multi.cardId, note('tabC'), { userInitiated: false })
  await model.moveCard(multi.cardId, { w: 440, h: 250 })
  cards.set('multi', multi.cardId)
  // The page lives as long as its canvas: nothing lets the camera's tier go.
  cameraControl.followZoomTier()
  const foreground = new ValueSource(true)
  const stage = new StageController(model, registry, cameraControl, foreground, {
    open: () => {}, close: () => {}, opener: new ValueSource<string | null>(null),
  }, recordingShell().services)
  stage.fileDrops.follow(document)
  window.oaStatusFixture = {
    cards: Object.fromEntries(cards),
    arrangeHeader: async (width: number, several: boolean, linked: boolean, noteName = 'running') => {
      const card = model.drawn.getSnapshot().find(item => item.record.id === cards.get(noteName))
      if (!card?.selected) throw new Error('No selected note for the header')
      await model.moveCard(card.record.id, { x: 40, y: 1200, w: width })
      await model.moveCard(multi.cardId, { x: 40, y: 1700 })
      if (several) {
        await model.addComponent(card.record.id, note('other A'), { userInitiated: false })
        await model.addComponent(card.record.id, note('other B'), { userInitiated: false })
        stage.clickTab(card.record.id, card.selected)
      }
      if (linked) await model.links.pickCard({ componentId: card.selected, scene: CHAT_SCENES.code }, multi.cardId)
      camera.set({ x: 0, y: 1160, zoom: 1 })
    },
    shareHeaders: async (extraCopies = 0) => {
      const headers = ['focusRun', 'running', ...Array<string>(extraCopies).fill('running')]
      for (const [index, text] of headers.entries()) {
        const copy = await model.open({ scene: CHAT_SCENES.code, target: { address: text } }, { userInitiated: false, alwaysNew: true })
        if (copy.status !== 'opened') throw new Error(`Could not share the fixture content: ${copy.status}`)
        await model.moveCard(copy.cardId, { x: 1900, y: 600 * index })
        if (index === 1) {
          const original = model.drawn.getSnapshot().find(card => card.record.id === cards.get(text))
          if (!original?.selected) throw new Error('No running component')
          await model.links.pickCard({ componentId: original.selected, scene: CHAT_SCENES.code }, copy.cardId)
        }
      }
    },
    setActivity: (text: string, activity: TabActivity | undefined) => { activityOf(text).set(activity) },
    setAvailability: (text: string, availability: Availability) => { availabilityOf(text).set(availability) },
    setLink: (which: 'local' | 'second', status: HostLinkStatus) => { links.get(which === 'local' ? LOCAL_HOST : SECOND_HOST)?.set(status) },
    focus: (cardId: string) => {
      const drawn = model.drawn.getSnapshot().find(card => card.record.id === cardId)
      if (drawn?.selected !== undefined) model.focus({ cardId: drawn.record.id, componentId: drawn.selected }, false)
    },
    setForeground: (isInFront: boolean) => { foreground.set(isInFront) },
    zoomTo: (zoom: number) => { camera.set({ x: 0, y: 0, zoom }) },
    resize: async (noteName: string, w: number, h: number) => {
      const card = model.drawn.getSnapshot().find(item => item.record.id === cards.get(noteName))
      if (card === undefined) throw new Error(`No card for ${noteName}`)
      await model.moveCard(card.record.id, { w, h })
    },
    pan: (x: number, y: number) => { camera.set({ x, y, zoom: 1 }) },
    sends: () => ({ ...sends }),
    reconnects: () => [...reconnects],
  }
  const props: ComponentProps<typeof CanvasStage> = {
    renderSlot,
    t: translate,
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
    hints: new GestureHints(memoryStorage(), { show: () => ({ dismiss: () => {}, nudge: () => {} }) }, translate),
    headKeys: new ValueSource({ maximize: [], close: [] }),
    barVisibility: new ValueSource({ isHidden: false }),
    // Nothing posts notices here: no dots at the edges.
    edgeDots: new ValueSource([]),
  }
  const container = document.getElementById('root')
  if (container === null) throw new Error('fixture: no root')
  createRoot(container).render(createElement(CanvasStage, props))
}

start().catch((error: unknown) => { console.error('fixture failed', error) })
