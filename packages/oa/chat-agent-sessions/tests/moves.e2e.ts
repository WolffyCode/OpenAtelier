/**
 * Conversations that go on with another CLI or connection, in the whole window and behind the released daemon. The commands
 * are stand-ins: no agent, account or network is used.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, focus, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const standIn = join(import.meta.dirname, '../../agent-directory-paseo/tests/support/stand-in-cli.mjs')
/** The daemon starts, or starts a command. */
const DAEMON_MS = 60_000
const TEST_MS = 5 * DAEMON_MS
/** Where pictures of what the drafts show go, in the drafts' sizes. */
const shots = process.env.OA_MOVE_SHOTS
const sizes = [{ width: 640, height: 540 }, { width: 440, height: 360 }, { width: 260, height: 420 }] as const
const look = { viewport: { width: 1680, height: 1000 }, own: { locale: 'zh-CN', deviceScaleFactor: 2 } }
const first = '登录 30 秒就断，帮我看看'
const next = '顺便把退出登录也改了'

type Page = Awaited<ReturnType<typeof openCanvas>>['page']
type Locator = ReturnType<Page['locator']>
/** What a stand-in was given. */
interface Note {
  readonly fast?: boolean
  readonly mode?: string
  readonly kind: string
  readonly name: string
  readonly session: string
  readonly model?: string
  readonly text: string
  readonly args?: readonly string[]
  readonly images: number
}

const models = [{ id: 'opus', label: 'Opus 5.6' }, { id: 'sonnet', label: 'Sonnet 5.6' }]

