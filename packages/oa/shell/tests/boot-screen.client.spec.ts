// @vitest-environment jsdom
/** S16 二: the boot screen from the first frame until the application mounts. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FAILED_AT_START_MS } from '@openatelier/hosts/client/contract'
import { OpenAtelierBootScreen } from '../src/boot/screen.ts'
import { keepBootSnapshot, readBootSnapshot, type BootSnapshot } from '../src/boot/snapshot.ts'
import { importIcon } from '../src/boot/svg.ts'
import { BAR_BUTTON_IDS } from '../src/contract.ts'

const ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16" fill="none"><path d="M1 1h14" stroke="currentColor"/></svg>'
const SNAPSHOT: BootSnapshot = {
  language: 'zh',
  buttons: {
    [BAR_BUTTON_IDS.search]: { width: 96, icon: ICON }, [BAR_BUTTON_IDS.settings]: { width: 28, icon: ICON },
    [BAR_BUTTON_IDS.zoom]: { width: 52 },
  },
  canvasWidth: 91.75,
  glyphs: { warning: ICON, canvas: ICON },
}

/** A canvas whose search button went to the left bar. */
const LEFT_SEARCH = {
  top: { start: [], centre: [], end: [BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom] },
  left: { start: [BAR_BUTTON_IDS.search], centre: [], end: [] },
  right: { start: [], centre: [], end: [] }, bottom: { start: [], centre: [], end: [] },
}

/** The three kept buttons on the top row, in the snapshot's order. */
const KEPT_TOP = {
  top: { start: [BAR_BUTTON_IDS.search], centre: [], end: [BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom] },
  left: { start: [], centre: [], end: [] }, right: { start: [], centre: [], end: [] }, bottom: { start: [], centre: [], end: [] },
}

/** A device storage the test fills. */
function deviceStorage(entries: Readonly<Record<string, string>> = {}): Storage {
  const values = new Map(Object.entries(entries))
  return {
    get length() { return values.size },
    clear: () => { values.clear() },
    key: index => [...values.keys()][index] ?? null,
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => { values.set(key, value) },
    removeItem: (key) => { values.delete(key) },
  }
}

/**
 * The screen over a mount point, with a kept snapshot when given; the page's source answers 「重试」 when told so.
 */
