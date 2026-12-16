import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { chromium, type Locator, type Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { isolatedEnvironment, startCanvasWeb, startKeyedModel } from '../../shell/tests/composition/isolation.ts'
import { additions, disabled, required } from '../../shell/tests/composition/roster.ts'

function overlay(home: string, scripted: boolean) {
  const root = join(home, 'probe')
  mkdirSync(root)
  const name = '@fixture/oa-probe'
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    name, version: '1.0.0', type: 'module', exports: { '.': './index.js', './client': './client.js' },
    dsh: { client: { platform: 'web', inject: ['@openatelier/shell'] } },
  }))
  writeFileSync(join(root, 'index.js'), 'export function apply() {}')
  writeFileSync(join(root, 'client.js'), `window.__ModuleLoader__.load({id:'@fixture/oa-probe',factory:()=>({
    inject:['slots','canvas','canvases','uiWorkspace','sidebarRight','hostStatus'],apply(ctx){
      void ctx.loader.await().then(()=>{
        const slots=ctx.slots
        window.__OA_PROBE__={
          required:window.__DSH_BOOT__.required,
          ready:()=>ctx.uiWorkspace.defaultWorkspace()!==undefined,
          sessions:()=>ctx.canvas.components.getSnapshot().map(row=>[row.id,row.state.target?.session]),
          hostLink:()=>ctx.hostStatus.local.status.getSnapshot().state,
          canvases:()=>({current:ctx.canvases.current.getSnapshot(),list:ctx.canvases.list.getSnapshot(),trash:ctx.canvases.trash.getSnapshot(),
            switcher:ctx.canvases.switcher.getSnapshot()??null,removal:ctx.canvases.removal.getSnapshot()??null}),
          confirmSwitcher:()=>ctx.canvases.confirmSwitcher(),
          switchTo:id=>ctx.canvases.switchTo(id),
          confirmRemoval:()=>ctx.canvases.confirmRemoval(),
          restore:id=>ctx.canvases.restore(id),
          addresses:origin=>{
            const nav=ctx.sidebarRight
            nav.openResource('dsh-resource://file/one',{origin})
            nav.openContent('file',{},{origin})
            nav.openTab('browser',{origin,trigger:'auto'})
            nav.openResourceIn(origin,'dsh-resource://file/two')
            nav.openTabIn(origin,'browser')
          },
          states:Object.fromEntries(Array.from(ctx.loader.entries(), e=>[e.options.name,e.fiber?.state])),
          root:slots.entries('root').map(e=>e.module),
          content:slots.snapshot('factory:conversation.content').length===1,
          children:['hero.workspace','view','composer.dock'].map(k=>slots.entries('conversation.'+k).length)
        }
      })
    }
  })})`)
  const patch = join(root, 'probe.yml')
  const insert = [{ id: 'oa-probe', name: join(root, 'index.js') }]
  if (scripted) insert.push({ id: 'canvas-script', name: join(import.meta.dirname, 'support/scripted-model.mjs') })
  writeFileSync(patch, JSON.stringify([{ insert }]))
  return patch
}

interface Probe {
  states: Record<string, number>
  root: string[]
  content: boolean
  children: number[]
  required: string[]
}

const cards = '[data-oa-card]'
const editor = '[data-composer-input][contenteditable=true]'
const focus = editor + ':focus'
const reply = 'canvas test reply'

async function verifyBoot(page: Page) {
  await page.waitForFunction('!!window.__OA_PROBE__')
  await page.locator('[data-oa-canvas]').waitFor()
  await page.waitForFunction('window.__OA_PROBE__.ready()')
  expect(await page.evaluate(() => [document.documentElement.dataset.dsThemeSource, document.body.hasAttribute('data-ds-dark-theme')]))
    .toEqual(['dark', true])
  const probe = await page.evaluate<Probe>('window.__OA_PROBE__')
  const inactive = disabled.map(id => '@deepseek-ai/dsh-client-' + id.replace(/^client-/u, '').replace(/^entry-/u, 'ui-entry-'))
  for (const name of inactive) expect(probe.states[name], name).toBeUndefined()
  for (const name of [...additions.map(row => row.name), '@openatelier/ui-brand']) {
    const file = join(import.meta.dirname, '../..', name.slice('@openatelier/'.length), 'package.json')
    const manifest = JSON.parse(readFileSync(file, 'utf8')) as { dsh: { client: { inject?: string[] } } }
    for (const provider of manifest.dsh.client.inject ?? []) expect(inactive, name).not.toContain(provider)
  }
  expect(Object.entries(probe.states).filter(([, state]) => state !== 2)).toEqual([])
  expect(probe.root).toEqual(['@openatelier/shell'])
  expect(probe.content).toBe(true)
  expect(probe.children).toHaveLength(3)
  expect(probe.children.every(count => count > 0)).toBe(true)
  expect(probe.required.sort()).toEqual([...required].sort())
  for (const name of [...required, '@openatelier/ui-brand', '@deepseek-ai/dsh-client-ui-workspace',
    '@deepseek-ai/dsh-client-ui-sidebar-right', ...['agent-loop', 'shell', 'subagent', 'web-search']
      .map(id => '@deepseek-ai/dsh-client-ui-settings-' + id)]) {
    expect(probe.states[name], name).toBe(2)
  }
  expect(Object.keys(probe.states).some(name => name.includes('liveshare'))).toBe(false)
}

async function launch(page: Page, url: string, first: boolean) {
  await page.goto(url)
  await verifyBoot(page)
  if (first) {
    const next = page.getByRole('button', { name: 'Continue', exact: true })
    await next.waitFor()
    await page.getByText('About OpenAtelier 2.0', { exact: true }).waitFor()
    expect(await page.getByText('Preview Notice', { exact: true }).count()).toBe(0)
    await next.click()
    await next.waitFor({ state: 'hidden' })
  }
}

async function openCanvas(mode: 'fixed' | 'keyed' | 'script' = 'fixed', colorScheme: 'dark' | 'light' = 'dark') {
  const sandbox = isolatedEnvironment()
  const probe = overlay(sandbox.home, mode === 'script')
  const model = mode === 'keyed' ? await startKeyedModel(sandbox) : undefined
  if (model) onTestFinished(model.stop)
  const options = model ? { probe, model } : { probe, scripted: mode === 'script' }
  let web = await startCanvasWeb(sandbox, options)
  onTestFinished(() => web.stop())
  const browser = await chromium.launch({ headless: true })
  onTestFinished(() => browser.close())
  const page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: 'en-US', colorScheme })
  page.setDefaultTimeout(8000)
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', (line) => {
    if (/web boot: warning:|did not activate|is not declared|layout compat:/u.test(line.text())) errors.push(line.text())
  })
  await page.route('**/*', async (route) => {
    if (new URL(route.request().url()).hostname === '127.0.0.1') return route.continue()
    errors.push('Unexpected browser request to ' + new URL(route.request().url()).hostname)
    await route.abort()
  })
  onTestFinished(() => {
    expect(errors).toEqual([])
  })
  await launch(page, web.url, true)
  const stopHost = () => web.stop()
  const startHost = async () => {
    web = await startCanvasWeb(sandbox, { ...options, port: new URL(web.url).port })
  }
  return { page, sandbox, model, stopHost, startHost, restart: async () => {
    await page.goto('about:blank')
    await stopHost()
    await startHost()
    await launch(page, web.url, false)
  } }
}

/**
 * How long a test waits for where a canvas was left to reach its record on the Host: the camera rests a second first,
 * then the write goes through the Host, which takes longer on a busy machine (T-L5f follow-up).
 */
const VIEW_SAVED_TIMEOUT_MS = 8000
/** How long a focused input has to stay the same element before a test types into it. */
const INPUT_SETTLE_MS = 250
/** How long a sent message may take to leave the input before Enter is pressed again. */
const SEND_SETTLE_MS = 1000
/** How many times a message is sent before the test gives up. */
const SEND_ATTEMPTS = 4

/**
 * Wait until the focused input stays the same element. DSH builds a new session's input once more right after it takes
 * the focus (about 25 ms later); what is typed or marked in the first one is gone with it (T-L5f).
 * @param page - the page.
 */
async function settledInput(page: Page) {
  const input = page.locator(focus)
  await input.waitFor()
  await expect.poll(() => input.evaluate((element: HTMLElement) => {
    const isSeen = element.dataset.settleSeen === ''
    element.dataset.settleSeen = ''
    return isSeen
  }), { interval: INPUT_SETTLE_MS, timeout: 8000 }).toBe(true)
}

async function newChat(page: Page) {
  await page.getByRole('button', { name: 'New session', exact: true }).click()
  await settledInput(page)
}

// The stage orders DOM nodes by UUID. Preserve the identity of A before creating B.
async function addSecondCard(page: Page) {
  const id = await page.locator(cards).getAttribute('data-oa-card')
  if (!id) throw new Error('No source card')
  const first = page.locator('[data-oa-card="' + id + '"]')
  const second = page.locator('[data-oa-card]:not([data-oa-card="' + id + '"])')
  await page.keyboard.press('Meta+Alt+KeyN')
  await second.locator(focus).waitFor()
  await settledInput(page)
  return { first, second }
}

/**
 * Type a message into the focused input and send it. An Enter that reaches a session not ready yet is swallowed, so
 * the text stays in the input; Enter is pressed again until the input lets the message go (T-L5f).
 * @param page - the page.
 * @param text - the message.
 */
async function say(page: Page, text: string) {
  await settledInput(page)
  await page.keyboard.insertText(text)
  await expect.poll(() => page.locator(focus).textContent()).toContain(text)
  const input = page.locator(focus)
  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt += 1) {
    await page.keyboard.press('Enter')
    const isSent = await expect.poll(async () => (await input.textContent()) ?? '', { timeout: SEND_SETTLE_MS })
      .not.toContain(text).then(() => true, () => false)
    if (isSent) return
  }
  throw new Error(`the message "${text}" did not leave the input after ${String(SEND_ATTEMPTS)} presses of Enter`)
}