/** What can be done with one card. */
function cardOf(page: Page, card: Locator) {
  const input = card.locator(editor)
  const strip = card.locator('[data-oa-handover]')
  const images = card.getByRole('button', { name: /shot\.png/u }).first()
  const type = async (text: string) => {
    await input.click()
    await page.keyboard.insertText(text)
  }
  const pick = async (...names: readonly string[]) => {
    await card.locator('[data-model-picker]').click()
    for (const name of names) await card.getByRole('menuitemradio', { name }).first().click()
  }
  const openPicker = () => card.locator('[data-model-picker]').click()
  const say = async (text: string) => {
    await type(text)
    await page.keyboard.press('Enter')
  }
  const pasteImage = async () => {
    const data = (await page.screenshot({ clip: { x: 0, y: 0, width: 80, height: 60 } })).toString('base64')
    await input.click()
    await input.evaluate((element, bytes) => {
      const transfer = new DataTransfer()
      transfer.items.add(new File([Uint8Array.from(atob(bytes), character => character.charCodeAt(0))], 'shot.png', { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    }, data)
    await images.waitFor()
  }
  const settled = () => card.locator('[data-phase=idle]').waitFor({ timeout: DAEMON_MS })
  const press = (name: string) => card.getByRole('button', { name, exact: true }).click()
  /** Nothing the strip or the picker says is cut off or lies over another part of it. */
  const checkFit = async (what: string) => {
    const bad = await card.evaluate((root) => {
      const said = ['[data-oa-handover] b', '[data-oa-handover] p span', '[data-oa-handover] button', '[role=menu] footer', '[role=menu] footer *']
      const bounds = root.getBoundingClientRect()
      const parts = [...root.querySelectorAll<HTMLElement>(said.join())].filter(part => part.children.length === 0)
        .map(part => ({
          text: part.textContent, box: part.getBoundingClientRect(),
          isCut: part.scrollWidth > part.clientWidth + 1 && part.clientWidth > 0,
        }))
      const cut = parts.filter(({ box, isCut }) => isCut || box.right > bounds.right || box.left < bounds.left)
      const over = parts.filter(part => parts.some(({ box }) => box !== part.box && part.box.left < box.right - 1
        && box.left < part.box.right - 1 && part.box.top < box.bottom - 1 && box.top < part.box.bottom - 1))
      return [...cut, ...over].map(({ text }) => text)
    })
    expect(bad, what).toEqual([])
  }
  /** @param reopen - brings back what a change of the size closes. */
  const shoot = async (scene: string, reopen?: () => Promise<void>) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    for (const size of sizes) {
      // With nothing to close it would stop the turn.
      if (await card.locator('[role=menu]').count() > 0) await page.keyboard.press('Escape')
      await resizeCard(page, card, size)
      await reopen?.()
      await page.waitForTimeout(350)
      await checkFit(`${scene} ${String(size.width)}`)
      await card.screenshot({ path: join(shots, `${scene}-${String(size.width)}.png`) })
    }
    await resizeCard(page, card, sizes[0])
    await reopen?.()
  }
  return { card, input, strip, images, pasteImage, openPicker, type, pick, say, settled, press, shoot, checkFit }
}

/** A window in the language of the drafts, with a new conversation. */
async function openWindow(windowRows?: number) {
  const plugins: { id: string; config: object }[] = []
  if (windowRows !== undefined) plugins.push({ id: 'oa-agent-directory-paseo', config: { windowRows } })
  let log = ''
  const window = await openCanvas('own', 'dark', plugins, ({ home, env }) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    log = join(home, 'stand-in-log')
    writeFileSync(log, '')
    for (const name of ['claude', 'codex', 'reclaude']) {
      const path = join(bin, name)
      writeFileSync(path, `#!/bin/sh\nSTAND_IN_LOG='${log}' exec '${process.execPath}' '${standIn}' ${name} "$@"\n`)
      chmodSync(path, 0o755)
    }
    env.PATH = [bin, env.PATH].join(delimiter)
    // A launcher that goes by the organization it is named: each is a provider of Claude, in a folder of its own.
    const organization = (code: string, label: string) => {
      const configDirectory = join(home, '.rec', 'claude', 'accounts', `org-${code}`, 'config')
      mkdirSync(configDirectory, { recursive: true })
      return { id: `team-${code}`, label, launch: { command: join(bin, 'reclaude'), arguments: ['--org', code, 'cli'], configDirectory }, models }
    }
    const relay = { id: 'glm', label: 'GLM', baseUrl: 'http://127.0.0.1:9', models: [{ id: 'glm-5.4', label: 'GLM 5.4' }] }
    plugins.push(
      { id: 'oa-agent-claude', config: { suppliers: [relay, organization('kun', 'kun'), organization('rent', '租用')], official: { enabled: true } } },
    )
    return []
  })
  const { home } = window.sandbox
  const notes = () => readFileSync(log, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line) as Note)
  const messages = () => notes().filter(({ kind }) => kind === 'message')
  const received = () => notes().map(({ name, kind, model, args }) => ({
    name, kind, model, args: args?.flatMap((arg, i) => {
      if (!/^--(?:model|permission-mode|resume)(?:=|$)/u.test(arg)) return []
      return arg.includes('=') ? [arg] : [arg, args[i + 1]]
    }),
  }))
  /** What was asked of the commands that nobody but the user asks: to sign in, or who is signed in. */
  const strays = () => readFileSync(log, 'utf8').split('\n').filter(line => line.includes('"kind":"stray"'))
  /** Who was given a message whose newest line it is, in order. */
  const takersOf = (text: string) => messages().filter(note => note.text.trimEnd().endsWith(text)).map(({ name }) => name)
  /** Has a command be so from now on, or not any more. */
  const set = (folder: '.claude' | '.codex', state: 'signed-out' | 'broken' | 'slow', isSo: boolean) => {
    mkdirSync(join(home, folder), { recursive: true })
    const file = join(home, folder, state)
    if (isSo) writeFileSync(file, '')
    else if (existsSync(file)) rmSync(file)
  }
  const open = async () => {
    const page = await openAnotherWindow(window.page, look.viewport, look.own)
    onTestFinished(async ({ task }) => {
      if (shots !== undefined && task.result?.state === 'fail') await page.screenshot({ path: join(shots, `failed-${task.name.slice(0, 16)}-${String(Date.now())}.png`) })
    })
    return page
  }
  const start = async (cli = 'Claude') => {
    const page = await open()
    await newChat(page)
    const id = await page.locator(cards).filter({ has: page.locator(focus) }).getAttribute('data-oa-card') ?? ''
    const it = cardOf(page, page.locator(`[data-oa-card="${id}"]`))
    await it.card.locator('[data-model-picker]').click()
    const row = it.card.getByRole('menuitemradio', { name: cli, exact: true })
    await expect.poll(() => row.isEnabled(), { timeout: DAEMON_MS }).toBe(true)
    await row.click()
    if (cli === 'Claude') await it.card.getByRole('menuitemradio', { name: '官方' }).click()
    await it.card.locator('[data-column=model] [role=menuitemradio]').first().click()
    await page.keyboard.press('Escape')
    await resizeCard(page, it.card, sizes[0])
    return { ...it, page, id }
  }
  return { ...window, open, start, takersOf, messages, received, set, strays }
}