function open(options: {
  readonly snapshot?: BootSnapshot
  readonly restart?: () => void
  readonly session?: Storage
  readonly isReachable?: boolean
} = {}) {
  const storage = deviceStorage()
  const session = options.session ?? deviceStorage()
  if (options.snapshot !== undefined) keepBootSnapshot(storage, options.snapshot)
  const container = document.createElement('div')
  document.body.append(container)
  const isSourceReachable = vi.fn(async () => options.isReachable ?? false)
  const reload = vi.fn()
  const bridge = options.restart === undefined ? undefined : { restart: async () => { options.restart?.() } }
  // The desktop application's preload puts its boot bridge on the window; a browser has none.
  vi.stubGlobal('dshDesktopBoot', bridge)
  const screen = new OpenAtelierBootScreen(container, { storage, session, isSourceReachable, reload })
  const root = () => document.querySelector<HTMLElement>('[data-oa-boot]')
  const page = () => document.querySelector<HTMLElement>('[data-oa-boot-phase]')
  return { screen, container, root, page, session, isSourceReachable, reload }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['zh-CN'])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('the snapshot the shell keeps', () => {
  it('reads back what was kept, and anything that is not a snapshot as none', () => {
    const storage = deviceStorage()
    keepBootSnapshot(storage, SNAPSHOT)
    expect(readBootSnapshot(storage)).toEqual(SNAPSHOT)
    // Before the canvas button was ever drawn there is no width of it; one that is not a number is no snapshot.
    const withoutCanvas: BootSnapshot = { language: SNAPSHOT.language, buttons: SNAPSHOT.buttons, glyphs: SNAPSHOT.glyphs }
    keepBootSnapshot(storage, withoutCanvas)
    expect(readBootSnapshot(storage)).toEqual(withoutCanvas)
    const widthNotNumber = deviceStorage({ 'openatelier.shell.boot-snapshot': JSON.stringify({ ...SNAPSHOT, canvasWidth: '92' }) })
    expect(readBootSnapshot(widthNotNumber)).toBeUndefined()
    const broken = deviceStorage({ 'openatelier.shell.boot-snapshot': '{"language":"zh","buttons":[1]}' })
    expect(readBootSnapshot(broken)).toBeUndefined()
    // The shape of an earlier build (icons only) is no snapshot: grey blocks, no migration.
    const earlier = deviceStorage({ 'openatelier.shell.boot-snapshot': '{"language":"zh","buttons":{"search":"<svg/>"},"glyphs":{}}' })
    expect(readBootSnapshot(earlier)).toBeUndefined()
    // The bars of the canvas shown last ride along; a layout that is not one makes it none.
    const withBars: BootSnapshot = { ...SNAPSHOT, layout: LEFT_SEARCH, isHidden: true }
    keepBootSnapshot(storage, withBars)
    expect(readBootSnapshot(storage)).toEqual(withBars)
    const badLayout = deviceStorage({ 'openatelier.shell.boot-snapshot': JSON.stringify({ ...SNAPSHOT, layout: { top: [] } }) })
    expect(readBootSnapshot(badLayout)).toBeUndefined()
    const notJson = deviceStorage({ 'openatelier.shell.boot-snapshot': '{' })
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(readBootSnapshot(notJson)).toBeUndefined()
  })

  it('writes only when the snapshot changed', () => {
    const storage = deviceStorage()
    const write = vi.spyOn(storage, 'setItem')
    keepBootSnapshot(storage, SNAPSHOT)
    keepBootSnapshot(storage, { ...SNAPSHOT })
    expect(write).toHaveBeenCalledOnce()
    keepBootSnapshot(storage, { ...SNAPSHOT, language: 'en' })
    expect(write).toHaveBeenCalledTimes(2)
  })
})

describe('a kept icon', () => {
  it('keeps what draws and drops scripts, handlers, links and foreign content', () => {
    const markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" onload="alert(1)"><script>alert(2)</script><a href="https://x"><path d="M0 0"/></a>'
      + '<path d="M1 1" fill="url(#g)" onclick="alert(3)" style="x"/><use href="#p"/><foreignObject><div/></foreignObject>'
      + '<rect clip-path="url(https://x/#c)" width="2"/></svg>'
    const icon = importIcon(markup, document)
    expect(icon?.namespaceURI).toBe('http://www.w3.org/2000/svg')
    expect(icon?.outerHTML).toBe('<svg viewBox="0 0 16 16"><path d="M1 1" fill="url(#g)"></path><rect width="2"></rect></svg>')
  })

  it('is no icon when the markup is not one svg', () => {
    expect(importIcon('<div>no</div>', document)).toBeUndefined()
    expect(importIcon('<svg', document)).toBeUndefined()
    // HTML's serialization, without the namespace, is not an SVG document.
    expect(importIcon('<svg viewBox="0 0 16 16"><path d="M0 0"/></svg>', document)).toBeUndefined()
  })
})