async function firstCardPosition(card: Locator) {
  return card.evaluate((element: HTMLElement) => {
    const name = document.querySelector('[data-oa-canvas-name]')
    const island = name?.closest('[class*="_island"]')
    const head = element.querySelector('[data-oa-card-head]')
    if (!island || !head) throw new Error('Missing canvas island or card header')
    const a = island.getBoundingClientRect()
    const b = head.getBoundingClientRect()
    if (!a.width || !a.height || !b.width || !b.height) throw new Error('Missing layout boxes')
    const overlaps = a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    return { x: element.offsetLeft, y: element.offsetTop, islandBottom: a.bottom, headTop: b.top, overlaps }
  })
}

it('boots the complete graph, sends on the focused card and restores it after restart', async () => {
  const { page, restart } = await openCanvas()
  await newChat(page)
  const initial = await firstCardPosition(page.locator(cards))
  expect(initial.overlaps, JSON.stringify(initial)).toBe(false)
  expect(initial.headTop - initial.islandBottom).toBeGreaterThanOrEqual(12)
  await say(page, '你好')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const { first, second } = await addSecondCard(page)
  await second.getByText('Default workspace', { exact: true }).waitFor()
  // Wait for the editable hero, which can replace the settling composer after the initial focus request.
  await second.locator(focus).hover({ trial: true })
  await page.keyboard.insertText('草稿二')
  await expect.poll(() => second.locator(editor).textContent()).toContain('草稿二')
  await first.locator('[data-oa-card-head]').click({ position: { x: 40, y: 18 } })
  await first.locator(focus).waitFor()
  await page.keyboard.insertText('草稿一')
  await expect.poll(() => first.locator(editor).textContent()).toContain('草稿一')
  expect(await second.locator(editor).textContent()).toContain('草稿二')
  await page.reload()
  await verifyBoot(page)
  await page.locator(cards).nth(1).waitFor()
  await restart()
  await page.locator(cards).nth(1).waitFor()
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await firstCardPosition(first)).toEqual(initial)
})

it('tells the link to the Host: connected, reconnecting while the Host is down, connected again once it is back (G8)', async () => {
  const { page, stopHost, startHost } = await openCanvas()
  const hostLink = () => page.evaluate(() => (window as unknown as { __OA_PROBE__: { hostLink(): string } }).__OA_PROBE__.hostLink())
  await expect.poll(hostLink).toBe('connected')
  await stopHost()
  await expect.poll(hostLink, { timeout: 15_000 }).toBe('reconnecting')
  await startHost()
  await expect.poll(hostLink, { timeout: 30_000 }).toBe('connected')
})

interface CanvasListProbe {
  current: string
  list: { id: string; name: string; isDefault: boolean; cardCount: number }[]
  trash: { id: string; name: string }[]
  switcher: { selected: string } | null
  removal: { canvasId: string; refused?: string } | null
}

/** The canvas list as the window's model has it; the menu that draws it comes with S13's interface. */
function canvasList(page: Page) {
  return page.evaluate(() => (window as unknown as { __OA_PROBE__: { canvases(): CanvasListProbe } }).__OA_PROBE__.canvases())
}

/** Send a canvas list command the menu will send once it is drawn (S13, 乙 item 8). */
function canvasCommand(page: Page, name: 'confirmSwitcher' | 'confirmRemoval' | 'switchTo' | 'restore', id?: string) {
  return page.evaluate(([command, canvasId]) => {
    const probe = (window as unknown as { __OA_PROBE__: Record<string, (id?: string) => unknown> }).__OA_PROBE__
    return probe[command]!(canvasId)
  }, [name, id] as const)
}

it('makes a canvas with ⇧⌘E, each canvas keeping its cards, camera and focused card on the Host; ⇧⌘J and ⌥⇧⌘⌫ (web) only ask (C7)', async () => {
  const { page, sandbox, restart } = await openCanvas()
  const canvasName = page.locator('[data-oa-canvas-name]')
  await newChat(page)
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  const home = (await canvasList(page)).current
  // A real ⌘ + drag moves the camera of the first canvas.
  await page.keyboard.down('Meta')
  await page.mouse.move(900, 600)
  await page.mouse.down()
  await page.mouse.move(700, 500, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  const panned = await cameraOf(page)
  expect(panned.transform).not.toBe('translate(0px, 0px) scale(1)')
  const focusedCard = await page.locator(cards + '[data-focused]').getAttribute('data-oa-card')

  await page.keyboard.press('Shift+Meta+KeyE')
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  expect(await page.locator(cards).count()).toBe(0)
  expect((await cameraOf(page)).transform).toBe('translate(0px, 0px) scale(1)')
  const made = await canvasList(page)
  expect(made.list.map(canvas => [canvas.name, canvas.isDefault, canvas.cardCount])).toEqual([['Canvas 1', true, 1], ['Canvas 2', false, 0]])
  const second = made.current
  // Where the first canvas was left is on the Host, camera and focused card.
  await expect.poll(() => storedRecord(sandbox.home, home)?.view?.camera, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBeDefined()
  expect(storedRecord(sandbox.home, home)?.view?.focusCardId).toBe(focusedCard)

  // ⇧⌘⌫ (⌥⇧⌘⌫ on the web) asks about the canvas shown; nothing is deleted until the user says yes.
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await expect.poll(async () => (await canvasList(page)).removal).toEqual({ canvasId: second })
  expect((await canvasList(page)).list).toHaveLength(2)
  // ⇧⌘J opens the switcher on the canvas shown; a second press picks the next, going round.
  await page.keyboard.press('Shift+Meta+KeyJ')
  await expect.poll(async () => (await canvasList(page)).switcher).toEqual({ selected: second })
  await page.keyboard.press('Shift+Meta+KeyJ')
  await expect.poll(async () => (await canvasList(page)).switcher).toEqual({ selected: home })
  await canvasCommand(page, 'confirmSwitcher')
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.locator(cards + '[data-focused]').waitFor()
  expect(await cameraOf(page)).toEqual(panned)

  // A restart comes back to the canvas this client showed last, at the camera and focused card it was left with.
  await restart()
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  await page.locator(cards + '[data-focused]').waitFor()
  expect((await cameraOf(page)).transform).toBe(panned.transform)

  // Deleting the canvas shown goes to the one above; restoring brings it back to its place and shows it.
  await canvasCommand(page, 'switchTo', second)
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await expect.poll(async () => (await canvasList(page)).removal).toEqual({ canvasId: second })
  await canvasCommand(page, 'confirmRemoval')
  await canvasName.filter({ hasText: 'Canvas 1' }).waitFor()
  expect((await canvasList(page)).trash.map(canvas => canvas.name)).toEqual(['Canvas 2'])
  await canvasCommand(page, 'restore', second)
  await canvasName.filter({ hasText: 'Canvas 2' }).waitFor()
  expect((await canvasList(page)).list.map(canvas => canvas.name)).toEqual(['Canvas 1', 'Canvas 2'])

  // The default canvas is never deleted: ⇧⌘⌫ there only says so.
  await canvasCommand(page, 'switchTo', home)
  await page.keyboard.press('Alt+Shift+Meta+Backspace')
  await expect.poll(async () => (await canvasList(page)).removal).toEqual({ canvasId: home, refused: 'default' })
})

it('keeps the active tab when closing settings', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.press('Meta+Alt+Comma')
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.waitFor()
  await panel.getByText('General', { exact: true }).first().waitFor()
  await page.keyboard.press('Meta+Alt+KeyW')
  await panel.waitFor({ state: 'hidden' })
  expect(await page.locator(cards).count()).toBe(1)
})

it('stays dark in a light browser and offers only the dark appearance', async () => {
  const { page } = await openCanvas('fixed', 'light')
  expect(await page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches)).toBe(true)
  await page.keyboard.press('Meta+Alt+Comma')
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.waitFor()
  const appearance = (name: string) => panel.getByRole('button', { name, exact: true })
  await appearance('Dark').waitFor()
  expect(await appearance('Dark').getAttribute('aria-pressed')).toBe('true')
  expect(await appearance('Dark').isDisabled()).toBe(false)
  expect(await appearance('Light').isDisabled()).toBe(true)
  expect(await appearance('System').isDisabled()).toBe(true)
  await appearance('Light').click({ force: true })
  expect(await page.evaluate(() => document.documentElement.dataset.dsThemeSource)).toBe('dark')
})

it('opens an untitled chat at 440 by 360 without showing its workspace name', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const head = card.locator('[data-oa-card-head]')
  await expect.poll(() => head.innerText()).toContain('New session')
  expect(await card.boundingBox()).toMatchObject({ width: 440, height: 360 })
  await page.keyboard.type('Check the new chat title')
  await page.keyboard.press('Enter')
  await expect.poll(() => head.innerText(), { timeout: 15_000 }).toContain('canvas test reply')
})