it('shows both times for ten short first turns, and the duration of a turn stopped during a question', { timeout: TEST_MS }, async () => {
  const { start } = await openWindow()
  for (let index = 0; index < 10; index++) {
    const { page, card, say } = await start()
    await say('SAY 先热个身')
    await card.getByText('先热个身', { exact: true }).waitFor({ timeout: DAEMON_MS })
    await card.locator('[data-turn-process]').filter({ hasText: /已完成，用时 \d+秒/u }).waitFor()
    await card.locator('[data-turn-tail] [data-clock=end]').filter({ hasText: /\d{2}:\d{2}/u }).waitFor()
    if (index === 0) {
      await say('ASK')
      await card.getByText('Pick a color', { exact: true }).first().waitFor()
      await page.waitForTimeout(2200)
      await page.keyboard.press('Escape')
      await card.getByText(/你停下了，用时 [2-9]\d*秒/u).waitFor()
    }
    await page.close()
  }
})

it('ticks in each consecutive turn and in the first turn after switching agents', { timeout: TEST_MS }, async () => {
  const { start } = await openWindow()
  const { card, page, say, settled, pick } = await start()
  const clock = card.locator('[data-chat-running]')
  const seconds = async () => Number(/用时 (\d+)秒/u.exec(await clock.innerText())?.[1])
  for (const round of [1, 2, 3, 4]) {
    if (round === 4) {
      await pick('Codex')
      await page.keyboard.press('Escape')
    }
    await say(`第${String(round)}轮\nCOUNT 55`)
    if (round === 4) await card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
    await clock.waitFor({ timeout: DAEMON_MS })
    await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(0)
    const firstTick = await seconds()
    await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(firstTick)
    await clock.waitFor({ state: 'detached', timeout: DAEMON_MS })
    await settled()
  }
})

it('goes on with another CLI with the next message, and back, telling who answered what, also after a restart', { timeout: TEST_MS }, async () => {
  const { start, open, takersOf, messages, restart, set } = await openWindow()
  const { page, id, card, input, strip, say, type, pick, settled, press, shoot, openPicker } = await start()
  await say(first)
  await settled()
  await card.getByText('ok', { exact: true }).waitFor()
  await settled()
  await shoot('sw')
  expect(await card.locator('[data-oa-author]').count()).toBe(0)
  await pick('Codex')
  await card.getByText('发下一条时换成 Codex，只带最近的对话，图片和思考不带').waitFor()
  // Said in one place at a time.
  expect(await strip.count()).toBe(0)
  await shoot('swpick', openPicker)
  await page.keyboard.press('Escape')
  // Changed their mind: nothing happens.
  await press('不换了')
  await strip.waitFor({ state: 'detached' })
  await pick('Codex')
  await page.keyboard.press('Escape')
  await type(next)
  expect(await strip.innerText()).toContain('下一条起由 Codex 接手')
  await shoot('swset')
  // Another window on the same conversation knows nothing of it.
  const elsewhere = await open()
  const other = cardOf(elsewhere, elsewhere.locator(`[data-oa-card="${id}"]`))
  await other.card.locator('[data-phase=idle]').waitFor()
  expect(await other.strip.count()).toBe(0)
  await other.say('说一句别的')
  await expect.poll(() => takersOf('说一句别的')).toEqual(['claude'])
  await expect.poll(() => card.getByText('ok', { exact: true }).count()).toBe(2)
  await settled()
  set('.codex', 'slow', true)
  await input.click()
  await page.keyboard.press('Enter')
  await card.getByText('正在交给 Codex…').waitFor()
  // It is in the conversation already, and out of the composer.
  await expect.poll(() => card.locator('[data-draft-away]').count()).toBe(1)
  await shoot('swgoing')
  await card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  set('.codex', 'slow', false)
  await settled()
  expect(await card.getByText('正在交给 Codex…').count()).toBe(0)
  expect(takersOf(next)).toEqual(['codex'])
  // What was said before went along as text.
  expect(messages().at(-1)?.text).toContain(first)
  await shoot('swdone')
  await press('Codex 从这里接手')
  await card.getByText('图片、思考、工具的完整输出').waitFor()
  await shoot('swopen')
  await pick('Claude')
  await page.keyboard.press('Escape')
  await say('再补几条测试')
  await card.getByText('Claude 从这里接手').waitFor({ timeout: DAEMON_MS })
  await settled()
  await expect.poll(() => card.locator('[data-oa-author]').evaluateAll(lines => lines.map(line => line.getAttribute('data-oa-author'))))
    .toEqual(['claude-code', 'claude-code', 'codex', 'claude-code'])
  await shoot('swup')
  await elsewhere.goto('about:blank')
  await page.goto('about:blank')
  await restart()
  const again = await open()
  const back = cardOf(again, again.locator(`[data-oa-card="${id}"]`))
  await back.card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  await expect.poll(() => back.card.locator('[data-oa-author]').count()).toBe(4)
  await back.say('重启以后')
  await expect.poll(() => takersOf('重启以后'), { timeout: DAEMON_MS }).toEqual(['claude'])
  await back.settled()
  await back.pick('Codex')
  await again.keyboard.press('Escape')
  await back.say('再换一次')
  await expect.poll(() => takersOf('再换一次'), { timeout: DAEMON_MS }).toEqual(['codex'])
  await back.settled()
})