describe('the boot screen', () => {
  it('draws the bars of the default layout as grey blocks on a first start, with the canvas button\'s placeholder', () => {
    const { root, container } = open()
    expect(container.nextElementSibling).toBe(root())
    const drawn = [...root()?.querySelectorAll<HTMLElement>('[data-oa-boot-button]') ?? []].map(button => button.dataset.oaBootButton)
    // The system default: the search in the top bar's centre, as a field 300 wide; settings and notifications on the
    // right bar; the zoom on the bottom bar.
    expect(drawn).toEqual([BAR_BUTTON_IDS.search, BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.notifications, BAR_BUTTON_IDS.zoom])
    const field = root()?.querySelector<HTMLElement>(`[data-oa-boot-button="${BAR_BUTTON_IDS.search}"]`)
    expect(field?.hasAttribute('data-field')).toBe(true)
    expect(field?.parentElement?.style.getPropertyValue('--oa-bar-centre-width')).toBe('300px')
    expect(root()?.querySelectorAll('[data-oa-boot-button] svg')).toHaveLength(0)
    expect([...root()?.querySelectorAll<HTMLElement>('[data-oa-boot-bar]') ?? []].map(bar => bar.dataset.oaBootBar)).toEqual(['top', 'right', 'bottom'])
    // Not the shell's bar attribute: what finds the shell's bars by it finds none of these.
    expect(root()?.querySelectorAll('[data-oa-bar]')).toHaveLength(0)
    // The canvas button never drawn: its placeholder as wide as the shell draws it.
    expect(root()?.querySelector<HTMLElement>('[data-oa-canvas-placeholder]')?.style.width).toBe('')
    // The tokens ride on the root itself: nothing else has delivered them yet.
    expect(root()?.style.getPropertyValue('--oa-tone-primary')).toBe('#9b7cff')
  })

  it('draws the buttons it kept as wide as they were drawn, the canvas button\'s placeholder too, a block for one without an icon, in the kept language', () => {
    const { root, page } = open({ snapshot: { ...SNAPSHOT, language: 'en', layout: KEPT_TOP } })
    const drawn = [...root()?.querySelectorAll<HTMLElement>('[data-oa-boot-button]') ?? []]
    expect(drawn.map(button => [button.dataset.oaBootButton, button.style.width, button.hasAttribute('data-wide')])).toEqual([
      [BAR_BUTTON_IDS.search, '96px', true], [BAR_BUTTON_IDS.settings, '28px', false], [BAR_BUTTON_IDS.zoom, '52px', false],
    ])
    expect(root()?.querySelectorAll('[data-oa-boot-button] svg')).toHaveLength(2)
    expect(drawn[2]?.firstElementChild?.getAttribute('style')).toBe('width: 16px;')
    // The canvas button's placeholder as wide as the canvas button was, so the buttons after it do not move.
    expect(root()?.querySelector<HTMLElement>('[data-oa-canvas-placeholder]')?.style.width).toBe('91.75px')
    expect(page()?.textContent).toContain('Connecting to the backend')
  })

  it('draws the bars of the canvas the window showed last, and only the top row\'s canvas button when they were hidden (S11 1.4 第 6 条)', () => {
    const bars = () => [...document.querySelectorAll<HTMLElement>('[data-oa-boot-bar]')].map(bar => [
      bar.dataset.oaBootBar, [...bar.querySelectorAll<HTMLElement>('[data-oa-boot-button]')].map(button => button.dataset.oaBootButton),
    ])
    const shown = open({ snapshot: { ...SNAPSHOT, layout: LEFT_SEARCH } })
    expect(bars()).toEqual([['top', [BAR_BUTTON_IDS.settings, BAR_BUTTON_IDS.zoom]], ['left', [BAR_BUTTON_IDS.search]]])
    shown.screen.dispose()
    const hidden = open({ snapshot: { ...SNAPSHOT, layout: LEFT_SEARCH, isHidden: true } })
    expect(bars()).toEqual([['top', []]])
    expect(hidden.root()?.querySelector('[data-oa-canvas-placeholder]')).not.toBeNull()
  })

  it('says how long it has waited past 15 seconds, fails at 60, and waits again on 「重试」, the second attempt', async () => {
    const restart = vi.fn()
    const { page, isSourceReachable, reload } = open({ snapshot: SNAPSHOT, restart })
    expect(page()?.dataset.oaBootPhase).toBe('waiting')
    expect(page()?.textContent).toBe('正在连接后台请稍等')
    vi.advanceTimersByTime(16_000)
    expect(page()?.textContent).toContain('已等 16 秒')
    vi.advanceTimersByTime(FAILED_AT_START_MS - 16_000)
    expect(page()?.dataset.oaBootPhase).toBe('unreachable')
    expect(page()?.textContent).toContain('连不上后台')
    expect(page()?.textContent).toContain('等了 60 秒，后台没有回应')
    expect(page()?.querySelector('svg')).not.toBeNull()
    const [retry, restartButton] = [...page()?.querySelectorAll('button') ?? []]
    expect([retry?.textContent, restartButton?.textContent]).toEqual(['重试', '重启后台'])
    restartButton?.click()
    expect(restart).toHaveBeenCalledOnce()
    retry?.click()
    // The source does not answer, so the page stays: waiting again as the next attempt, counting the 60 seconds anew.
    expect(isSourceReachable).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).not.toHaveBeenCalled()
    expect(page()?.dataset.oaBootPhase).toBe('waiting')
    expect(page()?.textContent).toBe('正在连接后台第 2 次连接，请稍等')
    vi.advanceTimersByTime(FAILED_AT_START_MS - 1000)
    expect(page()?.dataset.oaBootPhase).toBe('waiting')
    vi.advanceTimersByTime(1000)
    expect(page()?.dataset.oaBootPhase).toBe('unreachable')
  })

  it('keeps the attempt across the reload 「重试」 makes, and lets it go once the application is up', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    const first = open({ isReachable: true })
    vi.advanceTimersByTime(FAILED_AT_START_MS)
    first.page()?.querySelector('button')?.click()
    await vi.advanceTimersByTimeAsync(0)
    expect(first.reload).toHaveBeenCalledOnce()
    first.screen.dispose()
    // The reloaded page opens on the attempt the 「重试」 counted.
    const second = open({ session: first.session })
    expect(second.page()?.textContent).toBe('正在连接后台第 2 次连接，请稍等')
    second.screen.handOff()
    second.screen.dispose()
    expect(open({ session: first.session }).page()?.textContent).toBe('正在连接后台请稍等')
    vi.unstubAllGlobals()
  })

  it('offers only 「重试」 where nothing can restart the backend, and a plain sign without a kept icon', () => {
    const { page } = open()
    vi.advanceTimersByTime(FAILED_AT_START_MS)
    expect([...page()?.querySelectorAll('button') ?? []].map(button => button.textContent)).toEqual(['重试'])
    expect(page()?.querySelector('svg')).toBeNull()
  })

  it('counts the 60 seconds until the application is up, the plugins loading too, and reports a failed boot with 「重试」', () => {
    const { screen, page, root, isSourceReachable } = open()
    vi.advanceTimersByTime(FAILED_AT_START_MS)
    expect(page()?.dataset.oaBootPhase).toBe('unreachable')
    screen.fail('@openatelier/canvas (required): failed')
    expect(page()?.dataset.oaBootPhase).toBe('failed')
    expect(page()?.textContent).toContain('有插件没加载成功')
    expect(page()?.textContent).toContain('@openatelier/canvas (required): failed')
    vi.advanceTimersByTime(FAILED_AT_START_MS)
    expect(root()).not.toBeNull()
    const retry = [...page()?.querySelectorAll('button') ?? []].find(button => button.textContent === '重试')
    retry?.click()
    expect(isSourceReachable).toHaveBeenCalledOnce()
    expect(page()?.textContent).toBe('正在连接后台第 2 次连接，请稍等')
  })

  it('does not reload an application that came up while 「重试」 asked the source', async () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
    const answer = Promise.withResolvers<boolean>()
    const { screen, page, isSourceReachable, reload } = open()
    isSourceReachable.mockReturnValueOnce(answer.promise)
    vi.advanceTimersByTime(FAILED_AT_START_MS)
    page()?.querySelector('button')?.click()
    screen.handOff()
    answer.resolve(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(reload).not.toHaveBeenCalled()
    vi.unstubAllGlobals()
  })

  it('fades out when handed off, taking no keys meanwhile, and is gone right after; at once with reduced motion', () => {
    const matchMedia = vi.fn(() => ({ matches: false }))
    vi.stubGlobal('matchMedia', matchMedia)
    const first = open()
    first.screen.handOff()
    expect(first.root()?.hasAttribute('data-leaving')).toBe(true)
    expect(first.root()?.inert).toBe(true)
    vi.advanceTimersByTime(220)
    expect(first.root()).toBeNull()
    matchMedia.mockReturnValue({ matches: true })
    const second = open()
    second.screen.handOff()
    expect(second.root()).toBeNull()
    vi.unstubAllGlobals()
  })
})