it('loads bundled canvas fonts and keeps custom fonts ahead of them', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const head = page.locator('[data-oa-card-head]').first()
  const fonts = await head.evaluate(async (element) => {
    const text = await document.fonts.load('13px "Inter Var"', 'Canvas Ł')
    const code = await document.fonts.load('13px "JetBrains Mono Var"', 'const')
    const style = getComputedStyle(element)
    return {
      text: text.length,
      code: code.length,
      family: style.fontFamily,
      size: style.fontSize,
      height: element.getBoundingClientRect().height,
      codeFamily: style.getPropertyValue('--ds-font-family-code').trim(),
    }
  })
  expect(fonts.text).toBe(2)
  expect(fonts.code).toBe(1)
  expect(fonts.family).toMatch(/^"Inter Var",/u)
  expect(fonts.codeFamily).toMatch(/^['"]JetBrains Mono Var['"],/u)
  expect(fonts.size).toBe('13px')
  expect(fonts.height).toBe(36)
  await page.evaluate(() => {
    document.body.style.setProperty('--dsh-font-family-text', 'Arial')
    document.body.style.setProperty('--dsh-font-family-code', 'Menlo')
    document.body.style.setProperty('--dsh-content-font-size', '18px')
  })
  expect(await head.evaluate(element => getComputedStyle(element).fontFamily)).toMatch(/^Arial, "Inter Var"/u)
  expect(await head.evaluate(element => getComputedStyle(element).getPropertyValue('--ds-font-family-code').trim())).toMatch(/^Menlo, ['"]JetBrains Mono Var/u)
  expect(await head.evaluate(element => getComputedStyle(element).fontSize)).toBe('13px')
})

it('paints the spec dark palette and shows the camera-bound dot grid only while a card is arranged', async () => {
  const { page } = await openCanvas()
  const stage = page.locator('[data-oa-canvas]')
  const dotSpacing = () => stage.evaluate(element => element.style.getPropertyValue('--oa-dot-spacing'))
  expect(await stage.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(19, 20, 22)')
  const dots = () => stage.evaluate(element => getComputedStyle(element).backgroundImage)
  expect(await dots()).toBe('none')
  expect(await dotSpacing()).toBe('20px')
  await newChat(page)
  const card = page.locator(cards).first()
  const head = await card.locator('[data-oa-card-head]').boundingBox()
  if (!head) throw new Error('No card head')
  // The middle of the header is clear of the title and of the buttons on the right (the pin sits at width - 120).
  await page.mouse.move(head.x + head.width / 2, head.y + 18)
  await page.mouse.down()
  await page.mouse.move(head.x + head.width / 2 + 40, head.y + 38, { steps: 6 })
  expect(await dots()).toBe('radial-gradient(circle, rgba(255, 255, 255, 0.13) 1px, rgba(0, 0, 0, 0) 1.2px)')
  await page.mouse.up()
  expect(await dots()).toBe('none')
  expect(await card.evaluate(element => getComputedStyle(element).backgroundColor)).toBe('rgb(30, 31, 34)')
  expect(await card.evaluate(element => getComputedStyle(element).boxShadow)).toContain('rgba(84, 138, 247, 0.7)')
  const box = await stage.boundingBox()
  if (!box) throw new Error('canvas stage has no box')
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.keyboard.down('Meta')
  for (let notch = 0; notch < 5; notch += 1) await page.mouse.wheel(0, 100)
  await page.keyboard.up('Meta')
  const zoomLabel = page.locator('[data-oa-canvas-control]').getByRole('button').first()
  await expect.poll(() => zoomLabel.innerText()).not.toBe('100%')
  const percent = Number.parseInt(await zoomLabel.innerText(), 10)
  expect(Number.parseFloat(await dotSpacing())).toBeCloseTo(20 * percent / 100, 0)
})

it('fades only the scrollable edges of a long chat and hides its idle thumb', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  for (let turn = 0; turn < 4; turn += 1) {
    await say(page, 'Scroll through conversation turn ' + String(turn))
    await page.locator('p').filter({ hasText: reply }).nth(turn).waitFor()
  }
  const port = page.locator('[data-conversation-scroll]').first()
  const edges = () => port.evaluate((element) => {
    const style = getComputedStyle(element)
    return [style.getPropertyValue('--oa-fade-top'), style.getPropertyValue('--oa-fade-bottom')]
  })
  await port.evaluate((element) => { element.scrollTop = 0 })
  await expect.poll(edges).toEqual(['0px', '18px'])
  await port.hover()
  await page.mouse.wheel(0, 100)
  await expect.poll(edges).toEqual(['18px', '18px'])
  await page.mouse.move(800, 500)
  const thumb = () => port.evaluate(element => getComputedStyle(element).getPropertyValue('--dsh-scrollbar-thumb').trim())
  await expect.poll(thumb).toBe('rgba(255, 255, 255, 0.18)')
  await expect.poll(thumb).toBe('rgba(0, 0, 0, 0)')
  await port.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect.poll(edges).toEqual(['18px', '0px'])
})

it('keeps header actions aligned and moves tab creation to the strip after the first tab', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const head = page.locator('[data-oa-card-head]')
  const more = head.getByRole('button', { name: 'More', exact: true })
  const add = head.getByRole('button', { name: 'Add another tab' })
  expect(await add.count()).toBe(0)
  await more.click()
  const action = page.getByRole('menuitem', { name: 'Add another tab' })
  await action.waitFor()
  await page.keyboard.press('Escape')
  await action.waitFor({ state: 'hidden' })
  await head.click({ button: 'right' })
  await action.click()
  await add.waitFor()
  const [strip, plus, menu] = await Promise.all([head.getByRole('tablist').boundingBox(), add.boundingBox(), more.boundingBox()])
  if (!strip || !plus || !menu) throw new Error('Missing header actions')
  expect(strip.x + strip.width).toBeLessThanOrEqual(plus.x)
  expect(plus.x + plus.width).toBeLessThanOrEqual(menu.x)
  expect(plus.y + plus.height / 2).toBe(strip.y + strip.height / 2)
  expect(menu).toMatchObject({ width: 24, height: 24 })
  await head.getByRole('tab').last().getByRole('button', { name: 'Close tab' }).click()
  await head.getByRole('tablist').waitFor({ state: 'hidden' })
  expect(await add.count()).toBe(0)
})

it('creates a tab from the real menu and switches back to its draft', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.locator(cards).getByRole('button', { name: 'New session' }).click()
  await page.locator(focus).waitFor()
  await page.keyboard.insertText('第一段草稿')
  await page.locator('[data-oa-card-head]').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.locator(cards).getByRole('button', { name: 'New session' }).click()
  await page.locator(focus).waitFor()
  await page.keyboard.insertText('第二段草稿')
  await page.getByRole('tab').first().click()
  await expect.poll(() => page.locator(focus).textContent()).toBe('第一段草稿')
})

it('opens on the canvas without asking for an API key when no model has credentials (owner 2026-12-16)', async () => {
  const { page } = await openCanvas('keyed')
  await page.locator('[data-oa-canvas]').waitFor()
  // The official-DeepSeek step used to open by itself a moment after boot.
  await page.waitForTimeout(1500)
  expect(await page.getByText('Add an API key to get started', { exact: true }).count()).toBe(0)
  expect(await page.getByRole('dialog').count()).toBe(0)
  await newChat(page)
})

it('routes the first credential through Settings to the keyed loopback model', async () => {
  const { page, model, restart } = await openCanvas('keyed')
  if (!model) throw new Error('Missing keyed endpoint')
  await newChat(page)
  await say(page, 'before credentials')
  await page.getByText(/This model needs credentials/).first().waitFor()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.getByText('Models', { exact: true }).click()
  expect(model.requests()).toEqual([])
  await panel.getByLabel('API key', { exact: true }).waitFor()
  await panel.getByLabel('API key', { exact: true }).fill('wrong-key')
  await panel.getByText('Apply', { exact: true }).click()
  await panel.getByRole('button', { name: 'Apply' }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Meta+Alt+KeyW')
  await page.locator(editor).click()
  await say(page, 'wrong key')
  await expect.poll(() => model.requests().map(request => request.status)).toContain(401)
  await page.getByText(/API key is invalid/).first().waitFor()
  await page.keyboard.press('Meta+Alt+Comma')
  await panel.getByRole('button', { name: /Edit DeepSeek/ }).click()
  await panel.getByLabel('Replace API key').click()
  await panel.getByLabel('API key', { exact: true }).fill(model.key)
  await panel.getByText('Apply', { exact: true }).click()
  await panel.getByRole('button', { name: 'Apply' }).waitFor({ state: 'hidden' })
  await page.keyboard.press('Meta+Alt+KeyW')
  await page.locator(editor).click()
  await say(page, 'correct key')
  const responses = page.locator('p').filter({ hasText: 'mock response recovered' })
  await responses.first().waitFor()
  for (const [index, action] of ['reload', 'restart'].entries()) {
    const before = model.requests().length
    if (action === 'reload') {
      await page.reload()
      await verifyBoot(page)
    } else await restart()
    await responses.first().waitFor()
    await page.locator(editor).click()
    await say(page, action)
    await responses.nth(index + 1).waitFor()
    expect(model.requests().length).toBeGreaterThan(before)
    expect(model.requests().at(-1)).toEqual({ path: '/v1/messages', status: 200 })
  }
  expect(model.requests().every(request => request.path === '/v1/messages')).toBe(true)
})

it('renames the focused conversation and restores its archived entry from the island', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'record')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await page.keyboard.press('Meta+Alt+KeyG')
  const name = page.getByRole('dialog').locator('input')
  await name.fill('山 谷')
  await name.press('Enter')
  await expect.poll(() => page.title()).toContain('山 谷')
  await page.keyboard.press('Meta+Alt+KeyA')
  await page.getByText('Unarchive', { exact: true }).waitFor()
  await page.keyboard.press('Meta+Alt+KeyW')
  await page.getByRole('button', { name: 'Sessions', exact: true }).click()
  await page.getByRole('button', { name: /^Archived/u }).click()
  await page.locator('[data-archived=true]').filter({ hasText: '山 谷' }).waitFor()
  await page.getByText('Unarchive', { exact: true }).click()
  await page.getByRole('button', { name: /^All/u }).click()
  await page.locator('[data-archived=false]').filter({ hasText: '山 谷' }).click()
  await page.locator(focus).waitFor()
})

it('draws the island as grip, canvas name, divider, Sessions, New session, Search and the gear on one 36 high strip', async () => {
  const { page } = await openCanvas()
  const island = page.locator('[data-oa-island]')
  await island.locator('[data-oa-canvas-name]').waitFor()
  const layout = await island.evaluate((element) => {
    const box = element.getBoundingClientRect()
    // Slots render inside layout-neutral anchors; the parts are what the flex strip actually lays out.
    const laidOut = (node: Element): Element[] => getComputedStyle(node).display === 'contents' ? [...node.children].flatMap(laidOut) : [node]
    const parts = [...element.children].flatMap(laidOut)
    return {
      box: { left: box.left, top: box.top, height: box.height },
      parts: parts.map((part) => {
        const rect = part.getBoundingClientRect()
        const name = part.getAttribute('aria-label') ?? (part.textContent ?? '').trim()
        return { name, decoration: part.getAttribute('aria-hidden') === 'true', width: rect.width, height: rect.height, middle: rect.top + rect.height / 2 }
      }),
    }
  })
  expect(layout.box).toEqual({ left: 76, top: 8, height: 36 })
  const names = layout.parts.map(part => part.decoration ? '|' : part.name)
  expect(names).toEqual(['|', 'CCanvas 1', '|', 'Sessions', 'New session', expect.stringMatching(/^Search/u), 'Settings'])
  const [grip, , divider, sessions, newSession, search] = layout.parts
  expect([grip?.width, grip?.height]).toEqual([12, 28])
  expect([divider?.width, divider?.height]).toEqual([1, 16])
  for (const button of [sessions, newSession]) expect([button?.width, button?.height]).toEqual([28, 28])
  expect(search?.height).toBe(28)
  // Every part sits on the strip's center line.
  for (const part of layout.parts) expect(Math.abs(part.middle - (layout.box.top + layout.box.height / 2))).toBeLessThanOrEqual(0.5)
  // Nothing unread yet, so the Sessions icon carries no count.
  expect(await island.getByRole('button', { name: 'Sessions', exact: true }).textContent()).toBe('')
})