it('waits for the turn that runs, and gives the message to the other CLI once', { timeout: TEST_MS }, async () => {
  const { start, takersOf } = await openWindow()
  const { page, card, input, strip, say, pick, settled, shoot, openPicker } = await start()
  const isShooting = shots !== undefined
  await say(`${first}\nCOUNT ${isShooting ? '400' : '80'}`)
  await card.locator('[data-phase=running]').waitFor({ timeout: DAEMON_MS })
  await pick('Codex')
  await card.getByText('发下一条时换成 Codex').waitFor()
  await shoot('swrunpick', openPicker)
  await page.keyboard.press('Escape')
  await card.getByText('↩ 排队给 Codex · Esc 停止').waitFor()
  await shoot('swrun')
  await say(next)
  // It waits in the queue with where it goes, and the choice went with it.
  const waiting = card.locator('[data-queue-row]', { hasText: next })
  await waiting.getByText('换到 Codex').waitFor()
  await strip.waitFor({ state: 'detached' })
  // There alone: the conversation does not show it as said yet.
  expect(await card.getByText(next).count()).toBe(1)
  await shoot('swqueue')
  // Taken back, it is in the composer, and still goes there when it is sent again.
  await waiting.getByRole('button', { name: '编辑排队消息' }).click()
  await expect.poll(() => input.innerText()).toBe(next)
  await strip.getByText('下一条起由 Codex 接手').waitFor()
  await input.click()
  await page.keyboard.press('Enter')
  await waiting.getByText('换到 Codex').waitFor()
  expect(takersOf(next)).toEqual([])
  expect(await card.getByText('正在交给').count()).toBe(0)
  if (isShooting) {
    // Stopped, it stays where it is until the user has it go.
    await card.locator('[data-action=stop]').click()
    await card.getByRole('button', { name: '现在发' }).click()
  }
  await card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  await settled()
  await page.waitForTimeout(1500)
  expect(takersOf(next)).toEqual(['codex'])
})

it('stays where it was with everything back in the composer when the other one does not start', { timeout: TEST_MS }, async () => {
  const { start, takersOf, messages, set } = await openWindow()
  const { page, card, input, strip, images, pasteImage, say, pick, settled, press, shoot } = await start()
  await say(`${first}\nLEAVE 2`)
  await settled()
  await pick('Codex')
  await page.keyboard.press('Escape')
  await strip.getByText('后台那 2 件不再管').waitFor({ timeout: DAEMON_MS })
  await shoot('swbg')
  set('.codex', 'broken', true)
  await pasteImage()
  await say(next)
  await strip.getByText('没换成，Codex 打不开').waitFor({ timeout: DAEMON_MS })
  await images.waitFor()
  expect(await input.innerText()).toBe(next)
  expect(await card.locator('[data-model-picker]').getAttribute('aria-label')).toContain('Claude')
  await shoot('swfail2')
  set('.codex', 'broken', false)
  await press('再试')
  await strip.getByText('下一条起由 Codex 接手').waitFor()
  await input.click()
  await page.keyboard.press('Enter')
  await card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  await settled()
  expect(takersOf(next)).toEqual(['codex'])
  expect(messages().at(-1)?.images).toBe(1)
})

it('hands over to one nobody is signed in to like to any other, says why the turn failed, and goes on once somebody is', { timeout: TEST_MS }, async () => {
  const { start, takersOf, set, strays } = await openWindow()
  const { page, card, strip, say, pick, settled, shoot } = await start()
  await say(first)
  await settled()
  await pick('Codex')
  await page.keyboard.press('Escape')
  await say(next)
  await card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  await settled()
  set('.claude', 'signed-out', true)
  await pick('Claude')
  await page.keyboard.press('Escape')
  await strip.getByText('下一条起由 Claude 接手').waitFor()
  await say('再补几条测试')
  const failure = card.locator('[role=status]', { hasText: '这个 CLI 的账号没有通过验证' })
  await failure.waitFor({ timeout: DAEMON_MS })
  await settled()
  await shoot('swlogin')
  // What Claude Code replied stays as it said it; nothing of ours sends the user to sign in.
  expect(await failure.innerText()).not.toMatch(/\/login|auth login/u)
  expect(await page.getByText('去登录').count()).toBe(0)
  set('.claude', 'signed-out', false)
  await say('SAY 又能用了')
  await card.getByText('又能用了', { exact: true }).waitFor({ timeout: DAEMON_MS })
  expect(takersOf('再补几条测试')).toEqual(['claude'])
  expect(strays()).toEqual([])
})

it('offers the way back where the one that took over has no allowance left', { timeout: TEST_MS }, async () => {
  const { start, takersOf } = await openWindow()
  const { page, card, input, strip, say, pick, settled, press, shoot } = await start()
  await say(first)
  await settled()
  await pick('Codex')
  await page.keyboard.press('Escape')
  await say(`${next}\nLIMIT`)
  await card.getByRole('button', { name: '换回 Claude' }).waitFor({ timeout: DAEMON_MS })
  await settled()
  // What to say again is up to the user.
  expect(await card.getByRole('button', { name: '再试一次' }).count()).toBe(0)
  await shoot('swquota')
  await press('换回 Claude')
  await strip.getByText('下一条起由 Claude 接手').waitFor()
  expect(await input.innerText()).toContain(next)
  await shoot('swback')
  expect(takersOf('LIMIT')).toEqual(['codex'])
})

it('changes at once to a connection that knows the conversation, and hands it over to one that does not', { timeout: TEST_MS }, async () => {
  const { start, takersOf, received, messages } = await openWindow()
  const claude = await start()
  await claude.say(first)
  await claude.settled()
  await claude.pick('GLM')
  await claude.card.getByText('马上生效，之前的对话会整段发给 GLM').waitFor()
  await claude.shoot('swsame', () => claude.pick('GLM'))
  await claude.card.getByRole('menuitemradio', { name: 'GLM 5.4' }).click()
  await claude.page.keyboard.press('Escape')
  // The stand-in only reports the effective model on its next message, including when the divider is missing.
  const continueOnGlm = async () => {
    await claude.say('用 GLM 接着')
    await expect.poll(() => takersOf('用 GLM 接着'), { timeout: DAEMON_MS }).toEqual(['claude'])
  }
  try {
    await claude.card.getByText('从这里换成 GLM 5.4').waitFor({ timeout: DAEMON_MS })
  } catch (error) {
    const model = await claude.card.locator('[data-model-picker]').getAttribute('aria-label')
    const probe = await continueOnGlm().catch((reason: unknown) => String(reason))
    throw new Error(`Missing GLM divider: ${JSON.stringify({ model, received: received(), probe })}`, { cause: error })
  }
  expect(await claude.strip.count()).toBe(0)
  await claude.shoot('swsamed')
  // It goes on there, and then with somebody else; what was said of the connection stays where it is.
  await continueOnGlm()
  expect(messages().filter(note => note.text.trimEnd().endsWith('用 GLM 接着')).map(note => note.model)).toEqual(['glm-5.4'])
  await claude.settled()
  await claude.pick('Codex')
  await claude.page.keyboard.press('Escape')
  await claude.say('再给 Codex')
  await claude.card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  await claude.settled()
  await claude.page.reload()
  await claude.card.getByText('Codex 从这里接手').waitFor({ timeout: DAEMON_MS })
  const lines = await claude.card.getByText(/^(?:从这里换成 GLM 5\.4|Codex 从这里接手)$/u).allInnerTexts()
  expect(lines).toEqual(['从这里换成 GLM 5.4', 'Codex 从这里接手'])
  const reclaude = await start()
  await reclaude.pick('kun')
  await reclaude.card.locator('[data-column=model] [role=menuitemradio]').first().click()
  await reclaude.page.keyboard.press('Escape')
  await reclaude.say(first)
  await reclaude.settled()
  await reclaude.pick('租用')
  await reclaude.card.getByText('发下一条时换成租用，只带最近的对话，图片和思考不带').waitFor()
  await reclaude.shoot('swfrom', reclaude.openPicker)
  await reclaude.page.keyboard.press('Escape')
  await reclaude.say(next)
  await reclaude.card.getByText('从这里换成租用').waitFor({ timeout: DAEMON_MS })
  await reclaude.settled()
  expect([takersOf(first).at(-1), takersOf(next)]).toEqual(['reclaude', ['reclaude']])
  await reclaude.shoot('swfromd')
})