// The zoom chip reads the camera's zoom; the world layer's transform is where the camera is.
async function cameraOf(page: Page) {
  const zoom = await page.locator('[data-oa-canvas-control] button[aria-haspopup="menu"]').innerText()
  const transform = await page.locator('[data-oa-world]').evaluate(element => (element as HTMLElement).style.transform)
  return { zoom: zoom.replace(/\s*⌄$/u, ''), transform }
}

it('zooms the canvas with ⌥⌘= ⌥⌘− ⌥⌘0 on the web, frames all with ⇧⌘1, brings the focused card back with ⇧⌘2, and draws by tier', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const canvas = page.locator('[data-oa-canvas]')
  expect((await cameraOf(page)).zoom).toBe('100%')
  await page.keyboard.press('Meta+Alt+Equal')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('110%')
  for (const expected of ['100%', '90%', '80%', '70%', '60%', '50%']) {
    await page.keyboard.press('Meta+Alt+Minus')
    await expect.poll(async () => (await cameraOf(page)).zoom).toBe(expected)
  }
  expect(await canvas.getAttribute('data-oa-tier')).toBe('normal')
  await page.keyboard.press('Meta+Alt+Minus')
  await expect.poll(() => canvas.getAttribute('data-oa-tier')).toBe('thumb')
  // Below 50% what was half typed stops taking keys.
  expect(await page.locator(focus).count()).toBe(0)
  for (let step = 0; step < 2; step += 1) await page.keyboard.press('Meta+Alt+Minus')
  await expect.poll(() => canvas.getAttribute('data-oa-tier')).toBe('summary')
  await page.keyboard.press('Meta+Alt+Digit0')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('100%')
  expect(await canvas.getAttribute('data-oa-tier')).toBe('normal')
  // Pan the card out of sight, then ⇧⌘2 brings the focused card back whole.
  const card = page.locator(cards)
  await page.keyboard.down('Meta')
  await page.mouse.move(900, 600)
  await page.mouse.down()
  await page.mouse.move(-900, 600, { steps: 8 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  const outOfSight = await card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.right < 0 || box.left > window.innerWidth
  })
  expect(outOfSight).toBe(true)
  await page.keyboard.press('Meta+Shift+Digit2')
  await expect.poll(() => card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight
  })).toBe(true)
  await page.keyboard.press('Meta+Shift+Digit1')
  await expect.poll(async () => (await cameraOf(page)).zoom).toBe('100%')
})

it('draws a ⌘ + drag pan at once while a key zoom is still gliding, without sliding after it', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const world = page.locator('[data-oa-world]')
  await page.mouse.move(900, 600)
  // The pan starts inside the 220 ms glide of the key zoom.
  await page.keyboard.press('Meta+Alt+Minus')
  await page.keyboard.down('Meta')
  await page.mouse.down()
  await page.mouse.move(600, 500, { steps: 3 })
  const drawn = await world.evaluate((element) => {
    const layer = element as HTMLElement
    const shown = new DOMMatrix(getComputedStyle(layer).transform)
    const target = new DOMMatrix(layer.style.transform)
    return { transition: layer.style.transition, offset: Math.hypot(shown.e - target.e, shown.f - target.f) }
  })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  expect(drawn.transition).toBe('')
  expect(drawn.offset).toBeLessThan(0.5)
})

it('keeps the canvas still when focus lands in a card out of sight, by Tab or by script', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { second } = await addSecondCard(page)
  const chip = page.locator('[data-oa-canvas-control]')
  const chipBefore = await chip.boundingBox()
  // Off to the right: the browser scrolls a box only to positive offsets.
  await page.keyboard.down('Meta')
  for (let pan = 0; pan < 2; pan += 1) {
    await page.mouse.move(100, 800)
    await page.mouse.down()
    await page.mouse.move(1500, 800, { steps: 6 })
    await page.mouse.up()
  }
  await page.keyboard.up('Meta')
  expect(await page.locator(cards).evaluateAll(elements => elements.every((element) => {
    const box = element.getBoundingClientRect()
    return box.right < 0 || box.left > window.innerWidth
  }))).toBe(true)
  await page.mouse.click(800, 500)
  for (let press = 0; press < 12; press += 1) await page.keyboard.press('Tab')
  await second.locator(editor).evaluate((element) => { (element as HTMLElement).focus() })
  const scrolled = await page.locator('[data-oa-canvas]').evaluate((stage) => {
    const moved: string[] = []
    for (let box: Element | null = stage; box !== null; box = box.parentElement) {
      if (box.scrollLeft !== 0 || box.scrollTop !== 0) moved.push(box.tagName + ' ' + String(box.scrollLeft) + ',' + String(box.scrollTop))
    }
    return moved
  })
  expect(scrolled).toEqual([])
  expect(await chip.boundingBox()).toEqual(chipBefore)
})

it('pans with ⌘ from a chat card\'s header and title, and rests a trackpad pinch at exactly 100% within 3%', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const placeOf = () => card.evaluate((element: HTMLElement) => ({ x: element.offsetLeft, y: element.offsetTop }))
  const place = await placeOf()
  const head = await headerPoint(card)
  const title = await card.locator('[data-oa-card-head] [class*="title"]').first().boundingBox()
  if (!title) throw new Error('No card title')
  for (const start of [head, { x: title.x + 4, y: title.y + title.height / 2 }]) {
    const before = await cameraOf(page)
    await page.mouse.move(start.x, start.y)
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(start.x + 50, start.y + 30, { steps: 6 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    expect((await cameraOf(page)).transform).not.toBe(before.transform)
    expect(await placeOf()).toEqual(place)
  }
  // A trackpad pinch is a ⌃ + wheel of small pixel steps; 0.97 to 1.03 shows exactly 100%.
  const scaleOf = async () => Number(/scale\((?<zoom>[^)]+)\)/u.exec((await cameraOf(page)).transform)?.groups?.zoom)
  await page.mouse.move(800, 500)
  await page.keyboard.down('Control')
  await page.mouse.wheel(0, 5)
  await expect.poll(scaleOf).toBeCloseTo(Math.exp(-0.05), 4)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBe(1)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBe(1)
  await page.mouse.wheel(0, -3)
  await expect.poll(scaleOf).toBeCloseTo(Math.exp(0.04), 4)
  await page.keyboard.up('Control')
})

it('does nothing for a plain wheel or a plain drag on the empty canvas, and says so the first 3 times only', async () => {
  const { page } = await openCanvas()
  const before = await cameraOf(page)
  const hint = page.locator('[data-oa-hint]')
  await page.mouse.move(700, 500)
  await page.mouse.wheel(0, 300)
  await expect.poll(() => hint.getAttribute('data-oa-hint')).toBe('wheel-blank')
  expect(await hint.innerText()).toContain('⌘')
  for (let wheel = 0; wheel < 4; wheel += 1) await page.mouse.wheel(0, 300)
  expect(await cameraOf(page)).toEqual(before)
  expect(await page.evaluate(() => localStorage.getItem('openatelier.canvas.hint.wheel-blank'))).toBe('3')
  await page.mouse.move(600, 400)
  await page.mouse.down()
  await page.mouse.move(760, 520, { steps: 6 })
  await page.mouse.up()
  await expect.poll(() => hint.getAttribute('data-oa-hint')).toBe('drag-blank')
  expect(await cameraOf(page)).toEqual(before)
  await hint.waitFor({ state: 'detached', timeout: 4000 })
})

it('opens the Sessions panel on the canvas under the island with the cursor in the filter, and closes it on Esc or outside', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'panel record')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const sessions = page.getByRole('button', { name: 'Sessions', exact: true })
  await sessions.click()
  const panel = page.getByRole('region', { name: 'Sessions', exact: true })
  const filter = panel.getByRole('searchbox', { name: 'Find sessions' })
  await expect.poll(() => filter.evaluate(element => element === document.activeElement)).toBe(true)
  const geometry = await panel.evaluate((element) => {
    const box = element.getBoundingClientRect()
    const island = document.querySelector('[data-oa-island]')?.getBoundingClientRect()
    const opener = document.querySelector('[data-oa-island-sessions]')?.getBoundingClientRect()
    if (!island || !opener) throw new Error('Missing island')
    // No scrim: a point beside the panel still reaches the canvas.
    const beside = document.elementFromPoint(box.right + 40, box.top + 40)
    return { left: box.left, top: box.top, width: box.width, islandBottom: island.bottom, openerLeft: opener.left, besideCanvas: beside?.closest('[data-oa-canvas]') !== null }
  })
  expect(geometry.width).toBe(324)
  expect(geometry.top - geometry.islandBottom).toBe(8)
  expect(geometry.left).toBe(geometry.openerLeft - 40)
  expect(geometry.besideCanvas).toBe(true)
  expect(await sessions.getAttribute('aria-pressed')).toBe('true')
  // One workspace group holding the conversation; the state tabs count it.
  const group = panel.getByRole('group', { name: 'Default workspace' })
  await group.locator('[data-session-row]').first().waitFor()
  expect(await panel.getByRole('button', { name: /^All/u }).getAttribute('aria-pressed')).toBe('true')
  // The pin is always there and not usable until the session list card exists.
  expect(await panel.getByRole('button', { name: 'Pin to canvas' }).getAttribute('aria-disabled')).toBe('true')
  // A folded group stays folded when the panel opens again.
  await group.getByRole('button', { expanded: true }).click()
  expect(await group.locator('[data-session-row]').count()).toBe(0)
  await page.keyboard.press('Escape')
  await sessions.click()
  expect(await group.getByRole('button', { expanded: false }).count()).toBe(1)
  expect(await group.locator('[data-session-row]').count()).toBe(0)
  await group.getByRole('button', { expanded: false }).click()
  await group.locator('[data-session-row]').first().waitFor()
  await filter.focus()
  await page.keyboard.insertText('no such session')
  await panel.getByText('No session matches "no such session"', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await expect.poll(() => sessions.evaluate(element => element === document.activeElement)).toBe(true)
  await sessions.click()
  await panel.waitFor()
  await page.mouse.click(900, 600)
  await panel.waitFor({ state: 'detached' })
})

it('opens a session from the Sessions panel beside the focused card, or brings its card on this canvas back into view (L5)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'stays on the canvas')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  // The stage orders cards by UUID, so the first card is held by its id.
  const homeId = await page.locator(cards).getAttribute('data-oa-card') ?? ''
  const home = page.locator('[data-oa-card="' + homeId + '"]')
  await home.locator('[data-oa-card-head]').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await page.getByText('Chat', { exact: true }).click()
  await home.getByRole('button', { name: 'New session' }).click()
  await say(page, 'leaves the canvas')
  await home.locator('p').filter({ hasText: reply }).filter({ visible: true }).waitFor()
  // Closing the tab drops the component, so the session is no longer on this canvas; its card stays focused.
  await page.keyboard.press('Meta+Alt+KeyW')
  // One tab left draws as the card's title row, not a tab strip.
  await expect.poll(() => home.getByRole('tab').count()).toBeLessThan(2)
  const worldRect = (card: Locator) => card.evaluate((element: HTMLElement) =>
    ({ x: element.offsetLeft, y: element.offsetTop, w: element.offsetWidth }))
  const origin = await worldRect(home)
  const panel = page.getByRole('region', { name: 'Sessions', exact: true })
  const rows = panel.locator('[data-session-row]')
  const openFromPanel = async (row: Locator) => {
    await page.getByRole('button', { name: 'Sessions', exact: true }).click()
    await rows.nth(1).waitFor()
    await row.click()
    await panel.waitFor({ state: 'detached' })
  }
  const metaDrag = async (fromX: number, toX: number) => {
    await page.mouse.move(fromX, 900)
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(toX, 900, { steps: 12 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
  }
  // With the card in the middle of the screen a free spot in view would be on its left; beside it is on its right.
  await metaDrag(300, 900)
  await openFromPanel(rows.filter({ hasNot: page.getByLabel('On this canvas') }))
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const opened = page.locator('[data-oa-card]:not([data-oa-card="' + homeId + '"])')
  expect(await worldRect(opened)).toMatchObject({ x: origin.x + origin.w + 12, y: origin.y })
  await opened.locator(focus).waitFor()
  // Pan the first card out of sight, then open its session again: the camera brings that card back, no third card.
  await metaDrag(1500, 100)
  const isInView = (card: Locator) => card.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.left >= 0 && box.right <= window.innerWidth && box.top >= 0 && box.bottom <= window.innerHeight
  })
  expect(await isInView(home)).toBe(false)
  // Both sessions are on the canvas now; the one not marked current is the first card's.
  await openFromPanel(panel.locator('[data-session-row][aria-current="false"]'))
  await expect.poll(() => isInView(home)).toBe(true)
  await home.locator(focus).waitFor()
  expect(await page.locator(cards).count()).toBe(2)
})

it('keeps an empty card through restart and accepts new chats beside it', async () => {
  const { page, restart } = await openCanvas()
  await page.mouse.click(250, 150, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).waitFor()
  await restart()
  await page.getByText('Chat', { exact: true }).waitFor()
  await page.mouse.click(1100, 260, { button: 'right' })
  await page.getByText('New chat', { exact: true }).click()
  await page.locator(editor).waitFor()
  await say(page, 'other card')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await page.locator(cards).count()).toBe(2)
})

async function dropNote(page: Page, target: Locator) {
  const transfer = await page.evaluateHandle(() => {
    const files = new DataTransfer()
    files.items.add(new File(['one'], '中文 附件.txt', { type: 'text/plain' }))
    return files
  })
  for (const event of ['dragenter', 'dragover', 'drop']) {
    await target.locator(editor).dispatchEvent(event, { dataTransfer: transfer })
  }
  await transfer.dispose()
}

it('drops an attachment only on its receiving card and keeps it through a tab switch', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await dropNote(page, first)
  const rail = '[aria-label="Pending attachments"]'
  await first.locator(rail).waitFor()
  expect(await second.locator(rail).count()).toBe(0)
  await first.locator('[data-oa-card-head]').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await page.getByText('Chat', { exact: true }).click()
  await first.getByRole('button', { name: 'New session' }).click()
  await first.locator(focus).waitFor()
  await first.getByRole('tab').first().click()
  await first.locator(rail).waitFor()
})

it('reveals an existing session from the picker and removes the unused card', async () => {
  const { page, restart } = await openCanvas()
  await newChat(page)
  await say(page, 'find this')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const original = await page.locator(cards).getAttribute('data-oa-card')
  await page.mouse.click(1510, 850, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.getByRole('button', { name: 'Recent sessions' }).click()
  await page.getByRole('searchbox').fill('default')
  const [closed] = await Promise.all([
    page.waitForResponse(response => response.request().postData()?.includes('close-card') === true),
    page.locator('[data-archived=false]').filter({ hasText: reply }).click(),
  ])
  expect(closed.ok()).toBe(true)
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
  await restart()
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
})

it('records only the initiating component when a different card has focus', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const [[componentId, session]] = await page.evaluate<[[string, string]]>('window.__OA_PROBE__.sessions()')
  await addSecondCard(page)
  const events: Promise<unknown>[] = []
  page.on('console', (line) => {
    if (line.type() === 'debug' && line.text().startsWith('Canvas open')) events.push(line.args()[1]!.jsonValue())
  })
  await page.evaluate('window.__OA_PROBE__.addresses(' + JSON.stringify(session) + ')')
  // The two addresses go through the canvas, whose notice comes after its queue and stays on the shared notice line.
  await page.getByText('This kind of content cannot be shown on the canvas yet').first().waitFor()
  await expect.poll(() => events.length).toBe(5)
  const canvasId = await page.locator('[data-oa-canvas]').getAttribute('data-oa-canvas')
  expect(await Promise.all(events)).toEqual(['resource', 'content', 'tab', 'resource', 'tab']
    .map((entry, index) => ({ canvasId, componentId, entry, trigger: index === 2 ? 'auto' : 'user' })))
})

it('keeps focus and selection separate and closes just one page per key press', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'selection')
  const paragraph = page.locator('p').filter({ hasText: reply })
  await paragraph.waitFor()
  await addSecondCard(page)
  await paragraph.hover({ position: { x: 5, y: 10 } })
  const box = await paragraph.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { x, y, width, height } = range.getBoundingClientRect()
    return { x, y, width, height }
  })
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 })
  await page.mouse.up()
  expect(await page.evaluate(() => window.getSelection()?.toString())).toContain('anvas')
  expect(await page.locator(focus).count()).toBe(0)
  await page.keyboard.down('Meta')
  await page.keyboard.down('Alt')
  await page.keyboard.down('KeyW')
  await page.keyboard.down('KeyW')
  await page.keyboard.up('KeyW')
  await page.keyboard.up('Alt')
  await page.keyboard.up('Meta')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await page.mouse.click(10, 10)
  await page.keyboard.press('Meta+Alt+KeyA')
  await page.keyboard.press('Meta+Alt+KeyW')
  expect(await page.locator(cards).count()).toBe(1)
})

it('leaves the grid on cancellation and preserves populated source tabs', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(350, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  const chat = page.getByText('Chat', { exact: true })
  await chat.click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await chat.click()
  await page.locator(cards).getByRole('button', { name: 'New session' }).click()
  await say(page, 'already here')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await page.locator('[data-oa-card-head]').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await chat.click()
  await page.getByRole('button', { name: 'Recent sessions' }).click()
  await page.locator('[data-archived=false]').filter({ hasText: reply }).click()
  await page.locator(focus).waitFor()
  expect(await page.locator(cards).count()).toBe(1)
  expect(await page.getByRole('tab').count()).toBe(0)
})

it('keeps the original card and draft when selecting a workspace with a non-ASCII path', async () => {
  const { page, sandbox } = await openCanvas()
  const directory = join(sandbox.home, '中文 目录')
  mkdirSync(directory)
  await newChat(page)
  const original = await page.locator(cards).getAttribute('data-oa-card')
  await page.keyboard.insertText('工作区草稿')
  await dropNote(page, page.locator(cards))
  const attachment = page.getByText('中文 附件.txt', { exact: true })
  await attachment.waitFor()
  await page.getByText('Default workspace', { exact: true }).click()
  await page.getByText(/Open folder|Add workspace|Open workspace|Choose folder/i).first().click()
  await page.getByRole('button', { name: 'Edit path' }).click()
  await page.getByRole('textbox', { name: 'Edit path' }).fill(directory)
  await page.getByRole('textbox', { name: 'Edit path' }).press('Enter')
  await page.getByRole('button', { name: 'Open', exact: true }).click()
  await page.getByText('中文 目录', { exact: true }).first().waitFor()
  expect(await page.locator(cards).getAttribute('data-oa-card')).toBe(original)
  await attachment.waitFor()
  expect(await page.locator(editor).textContent()).toContain('工作区草稿')
})

it('answers the question on the requesting card', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-question')
  const prompt = page.locator('[data-question-key]')
  await prompt.getByRole('radio', { name: 'Blue', exact: true }).click()
  await prompt.getByRole('button', { name: 'Submit', exact: true }).click()
  await page.locator('[data-question-reply]').filter({ hasText: 'Blue' }).waitFor()
})