it('forgets the choice with the last card of the conversation, and shows it in every card there is', { timeout: TEST_MS }, async () => {
  const { start, takersOf } = await openWindow()
  const { page, id, card, input, strip, say, pick, settled } = await start()
  await say(first)
  await settled()
  let session = ''
  // The card is told of the conversation that took the place of its draft a moment after that.
  await expect.poll(async () => {
    session = (await page.evaluate<[string, string][]>('window.__OA_PROBE__.sessions()'))[0]?.[1] ?? ''
    return session.startsWith('session-')
  }).toBe(false)
  const openAgain = async () => {
    const known = await page.locator(cards).count()
    expect(await page.evaluate(which => window.__OA_PROBE__.openAgain(which), session)).toBe('opened')
    await expect.poll(() => page.locator(cards).count()).toBe(known + 1)
    const ids = await page.locator(cards).evaluateAll(list => list.map(one => one.getAttribute('data-oa-card') ?? ''))
    return ids
  }
  const other = (await openAgain()).find(one => one !== id) ?? ''
  const second = cardOf(page, page.locator(`[data-oa-card="${other}"]`))
  // The controls are in the card that has the keyboard.
  await input.click()
  await pick('Codex')
  await page.keyboard.press('Escape')
  await strip.waitFor()
  await second.strip.getByText('下一条起由 Codex 接手').waitFor()
  await second.press('不换了')
  await strip.waitFor({ state: 'detached' })
  await input.click()
  await pick('Codex')
  await page.keyboard.press('Escape')
  await strip.waitFor()
  for (const one of [card, second.card]) {
    await one.getByRole('button', { name: '关闭卡片' }).click()
    await one.waitFor({ state: 'detached' })
  }
  const [last = ''] = await openAgain()
  const third = cardOf(page, page.locator(`[data-oa-card="${last}"]`))
  await third.card.locator('[data-phase=idle]').waitFor({ timeout: DAEMON_MS })
  expect(await third.strip.count()).toBe(0)
  await third.say(next)
  await expect.poll(() => takersOf(next), { timeout: DAEMON_MS }).toEqual(['claude'])
  // Chosen while a turn runs and nothing said, it stays where it is when that is over.
  await third.say('COUNT 30')
  await third.card.locator('[data-phase=running]').waitFor({ timeout: DAEMON_MS })
  await third.pick('Codex')
  await page.keyboard.press('Escape')
  await third.settled()
  await third.strip.getByText('下一条起由 Codex 接手').waitFor()
  await page.waitForTimeout(1500)
  expect(await third.card.getByText('Codex 从这里接手').count()).toBe(0)
})

it('rewinds the only turn and continues without reloading', { timeout: TEST_MS }, async () => {
  const { start } = await openWindow()
  const { page, card, input, say, settled } = await start()
  await say('SAY oldanswer')
  await card.getByText('oldanswer', { exact: true }).waitFor()
  await settled()
  await card.getByRole('button', { name: '回到这条消息之前…' }).click()
  const dialog = page.getByRole('dialog', { name: '回到之前' })
  await dialog.getByRole('button', { name: '回退', exact: true }).click()
  await expect.poll(() => input.innerText()).toContain('SAY oldanswer')
  await input.fill('SAY newanswer')
  await page.keyboard.press('Enter')
  await card.getByText('newanswer', { exact: true }).waitFor()
  await settled()
  expect(await card.getByText('oldanswer', { exact: true }).count()).toBe(0)
  expect(await card.getByRole('button', { name: '回到这条消息之前…' }).count()).toBe(1)
  expect(await card.innerText()).not.toContain('历史加载失败')
})

it('shows a rejected plan after folding the turn', { timeout: TEST_MS }, async () => {
  const { start } = await openWindow()
  const { card, say, settled } = await start('Codex')
  await say('你好')
  await settled()
  await say('/plan')
  await card.locator('[data-planning]').waitFor()
  await say('请规划照片整理步骤')
  await card.getByRole('button', { name: '拒绝', exact: true }).click()
  await settled()
  const rejected = card.getByText('已拒绝的计划', { exact: true })
  await rejected.waitFor()
  if (shots) await card.screenshot({ path: join(shots, 'after136.png') })
  await card.getByText('查看计划', { exact: true }).click()
  await card.getByText('按月份整理照片', { exact: false }).first().waitFor()
  await card.getByText('查看计划', { exact: true }).click()
  expect(await rejected.isVisible()).toBe(true)
})

it('keeps a conversation whose turn failed, and the one beside it, when the window is loaded again', { timeout: TEST_MS }, async () => {
  const { start } = await openWindow()
  const healthy = await start()
  await healthy.say('SAY 这张没出过错')
  await healthy.card.getByText('这张没出过错', { exact: true }).waitFor({ timeout: DAEMON_MS })
  await healthy.settled()
  // The window opened last shows both.
  const { page, card: failed, say, settled } = await start()
  const failure = failed.locator('[data-turn-failure]').filter({ hasText: '接口断开了' })
  await say('FAIL 接口断开了')
  await failure.waitFor({ timeout: DAEMON_MS })
  await settled()
  await page.reload()
  const beside = page.locator(`[data-oa-card="${healthy.id}"]`)
  await beside.getByText('这张没出过错', { exact: true }).waitFor()
  await failure.waitFor({ timeout: DAEMON_MS })
  for (const card of [beside, failed]) await card.locator(editor).waitFor()
})