it('approves one workspace action on the card', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await page.locator('[aria-label^="Access mode"]').click()
  await page.getByRole('menuitem', { name: 'Read Only' }).click()
  await page.locator(editor).click()
  await say(page, 'scenario-approval')
  await page.getByRole('button', { name: 'Allow once' }).click()
  await page.locator('p').filter({ hasText: 'script completed' }).waitFor()
})

it('queues on a busy conversation', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-hold')
  await page.locator('p').filter({ hasText: 'waiting on the card' }).waitFor()
  await page.locator(editor).click()
  await say(page, 'follow up')
  await page.locator('[data-queue-dock] li:not([data-submission-echo])').filter({ hasText: 'follow up' }).waitFor()
})

it('interrupts only the focused run on double Escape', async () => {
  const { page, sandbox } = await openCanvas('script')
  const record = join(sandbox.home, 'stopped-runs')
  await newChat(page)
  await say(page, 'scenario-hold 0')
  const waiting = page.locator('p').filter({ hasText: 'waiting on the card' })
  await waiting.waitFor()
  const { first, second } = await addSecondCard(page)
  await say(page, 'scenario-hold 1')
  await second.locator(waiting).waitFor()
  await first.locator(editor).click()
  await first.locator(focus).waitFor()
  await first.and(page.locator('[data-focused]')).waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect.poll(() => existsSync(record) ? readFileSync(record, 'utf8') : '').toBe('0')
  await first.getByText('Stopped', { exact: true }).first().waitFor()
  await second.getByRole('button', { name: 'Stop generating', exact: true }).first().waitFor()
})

it('opens one header menu from ⋮ and a right click, below the header, with the conversation actions above closing', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await say(page, 'menu')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const card = page.locator(cards).first()
  const head = card.locator('[data-oa-card-head]')
  const header = await head.boundingBox()
  if (!header) throw new Error('No card header')
  const menu = page.getByRole('menu')
  const readMenu = async () => {
    await menu.waitFor()
    const box = await menu.boundingBox()
    const items = await menu.getByRole('menuitem').allInnerTexts()
    await page.keyboard.press('Escape')
    await menu.waitFor({ state: 'detached' })
    return { box, items: items.map(item => item.split('\n')[0]?.trim()) }
  }
  await page.mouse.click(header.x + 60, header.y + header.height / 2, { button: 'right' })
  const fromRightClick = await readMenu()
  await card.getByRole('button', { name: 'More' }).click()
  const fromMore = await readMenu()
  const headerBottom = header.y + header.height
  expect(fromRightClick.items).toEqual([
    'default-workspace · This computer', 'Maximize', 'Pin to screen', 'Add another tab',
    'Pin session', 'Rename', 'Mark as unread', 'Fork session', 'Copy Session ID', 'Open in', 'Archive session',
    'Close this card',
  ])
  expect(fromMore.items).toEqual(fromRightClick.items)
  expect(fromRightClick.box?.x).toBe(header.x + 60)
  expect(fromMore.box?.x).toBe(header.x + header.width)
  for (const { box } of [fromRightClick, fromMore]) expect(box?.y).toBeGreaterThanOrEqual(headerBottom)
  await card.getByRole('button', { name: 'More' }).click()
  await menu.getByRole('menuitem', { name: 'Rename' }).click()
  const name = page.getByRole('dialog').locator('input')
  await name.fill('菜单 改名')
  await name.press('Enter')
  await expect.poll(() => head.innerText()).toContain('菜单 改名')
})

/** The world's translation and scale, which a maximized card must leave alone. */
async function worldView(page: Page) {
  return page.locator('[data-oa-world]').evaluate((element: HTMLElement) => getComputedStyle(element).transform)
}

it('maximizes a chat card over the canvas and restores it, keeping its draft and its editor', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  await page.keyboard.insertText('half a thought')
  const card = page.locator(cards).first()
  await page.locator(focus).evaluate((element: HTMLElement) => { element.dataset.probe = 'same editor' })
  const placed = await card.boundingBox()
  const view = await worldView(page)
  const stage = await page.locator('[data-oa-canvas]').boundingBox()
  if (!placed || !stage) throw new Error('No card or canvas')
  const isMaximized = () => card.evaluate(element => element.hasAttribute('data-maximized'))
  const filled = { x: stage.x + 12, y: stage.y + 52, width: stage.width - 24, height: stage.height - 64 }
  const box = async () => {
    const current = await card.boundingBox()
    if (!current) throw new Error('No card box')
    return { x: Math.round(current.x), y: Math.round(current.y), width: Math.round(current.width), height: Math.round(current.height) }
  }
  await card.getByRole('button', { name: 'Maximize' }).click()
  await expect.poll(isMaximized).toBe(true)
  expect(await box()).toEqual(filled)
  expect(await page.locator('[data-oa-shade]').count()).toBe(1)
  // Neither pan nor zoom moves the canvas under a maximized card.
  await page.mouse.move(stage.x + stage.width / 2, stage.y + stage.height / 2)
  await page.keyboard.down('Meta')
  await page.mouse.down()
  await page.mouse.move(stage.x + stage.width / 2 + 120, stage.y + stage.height / 2 + 40, { steps: 8 })
  await page.mouse.up()
  await page.mouse.wheel(0, -200)
  await page.keyboard.up('Meta')
  expect(await worldView(page)).toBe(view)
  expect(await box()).toEqual(filled)
  // Only ⇧⌘↩ restores from the keyboard; Escape never does (owner 2026-12-16).
  await page.locator(editor).click()
  await page.keyboard.press('Escape')
  await page.waitForTimeout(150)
  expect(await isMaximized()).toBe(true)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(false)
  expect(await card.boundingBox()).toEqual(placed)
  await page.locator(editor).click()
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(true)
  await page.keyboard.press('Meta+Shift+Enter')
  await expect.poll(isMaximized).toBe(false)
  const head = await card.locator('[data-oa-card-head]').boundingBox()
  if (!head) throw new Error('No card header')
  await page.mouse.dblclick(head.x + 160, head.y + head.height / 2)
  await expect.poll(isMaximized).toBe(true)
  await card.getByRole('button', { name: 'Restore' }).click()
  await expect.poll(isMaximized).toBe(false)
  expect(await page.locator(editor).getAttribute('data-probe')).toBe('same editor')
  expect(await page.locator(editor).textContent()).toContain('half a thought')
})

it('restores a maximized card before a new card opens', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const first = page.locator(cards).first()
  const maximized = page.locator('[data-maximized]')
  await page.keyboard.press('Meta+Shift+Enter')
  await maximized.waitFor()
  await page.keyboard.press('Meta+Alt+KeyN')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  expect(await maximized.count()).toBe(0)
  expect(await first.isVisible()).toBe(true)
})

it('keeps a card pinned to the screen through a restart, and closes it while pinned', async () => {
  const { page, restart } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  await card.getByRole('button', { name: 'Pin to screen' }).click()
  await card.and(page.locator('[data-pinned]')).waitFor()
  const pinned = await card.boundingBox()
  await restart()
  await page.locator('[data-pinned]').waitFor()
  expect(await page.locator('[data-pinned]').boundingBox()).toEqual(pinned)
  expect(await page.locator('[data-pinned]').getByRole('button', { name: 'Unpin' }).getAttribute('aria-pressed')).toBe('true')
  await page.locator('[data-pinned]').getByRole('button', { name: 'Close this card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(0)
})

/** A point on a card's header left of its buttons: on its title, or on its tabs when it has several. */
async function headerPoint(card: Locator) {
  const box = await card.locator('[data-oa-card-head]').boundingBox()
  if (!box) throw new Error('No card header')
  return { x: box.x + box.width * 0.4, y: box.y + box.height / 2 }
}

/** Press one card's header, rest the pointer at a point until the merge chip shows, and release. */
async function mergeAt(page: Page, card: Locator, onto: { x: number; y: number }) {
  const from = await headerPoint(card)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  await page.mouse.move(onto.x, onto.y, { steps: 12 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
}

it('merges a chat card into another by its header on the real Host, and keeps both tabs after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  const sessions = () => page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = await second.getAttribute('data-oa-card')
  const opened = (await sessions()).map(([componentId]) => componentId).toSorted()
  await mergeAt(page, first, await headerPoint(second))
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const strip = () => page.locator('[data-oa-card="' + String(secondId) + '"] [role="tab"]')
  const tabIds = () => strip().evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(() => strip().count()).toBe(2)
  expect((await tabIds()).toSorted()).toEqual(opened)
  expect(await strip().nth(1).getAttribute('aria-selected')).toBe('true')
  const moved = await strip().nth(1).getAttribute('data-tab')
  // Restart only once the Host stored the merge: the browser shows it before the write lands.
  await expect.poll(() => storedRecord(sandbox.home, String(secondId))?.selected).toBe(moved)
  await restart()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await expect.poll(() => strip().count()).toBe(2)
  expect(await strip().nth(1).getAttribute('data-tab')).toBe(moved)
  expect(await strip().nth(1).getAttribute('aria-selected')).toBe('true')
})

it('merges three chat cards into one card one after another, dropped on a tab, on the strip and on the new-tab button (owner 2026-12-16)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const target = page.locator(cards).first()
  const targetId = await target.getAttribute('data-oa-card')
  const into = page.locator('[data-oa-card="' + String(targetId) + '"]')
  const tabs = into.locator('[role="tab"]')
  const others = page.locator('[data-oa-card]:not([data-oa-card="' + String(targetId) + '"])')
  const center = async (element: Locator) => {
    const box = await element.boundingBox()
    if (!box) throw new Error('Nothing to drop on')
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  }
  const spots = [
    () => headerPoint(into),
    () => center(tabs.first()),
    () => center(into.getByRole('button', { name: 'Add another tab', exact: true })),
  ]
  for (const [index, spot] of spots.entries()) {
    await page.keyboard.press('Meta+Alt+KeyN')
    await expect.poll(() => others.count()).toBe(1)
    await mergeAt(page, others.first(), await spot())
    await expect.poll(() => page.locator(cards).count()).toBe(1)
    await expect.poll(() => tabs.count()).toBe(index + 2)
  }
})

it('takes a chat tab out of its card into a new card on the real Host, and keeps both cards after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const strip = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  const leaving = String(await strip.nth(0).getAttribute('data-tab'))
  const box = await strip.nth(0).boundingBox()
  if (!box) throw new Error('No tab to take out')
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4 - 300, box.y + 420, { steps: 12 })
  await page.locator('[data-oa-detached-tab]').waitFor()
  await page.mouse.up()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  const outside = page.locator('[data-oa-card]:not([data-oa-card="' + secondId + '"])')
  await expect.poll(() => outside.locator('[data-oa-card-head]').textContent()).toBeTruthy()
  const newId = String(await outside.getAttribute('data-oa-card'))
  // The card the tab left is back to one tab, drawn as a title line.
  await expect.poll(() => strip.count()).toBe(0)
  // The new card is as large as the card the tab came from (owner 2026-12-16).
  const stored = () => ({ from: storedRecord(sandbox.home, secondId), to: storedRecord(sandbox.home, newId) })
  await expect.poll(() => stored().to?.w).toBe(stored().from?.w)
  expect(stored().to?.h).toBe(stored().from?.h)
  await restart()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  expect(await page.locator('[data-oa-card="' + newId + '"]').count()).toBe(1)
  expect(leaving).not.toBe('')
})

/**
 * Two chat tabs in one card, the user typing in the second; that tab is dragged off by (40, 90), over the card it
 * leaves, and held there: the caller releases it and does what the user does right after.
 */
async function holdTabOverItsCard(page: Page) {
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const sourceId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const source = page.locator('[data-oa-card="' + sourceId + '"]')
  const strip = source.locator('[role="tab"]')
  await expect.poll(() => strip.count()).toBe(2)
  await source.locator(editor).first().click()
  await source.locator(editor + ':focus').waitFor()
  const before = await source.boundingBox()
  const tab = await strip.nth(1).boundingBox()
  if (!before || !tab) throw new Error('No tab to take out')
  const grab = { x: tab.x + tab.width / 2, y: tab.y + tab.height / 2 }
  const moved = { x: 40, y: 90 }
  await page.mouse.move(grab.x, grab.y)
  await page.mouse.down()
  await page.mouse.move(grab.x + moved.x, grab.y + moved.y, { steps: 10 })
  const ghost = page.locator('[data-oa-detached-tab]')
  await ghost.waitFor()
  const created = page.locator('[data-oa-card]:not([data-oa-card="' + sourceId + '"])')
  return { source, ghost, created, before, moved }
}

function zIndexOf(element: Locator) {
  return element.evaluate((node: HTMLElement) => Number(getComputedStyle(node).zIndex))
}

it('draws a tab taken out over its own card on top, where the pointer left it, with the keyboard (owner 2026-12-16)', async () => {
  const { page } = await openCanvas()
  const { source, ghost, created, before, moved } = await holdTabOverItsCard(page)
  // While dragged over the card it leaves, the card it becomes is drawn in front of it, as it will land.
  expect(await zIndexOf(ghost)).toBeGreaterThan(await zIndexOf(source))
  await page.mouse.up()
  // A key typed right after the release goes with the tab or is dropped, never into the card left (lead 2026-12-17,
  // T-O8).
  await page.keyboard.type('z')
  await expect.poll(() => created.count()).toBe(1)
  const newId = String(await created.getAttribute('data-oa-card'))
  // Where the pointer let go: the new card keeps the offset the tab was grabbed at, so it sits off the source by the move.
  const landed = await created.boundingBox()
  expect(Math.abs((landed?.x ?? 0) - (before.x + moved.x))).toBeLessThanOrEqual(1)
  expect(Math.abs((landed?.y ?? 0) - (before.y + moved.y))).toBeLessThanOrEqual(1)
  // In front of the card it left: what is under its middle and under the part both cards cover is the new card, and the
  // keyboard is in it, also once every body has mounted.
  const topCardAt = (x: number, y: number) => page.evaluate(([px, py]) =>
    document.elementFromPoint(px ?? 0, py ?? 0)?.closest('[data-oa-card]')?.getAttribute('data-oa-card') ?? null, [x, y])
  const overlap = { x: before.x + moved.x + 20, y: before.y + moved.y + 60 }
  for (let check = 0; check < 3; check += 1) {
    const middle = { x: (landed?.x ?? 0) + (landed?.width ?? 0) / 2, y: (landed?.y ?? 0) + (landed?.height ?? 0) / 2 }
    await expect.poll(() => topCardAt(middle.x, middle.y)).toBe(newId)
    expect(await topCardAt(overlap.x, overlap.y)).toBe(newId)
    await created.locator(editor + ':focus').waitFor()
    await page.waitForTimeout(300)
  }
  expect(await zIndexOf(created)).toBeGreaterThan(await zIndexOf(source))
  // Once the new card's input is up, typing goes there and only there.
  await page.keyboard.type('j')
  await expect.poll(() => created.locator(editor).textContent()).toContain('j')
  const leftDraft = await source.locator(editor).textContent()
  expect(leftDraft).not.toContain('z')
  expect(leftDraft).not.toContain('j')
})

it('puts a key typed right after a card is merged by its header into the merged card, as later keys (owner 2026-12-17)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const mergedId = String(await second.getAttribute('data-oa-card'))
  // The user types the moment the pointer is up, before the moved tab's body is drawn in its new card.
  await mergeAt(page, first, await headerPoint(second))
  await page.keyboard.type('v')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  const merged = page.locator('[data-oa-card="' + mergedId + '"]')
  const shownInput = merged.locator(editor)
  await expect.poll(() => shownInput.textContent()).toContain('v')
  await merged.locator(editor + ':focus').waitFor()
  await page.keyboard.type('w')
  await expect.poll(() => shownInput.textContent()).toContain('vw')
})

it('leaves no card focused and the keyboard in no card after a click on the empty canvas right after a tab is taken out', async () => {
  const { page } = await openCanvas()
  const { created } = await holdTabOverItsCard(page)
  await page.mouse.up()
  const viewport = page.viewportSize()
  if (!viewport) throw new Error('No viewport')
  await page.mouse.click(viewport.width - 40, viewport.height / 2)
  await expect.poll(() => created.count()).toBe(1)
  // Spec 12: the empty canvas holds no focus, also once the new card's body has mounted (it used to take the keyboard
  // it was asked for before the click, 1.2 s later).
  await page.waitForTimeout(1200)
  expect(await page.locator('[data-oa-card][data-focused]').count()).toBe(0)
  const keyboardCard = await page.evaluate(() => document.activeElement?.closest('[data-oa-card]')?.getAttribute('data-oa-card') ?? null)
  expect(keyboardCard).toBeNull()
})

it('moves a chat tab along its strip on the real Host and keeps the order after restart', async () => {
  const { page, restart, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  const strip = () => page.locator('[data-oa-card="' + secondId + '"] [role="tab"]')
  const tabIds = () => strip().evaluateAll(tabs => tabs.map(tab => tab.getAttribute('data-tab')))
  await expect.poll(() => strip().count()).toBe(2)
  const [leading, trailing] = await tabIds()
  const from = await strip().nth(0).boundingBox()
  const list = await page.locator('[data-oa-card="' + secondId + '"] [role="tablist"]').boundingBox()
  if (!from || !list) throw new Error('No strip')
  // Press the visible start of the first tab (the strip shows the selected second one) and take it past the second.
  const pressX = Math.max(from.x, list.x) + 6
  await page.mouse.move(pressX, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(list.x + list.width - 4, from.y + from.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect.poll(tabIds).toEqual([trailing, leading])
  // Restart only once the Host stored the new order.
  const storedOrder = (id: string | null | undefined) => storedRecord(sandbox.home, String(id))?.order ?? Number.NaN
  await expect.poll(() => storedOrder(leading) > storedOrder(trailing)).toBe(true)
  await restart()
  await expect.poll(tabIds).toEqual([trailing, leading])
})

it('puts a chat tab dropped on another card\'s header into that card on the real Host', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  const firstId = String(await first.getAttribute('data-oa-card'))
  await mergeAt(page, first, await headerPoint(second))
  await page.keyboard.press('Meta+Alt+KeyN')
  const third = page.locator('[data-oa-card]:not([data-oa-card="' + secondId + '"])')
  await expect.poll(() => third.count()).toBe(1)
  const thirdId = String(await third.getAttribute('data-oa-card'))
  const tab = page.locator('[data-oa-card="' + secondId + '"] [role="tab"]').nth(1)
  const moving = String(await tab.getAttribute('data-tab'))
  const box = await tab.boundingBox()
  if (!box) throw new Error('No tab')
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.4, box.y + 200, { steps: 6 })
  const onto = await headerPoint(third)
  await page.mouse.move(onto.x, onto.y, { steps: 10 })
  await page.locator('[data-oa-merge-chip]').waitFor()
  await page.mouse.up()
  const thirdTabs = page.locator('[data-oa-card="' + thirdId + '"] [role="tab"]')
  await expect.poll(() => thirdTabs.count()).toBe(2)
  expect(await thirdTabs.nth(1).getAttribute('data-tab')).toBe(moving)
  expect(await thirdTabs.nth(1).getAttribute('aria-selected')).toBe('true')
  // The card it left is back to one tab, drawn as a title line.
  await expect.poll(() => page.locator('[data-oa-card="' + secondId + '"] [role="tab"]').count()).toBe(0)
  expect(firstId).not.toBe(thirdId)
})

it('snaps a chat card\'s dragged top edge level with the next card\'s top on the real Host (spec 4-07, owner 2026-12-16)', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const secondId = String(await second.getAttribute('data-oa-card'))
  const top = (card: Locator) => card.evaluate((element: HTMLElement) => element.offsetTop)
  const firstTop = await top(first)
  // Move the second card 40 pixels down with ⌘ held once it moves, so it does not snap back level; ⌘ at the press would pan.
  const head = await headerPoint(second)
  await page.mouse.move(head.x, head.y)
  await page.mouse.down()
  await page.mouse.move(head.x, head.y + 10, { steps: 2 })
  await page.keyboard.down('Meta')
  await page.mouse.move(head.x, head.y + 40, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Meta')
  await expect.poll(() => top(second)).toBe(firstTop + 40)
  // Drag its top edge up to 3 pixels below the first card's top.
  const edge = await second.locator('[data-edge="n"]').boundingBox()
  if (!edge) throw new Error('No top edge')
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2)
  await page.mouse.down()
  await page.mouse.move(edge.x + edge.width / 2, edge.y + edge.height / 2 - 37, { steps: 8 })
  await expect.poll(() => page.locator('[data-oa-guides] [data-guide="horizontal"]').count()).toBeGreaterThan(0)
  expect(await second.locator('[data-oa-size-badge]').count()).toBe(1)
  await page.mouse.up()
  await expect.poll(() => top(second)).toBe(firstTop)
  await expect.poll(() => storedRecord(sandbox.home, secondId)?.y).toBe(firstTop)
})