it('lists the whole prompt outline before loading earlier turns and jumps to the first question', { timeout: TEST_MS }, async () => {
  const { start, open, restart, messages: received } = await openWindow(6)
  const { page, card, id, say, settled } = await start()
  await resizeCard(page, card, { width: 980, height: 740 })
  const prompts = ['登录页打开后为什么会闪一下？', '列出可能的原因', '先看缓存逻辑', '浏览器后退时也会出现吗？', '再检查一次', '把复现步骤整理一下', '加个回归测试', '再检查一次']
  for (const text of prompts) {
    await say(text)
    await card.getByText(text, { exact: true }).last().waitFor()
    await settled()
  }
  // The last prompt repeats an earlier one. Its text can already be visible before the command receives it.
  await expect.poll(() => received().map(note => note.text), { timeout: DAEMON_MS }).toEqual(prompts)
  await settled()
  await page.goto('about:blank')
  await restart()
  const again = await open()
  const back = again.locator(`[data-oa-card="${id}"]`)
  const marks = back.locator('nav button[data-index]')
  await expect.poll(() => marks.count(), { timeout: DAEMON_MS }).toBe(prompts.length)
  const messages = back.locator('[data-message-bubble]')
  expect(await messages.allTextContents()).toEqual(prompts.slice(-3))
  await marks.first().hover()
  await back.getByRole('tooltip').getByText(prompts[0]!, { exact: true }).waitFor()
  await marks.first().click()
  await expect.poll(() => messages.allTextContents(), { timeout: DAEMON_MS }).toEqual(prompts)
  for (const index of [4, 7]) {
    await marks.nth(index).click()
    await expect.poll(() => messages.nth(index).evaluate((node) => {
      const box = node.getBoundingClientRect()
      const frame = node.closest('[data-oa-card]')!.getBoundingClientRect()
      return box.top >= frame.top && box.bottom <= frame.bottom
    })).toBe(true)
  }
})

it('recalls the permission mode in a new conversation before and after a restart', { timeout: TEST_MS }, async () => {
  const { start, messages, restart } = await openWindow()
  const { page, card, say, settled } = await start()
  await card.locator('[data-mode]').click()
  await card.getByRole('menuitem', { name: /^完全访问/u }).click()
  await page.getByRole('dialog').getByRole('button').last().click()
  await expect.poll(() => card.locator('[data-mode]').innerText()).toContain('完全访问')
  await say('第一条消息')
  await expect.poll(() => messages().length, { timeout: DAEMON_MS }).toBe(1)
  await settled()
  expect(messages()[0]?.mode).toBe('bypassPermissions')
  const again = async (text: string, capture = false) => {
    await newChat(page)
    const draftId = await page.locator(cards).filter({ has: page.locator(focus) }).getAttribute('data-oa-card')
    const draft = page.locator(`[data-oa-card="${draftId}"]`)
    await resizeCard(page, draft, sizes[0])
    await expect.poll(() => draft.locator('[data-mode]').innerText()).toContain('完全访问')
    if (capture && shots) {
      await page.mouse.move(5, 5)
      await draft.screenshot({ path: join(shots, 'after.png') })
    }
    const view = cardOf(page, draft)
    await view.say(text)
    await expect.poll(() => messages().find(note => note.text === text)?.mode, { timeout: DAEMON_MS }).toBe('bypassPermissions')
    await view.settled()
  }
  await again('第二条消息', true)
  const url = page.url()
  await page.goto('about:blank')
  await restart()
  await page.goto(url)
  await page.locator('[data-oa-canvas]').waitFor()
  await again('重启后的消息')
})