/** The fields of a stored card or component these tests read. */
interface StoredRecord {
  readonly id?: string
  readonly view?: { readonly camera: unknown; readonly focusCardId?: string }
  readonly selected?: string
  readonly y?: number
  readonly w?: number
  readonly h?: number
  readonly order?: number
}

/** A card or component record as the Host stored it under a sandbox home, read straight from its document. */
function storedRecord(home: string, id: string): StoredRecord | undefined {
  const documents = readdirSync(home, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith('.json') && entry.parentPath.includes('openatelier_canvas'))
    .map(entry => JSON.parse(readFileSync(join(entry.parentPath, entry.name), 'utf8')) as { record?: StoredRecord })
  return documents.find(document => document.record?.id === id)?.record
}

it('keeps the focused card through a ⌘ pan from anywhere: header, tab, its ×, buttons, body, edge, empty canvas (owner 2026-12-17)', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  await second.locator('[data-oa-card-head]').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Add another tab' }).click()
  await page.getByText('Chat', { exact: true }).click()
  await second.getByRole('button', { name: 'New session' }).click()
  await second.locator(focus).waitFor()
  await expect.poll(() => second.getByRole('tab').count()).toBe(2)
  const focusedCards = () => page.locator('[data-oa-card][data-focused]').evaluateAll(elements =>
    elements.map(element => element.getAttribute('data-oa-card')))
  const metaDragFrom = async (start: Locator) => {
    const box = await start.boundingBox()
    if (!box) throw new Error('No place to start the pan')
    const from = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(from.x + 90, from.y + 40, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
    // Back again from the empty canvas below the cards, so the next start is where it was.
    await page.mouse.move(800, 900)
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(710, 860, { steps: 10 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
  }
  const starts: [string, Locator][] = [
    ['header blank', second.locator('[data-oa-card-head] > [class*="grow"]')],
    ['tab', second.getByRole('tab').first()],
    ['tab ×', second.getByRole('button', { name: 'Close tab' }).first()],
    ['pin', second.getByRole('button', { name: 'Pin to screen' })],
    ['close', second.getByRole('button', { name: 'Close this card' })],
    ['body', second.locator('[data-composer-input]')],
    ['edge', second.locator('[data-edge="e"]')],
    ['empty canvas', page.locator('[data-oa-canvas]')],
  ]
  await first.locator(editor).click()
  const focusedId = await first.getAttribute('data-oa-card')
  await expect.poll(focusedCards).toEqual([focusedId])
  for (const [name, start] of starts.filter(([name]) => name !== 'empty canvas')) {
    await metaDragFrom(start)
    expect(await focusedCards(), name).toEqual([focusedId])
    expect(await page.locator(cards).count(), name).toBe(2)
    expect(await second.getByRole('tab').count(), name).toBe(2)
    expect(await second.getAttribute('data-pinned'), name).toBeNull()
  }
  // With no card focused, a ⌘ pan from a card brings no focus with it.
  await page.mouse.click(800, 900)
  expect(await focusedCards()).toEqual([])
  for (const [name, start] of starts) {
    await metaDragFrom(start)
    expect(await focusedCards(), name).toEqual([])
  }
})

it('pans with ⌘ + left drag across a real chat card and from inside it', async () => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards).first()
  const world = page.locator('[data-oa-world]')
  const offset = () => world.evaluate((element: HTMLElement) => {
    const transform = new DOMMatrix(getComputedStyle(element).transform)
    return { x: Math.round(transform.e), y: Math.round(transform.f) }
  })
  const box = await card.boundingBox()
  if (!box) throw new Error('No chat card')
  const metaDrag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y)
    await page.keyboard.down('Meta')
    await page.mouse.down()
    await page.mouse.move(to.x, to.y, { steps: 16 })
    await page.mouse.up()
    await page.keyboard.up('Meta')
  }
  const start = await offset()
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  await metaDrag(center, { x: center.x + 150, y: center.y - 60 })
  const fromInside = await offset()
  expect({ dx: fromInside.x - start.x, dy: fromInside.y - start.y }).toEqual({ dx: 150, dy: -60 })
  const moved = await card.boundingBox()
  if (!moved) throw new Error('No panned card')
  const middle = moved.y + moved.height / 2
  await metaDrag({ x: moved.x + moved.width + 120, y: middle }, { x: moved.x + 40, y: middle + 20 })
  const crossed = await offset()
  expect({ dx: crossed.x - fromInside.x, dy: crossed.y - fromInside.y }).toEqual({ dx: -Math.round(moved.width + 80), dy: 20 })
  expect(await page.evaluate(() => document.getSelection()?.toString() ?? '')).toBe('')
})

it('restores moved and resized cards and the pointer-anchored camera after restart', async () => {
  const { page, sandbox, restart } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const world = page.locator('[data-oa-world]')
  const rect = () => card.evaluate((element: HTMLElement) => [
    element.offsetLeft, element.offsetTop, element.offsetWidth, element.offsetHeight,
  ])
  const anchor = () => world.evaluate((element: HTMLElement) => {
    const transform = new DOMMatrix(getComputedStyle(element).transform)
    const point = transform.inverse().transformPoint(new DOMPoint(1300, 300))
    return { x: point.x, y: point.y, zoom: transform.a }
  })
  const drag = async (x: number, y: number, dx: number, dy: number) => {
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 8 })
    await page.mouse.up()
  }
  const head = await card.locator('[data-oa-card-head]').boundingBox()
  if (!head) throw new Error('No card head')
  const before = await rect()
  // The middle of the header is clear of the title and of the buttons on the right (the pin sits at width - 120).
  await drag(head.x + head.width / 2, head.y + 18, 60, 25)
  await expect.poll(rect).not.toEqual(before)
  const moved = await card.boundingBox()
  if (!moved) throw new Error('No moved card')
  await drag(moved.x + moved.width - 4, moved.y + moved.height - 4, -400, -600)
  await expect.poll(async () => (await rect()).slice(2)).toEqual([260, 180])
  const saved = await rect()
  await page.keyboard.down('Meta')
  const start = await anchor()
  await drag(1300, 300, 50, 20)
  await expect.poll(anchor).not.toEqual(start)
  const pivot = await anchor()
  await page.mouse.move(1300, 300)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await anchor()).zoom).toBeGreaterThan(pivot.zoom)
  await page.keyboard.up('Meta')
  const zoomed = await anchor()
  // Where the canvas was left is written to its record on the Host once the camera rests (S13 §11).
  const canvasId = String(await page.locator('[data-oa-canvas]').getAttribute('data-oa-canvas'))
  const savedZoom = () => (storedRecord(sandbox.home, canvasId)?.view?.camera as { zoom?: number } | undefined)?.zoom
  await expect.poll(savedZoom, { timeout: VIEW_SAVED_TIMEOUT_MS }).toBe(zoomed.zoom)
  expect(Math.hypot(zoomed.x - pivot.x, zoomed.y - pivot.y) * zoomed.zoom).toBeLessThanOrEqual(1)
  await restart()
  await expect.poll(rect).toEqual(saved)
  await expect.poll(anchor).toEqual(zoomed)
})

it('opens two blank sessions in succession and does not reuse a closed blank', async () => {
  const { page } = await openCanvas()
  const sessions = () => page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()')
  await page.keyboard.press('Meta+Alt+KeyN')
  await page.keyboard.press('Meta+Alt+KeyN')
  await expect.poll(async () => (await sessions()).length).toBe(2)
  await page.locator(cards).first().getByRole('button', { name: 'Close this card' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await page.keyboard.press('Meta+Alt+KeyN')
  await expect.poll(async () => new Set((await sessions()).map(([, id]) => id)).size).toBe(3)
  expect(await page.locator(cards).count()).toBe(2)
})

it('opens a file link from the actual assistant message without a sidebar, through the canvas and its links', async () => {
  const { page } = await openCanvas('script')
  await newChat(page)
  await say(page, 'scenario-link')
  await page.getByRole('button', { name: 'Read the note' }).click()
  // The address goes to the canvas as an open from this chat; no component shows files yet, so the canvas says so,
  // once, and opens no card (the bridge's own notice is for content and tab requests only).
  await page.getByText('This kind of content cannot be shown on the canvas yet').waitFor()
  expect(await page.getByText('This version cannot display this content on the canvas yet.').count()).toBe(0)
  expect(await page.getByText('This kind of content cannot be shown on the canvas yet').count()).toBe(1)
  expect(await page.locator(cards).count()).toBe(1)
})

it('forks the focused conversation from the web shortcut while another picker waits', async () => {
  const { page } = await openCanvas()
  await page.mouse.click(1400, 200, { button: 'right' })
  await page.getByText('New card', { exact: true }).click()
  await page.getByText('Chat', { exact: true }).click()
  await page.getByRole('button', { name: 'Recent sessions' }).waitFor()
  await page.keyboard.press('Meta+Alt+KeyN')
  await say(page, 'fork me')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  await page.locator(editor).click()
  await page.keyboard.press('Meta+Shift+KeyF')
  await expect.poll(() => page.locator(editor).count()).toBe(2)
  await page.getByRole('button', { name: 'Recent sessions' }).waitFor()
})