it('applies shared-session profiles in both directions immediately and defers an isolated account', { timeout: TEST_MS }, async () => {
  const { start, messages } = await openWindow()
  const { page, card, say, settled, openPicker, strip } = await start()
  await say(first)
  await settled()
  const book = async () => {
    await openPicker()
    await card.locator('[data-agent-profiles]').click()
  }
  const add = async (name: string, provider?: string) => {
    if (!provider) await book()
    const location = provider ? page.locator('[data-profile-row]').first() : card
    await location.getByRole('button', { name: provider ? '复制' : '用当前配置新建预设', exact: true }).click()
    await page.locator('[data-profile-form] input').first().fill(name)
    if (provider) {
      await page.getByRole('button', { name: /^提供方:/u }).click()
      await page.getByText('Claude · ' + provider, { exact: true }).last().click()
      await page.getByRole('button', { name: /^模型:/u }).click()
      await page.getByText(provider === 'GLM' ? 'GLM 5.4' : 'Opus 5.6', { exact: true }).last().click()
    }
    await page.getByRole('button', { name: provider ? '保存副本' : '保存', exact: true }).click()
    await page.locator('[data-profile-row]').filter({ hasText: name }).waitFor()
  }
  const apply = async (name: string) => {
    await book()
    await card.locator('[data-profile-pick]').filter({ hasText: name }).click()
  }
  await add('原连接')
  await add('中转连接', 'GLM')
  await add('独立连接', '租用')
  await page.keyboard.press('Escape')
  await apply('中转连接')
  await card.getByText('从这里换成 GLM 5.4', { exact: true }).waitFor({ timeout: DAEMON_MS })
  expect(await strip.count()).toBe(0)
  await say(next)
  await settled()
  await apply('原连接')
  await card.getByRole('dialog').getByRole('button', { name: '切换', exact: true }).click()
  const changes = card.getByText(/^从这里换成 /u)
  await expect.poll(() => changes.count(), { timeout: DAEMON_MS }).toBe(2)
  expect(await strip.count()).toBe(0)
  await say('回到原连接')
  await settled()
  await expect.poll(() => messages().length, { timeout: DAEMON_MS }).toBe(3)
  const sent = messages()
  expect(sent.map(item => item.name)).toEqual(['claude', 'claude', 'claude'])
  expect(sent.map(item => item.model)).toEqual(['claude-opus-5-6', 'glm-5.4', 'claude-opus-5-6'])
  expect(new Set(sent.map(item => item.session)).size).toBe(1)
  expect(sent[0]?.session).toBeTruthy()
  await page.reload()
  await expect.poll(() => changes.count(), { timeout: DAEMON_MS }).toBe(2)
  await card.getByText(first, { exact: true }).first().waitFor()
  await apply('独立连接')
  await strip.getByText(/只带最近的对话/u).waitFor()
})

it('keeps Full access on the official connection and never grants it to GLM by moving there', { timeout: TEST_MS }, async () => {
  const { start, messages } = await openWindow()
  const { page, card, pick, say, settled } = await start()
  const sent = async (text: string, mode: string) => {
    await expect.poll(() => messages().find(note => note.text.trimEnd().endsWith(text))?.mode, { timeout: DAEMON_MS }).toBe(mode)
  }
  await card.locator('[data-mode]').click()
  await card.getByRole('menuitem', { name: /^完全访问/u }).click()
  await page.getByRole('dialog').getByRole('button').last().click()
  await card.locator('[data-model-picker]').click()
  await card.getByText('更多设置').last().click()
  const fast = page.getByRole('switch', { name: /快速/u }).first()
  await fast.click()
  await expect.poll(() => fast.getAttribute('aria-checked')).toBe('true')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await say('官方发起')
  await sent('官方发起', 'bypassPermissions')
  await settled()
  expect(messages().at(-1)?.fast).toBe(true)
  await pick('GLM', 'GLM 5.4')
  await page.keyboard.press('Escape')
  await expect.poll(() => card.locator('[data-mode]').innerText(), { timeout: DAEMON_MS }).toContain('自动审查')
  await say('转去中转')
  await sent('转去中转', 'auto')
  await settled()
  expect(messages().at(-1)?.fast).toBe(false)
  await pick('官方', 'Opus 5.6')
  await page.keyboard.press('Escape')
  await expect.poll(() => card.locator('[data-mode]').innerText(), { timeout: DAEMON_MS }).toContain('完全访问')
  await say('回到官方')
  await sent('回到官方', 'bypassPermissions')
  await settled()
  expect(messages().at(-1)?.fast).toBe(true)
  await pick('kun')
  await page.keyboard.press('Escape')
  await card.locator('[data-mode]').click()
  await card.getByRole('menuitem', { name: /^完全访问/u }).click()
  await page.getByRole('dialog').getByRole('button').last().click()
  await say('仅这次允许')
  await sent('仅这次允许', 'bypassPermissions')
  await settled()
  await newChat(page)
  const id = await page.locator(cards).filter({ has: page.locator(focus) }).getAttribute('data-oa-card')
  const draft = cardOf(page, page.locator(`[data-oa-card="${id}"]`))
  await draft.pick('kun', 'Opus 5.6')
  await page.keyboard.press('Escape')
  await expect.poll(() => draft.card.locator('[data-mode]').innerText()).toContain('自动审查')
  await draft.pick('GLM', 'GLM 5.4')
  await page.keyboard.press('Escape')
  await expect.poll(() => draft.card.locator('[data-mode]').innerText()).toContain('自动审查')
  await draft.say('中转新对话')
  await sent('中转新对话', 'auto')
  await draft.settled()
})
