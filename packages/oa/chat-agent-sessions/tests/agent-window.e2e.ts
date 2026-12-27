/** A directory agent's conversation in the card every conversation is shown in, in the whole canvas window. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished, vi } from 'vitest'
import { cardSizes, resizeCard } from '../../canvas/tests/support/card-size.ts'
import {
  addSecondCard, cards, editor, newChat, openAnotherWindow, openCanvas, placeBarButtons, sessionsButton,
} from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS
/** ⌘F of the desktop app, as the web has it: the browser keeps the plain one. */
const findKey = 'Meta+Alt+KeyF'
const support = join(import.meta.dirname, 'support')
/** The product's directory listing the scripted agent in place of the installed ones. */
const directory = { id: 'oa-agent-directory', config: { agents: [
  { id: 'fixture-agent', label: 'Fixture', icon: 'claude' },
] } }

type Page = Awaited<ReturnType<typeof openCanvas>>['page']
type Locator = ReturnType<Page['locator']>

async function shoot(page: Page, name: string): Promise<void> {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

/** What a list's arrow takes with its padding; a list no wider than that shows no word. */
const LIST_ARROW_WIDTH = 36

/** The parts of an answer and the search in it as the product's first language shows them, in a wide and a narrow card. */
async function shootInChinese(first: Page, id: string): Promise<void> {
  const page = await openAnotherWindow(first, { width: 1680, height: 1000 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const card = page.locator(`[data-oa-card="${id}"]`)
  for (const [name, size] of [['宽', { width: 760, height: 640 }], ['窄', { width: 340, height: 480 }]] as const) {
    await card.getByRole('heading', { name: '做了什么' }).waitFor()
    await resizeCard(page, card, size)
    const shootCard = async (what: string) => {
      await page.waitForTimeout(400)
      await card.screenshot({ path: join(shots ?? '', `${what}-${name}.png`) })
    }
    await card.getByRole('button', { name: '展开全文' }).scrollIntoViewIfNeeded()
    await shootCard('80-长消息收起和回到底部')
    await card.getByRole('heading', { name: '还没做的' }).evaluate((heading) => { heading.scrollIntoView({ block: 'center' }) })
    await shootCard('81-正文')
    await card.locator(editor).click()
    await page.keyboard.press(findKey)
    await shootCard('82-搜-刚打开')
    await page.keyboard.insertText('过滤')
    await page.keyboard.press('Enter')
    await shootCard('83-搜-搜到了')
    await page.keyboard.press('Meta+a')
    await page.keyboard.insertText('拼音')
    await shootCard('84-搜-没搜到')
    await page.keyboard.press('Escape')
    // The search opened the message; the next size starts from it cut short.
    await page.reload()
  }
}

/** Whether nothing cuts an element off: no scrolled or clipping ancestor, no other element over it. */
function shownWhole(part: Locator): Promise<boolean> {
  return part.evaluate((element) => {
    const { left, top, right, bottom } = element.getBoundingClientRect()
    const middle = { x: (left + right) / 2, y: (top + bottom) / 2 }
    const edges = [[middle.x, top + 2], [middle.x, bottom - 2], [left + 2, middle.y], [right - 2, middle.y]] as const
    return right > left && element.scrollWidth <= element.clientWidth + 1
      && edges.every(([x, y]) => element.contains(document.elementFromPoint(x, y)))
  })
}

/** A window with a new conversation left to the scripted agent. */
async function agentDraft(agent: object = {}) {
  const window = await openCanvas('own', 'dark', [
    directory, { id: 'fixture-scripted-agent', name: join(support, 'scripted-agent.mjs'), config: agent },
  ])
  const { page } = window
  await newChat(page)
  // The canvas orders its cards by their random ids, so a place among them stops naming this one once another opens.
  const card = page.locator(`[data-oa-card="${await page.locator(cards).getAttribute('data-oa-card') ?? ''}"]`)
  const picker = card.locator('[data-model-picker]')
  await picker.click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await card.getByRole('menuitemradio', { name: /Official/u }).click()
  await card.getByRole('menuitemradio', { name: 'Small' }).click()
  await page.keyboard.press('Escape')
  const say = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  // Settled: the tab is quiet and the composer sends again.
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor()
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden' })
  }
  return { ...window, card, say, settled }
}

it('keeps the running clock through steering and a Host restart', async () => {
  const store = join(mkdtempSync(join(tmpdir(), 'agent-window-')), 'conversation.json')
  const { page, card, say, restart } = await agentDraft({ store })
  const seconds = async () => Number(/Working for (\d+)s/u.exec(await card.locator('[data-chat-running]').innerText())?.[1])
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThanOrEqual(2)
  const before = await seconds()
  await say('one more thing')
  await card.getByText('Taken along: one more thing.').waitFor()
  expect(await seconds()).toBeGreaterThanOrEqual(before)
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(before)
  const steered = await seconds()
  await restart()
  await card.getByText('Still working on it').waitFor()
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(steered)
  const reopened = await seconds()
  await expect.poll(seconds, { timeout: 5000 }).toBeGreaterThan(reopened)
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await card.getByText(/You stopped it after \d+s/u).waitFor()
}, 90_000)

it('keeps measured stop and /compact durations after restarting the Host', async () => {
  const store = join(mkdtempSync(join(tmpdir(), 'agent-window-')), 'conversation.json')
  const { page, card, say, settled, restart } = await agentDraft({ store })
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await page.waitForTimeout(7000)
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  const stopped = card.getByText(/You stopped it after \d+s/u)
  await stopped.waitFor()
  await settled()
  await card.locator(editor).click()
  await page.keyboard.type('/compact')
  await page.getByRole('option', { name: /compact/u }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.getByRole('option').first().waitFor({ state: 'detached' })
  await page.keyboard.press('Enter')
  await card.getByText('The conversation so far was compacted').waitFor()
  await settled()
  const compacted = card.locator('[data-turn-process]').filter({ hasText: /Completed in \d+s/u })
  await compacted.waitFor()
  const saved = JSON.parse(readFileSync(store, 'utf8')) as { rows: { item: { kind: string }; startedAt: number; endedAt: number }[] }
  const elapsed = saved.rows.filter(row => row.item.kind === 'turn-end').map(row => row.endedAt - row.startedAt)
  expect(elapsed).toHaveLength(2)
  expect(elapsed[0]).toBeGreaterThanOrEqual(7000)
  expect(elapsed[1]).toBeGreaterThanOrEqual(2000)
  const shown = async () => Promise.all([stopped, compacted].map(async (line) => {
    const seconds = /(\d+)s/u.exec(await line.innerText())?.[1]
    return Number(seconds) * 1000
  }))
  const before = await shown()
  elapsed.forEach((ms, index) => { expect(Math.abs(ms - before[index]!)).toBeLessThan(1000) })
  await restart()
  expect(await shown()).toEqual(before)
}, 90_000)

it('copies a whole reply, counts approval time and opens new reasoning independently of the turn', async () => {
  const { page, card, say, settled } = await agentDraft()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.locator('[data-oa-settings-row="page/chat"]').click()
  const toggle = panel.getByRole('switch', { name: 'Expand reasoning automatically' })
  expect(await toggle.getAttribute('aria-checked')).toBe('false')
  await toggle.click()
  await expect.poll(() => toggle.getAttribute('aria-checked')).toBe('true')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await say('write the note')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const think = card.locator('[data-variant=think]').first()
  await think.waitFor()
  expect(await think.getAttribute('data-expanded')).toBe('true')
  await think.getByRole('button').first().click()
  await page.waitForTimeout(4000)
  await allow.click()
  await card.locator('strong', { hasText: 'canvas' }).waitFor()
  await settled()
  const process = card.locator('[data-turn-process]').first()
  expect(Number(/Completed in (\d+)s/u.exec(await process.innerText())?.[1])).toBeGreaterThanOrEqual(4)
  await process.click()
  await think.waitFor()
  expect(await think.getAttribute('data-expanded')).toBeNull()
  await page.context().grantPermissions(['clipboard-write', 'clipboard-read'])
  await card.locator('[data-turn-tail]').getByRole('button', { name: 'Copy', exact: true }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('I will write the note first.\n\nThe note is written: **canvas**.')
  await say('fail now')
  await card.locator('[data-turn-failure]').waitFor()
  await settled()
  expect(await card.locator('[data-turn-failure]').innerText()).toMatch(/\d+s/u)
}, 90_000)

it('starts the chosen agent with the first message, streams, asks before a command and settles', async () => {
  const { page, card, say, settled } = await agentDraft()
  await shoot(page, '1-chosen')
  await say('write the note')
  await card.getByText('I will write the note first.').waitFor()
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  expect(await card.locator('[data-approval-command]').innerText()).toBe('echo canvas > note.txt && cat note.txt')
  await shoot(page, '2-approval')
  // The notice names no command, so it leads to the card and allows nothing itself.
  await page.getByRole('button', { name: 'Go and approve' }).first().waitFor()
  expect(await page.getByRole('button', { name: 'Allow once' }).count()).toBe(1)
  await allow.click()
  await card.locator('strong', { hasText: 'canvas' }).waitFor()
  await settled()
  // The agent offers neither rating nor forking.
  await card.getByRole('button', { name: 'Copy' }).first().waitFor()
  expect(await card.getByRole('button', { name: /response|branch|fork/iu }).count()).toBe(0)
  await shoot(page, '3-done')
  expect(await card.getByText('write the note', { exact: true }).count()).toBe(1)
  // The same conversation goes on, and a refusal reaches the agent.
  await say('write the note again')
  await card.getByRole('button', { name: 'Reject' }).waitFor()
  expect(await card.getByPlaceholder(/say what to change/u).count()).toBe(0)
  await expect.poll(() => shownWhole(card.locator('[data-approval-command]'))).toBe(true)
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('I left the note unwritten.').waitFor()
  await settled()
  await shoot(page, '4-rejected')
})

it('asks one after the other above the input, which takes a message for later meanwhile', async () => {
  const { page, card, say, settled } = await agentDraft()
  await resizeCard(page, card, { width: 560, height: 620 })
  await say('several at once')
  const command = card.locator('[data-approval-command]')
  await expect.poll(() => command.innerText()).toBe('run first')
  await card.getByText('2 more', { exact: true }).waitFor()
  await card.getByText('Waiting for your decision below').waitFor()
  await expect.poll(() => shownWhole(card.locator(editor))).toBe(true)
  await shoot(page, '60-several')
  // One left for later waits for the turn to end.
  await card.locator(editor).click()
  await page.keyboard.insertText('and then this')
  await page.keyboard.press('Control+Enter')
  await card.locator('[data-queue-dock]').getByText('and then this').waitFor()
  await shoot(page, '61-several-queued')
  // The second press of a double click falls on the next request, and answers nothing.
  await card.getByRole('button', { name: 'Allow once' }).dblclick()
  await expect.poll(() => command.innerText()).toBe('run second')
  await page.waitForTimeout(700)
  expect(await command.innerText()).toBe('run second')
  await card.getByText('1 more', { exact: true }).waitFor()
  await card.getByRole('button', { name: 'Reject' }).click()
  await expect.poll(() => command.innerText()).toBe('run third')
  expect(await card.locator('[data-approval-more]').count()).toBe(0)
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.getByText('Decided: yes, no, yes.').waitFor()
  await settled()
})

it('takes the mouse on the next request after a double click on the one before', async () => {
  const { card, page, say } = await agentDraft()
  await say('several at once')
  const command = card.locator('[data-approval-command]')
  await expect.poll(() => command.innerText()).toBe('run first')
  await card.getByRole('button', { name: 'Allow once' }).dblclick()
  await expect.poll(() => command.innerText()).toBe('run second')
  // Text selected by the second press crashed the page once a button inside the selection was clicked.
  expect(await page.evaluate(() => getSelection()?.toString())).toBe('')
  await card.locator('[data-composer-request]:not([inert])').waitFor()
  await card.getByRole('button', { name: 'Reject' }).click()
  await expect.poll(() => command.innerText()).toBe('run third')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.getByText('Decided: yes, no, yes.').waitFor()
})

it('keeps the keyboard where it is needed: in one field after the other, then back in the input, also where that gave way', async () => {
  const { page, card, say, settled } = await agentDraft()
  const field = card.locator('[data-question-key] textarea')
  const hasKeyboard = (part: Locator) => expect.poll(() => part.evaluate(element => element === document.activeElement)).toBe(true)
  await say('forms')
  for (const [question, answer] of [['What is it called?', 'Lamp'], ['What is it for?', 'Light']] as const) {
    await card.getByRole('heading', { name: question }).waitFor()
    await hasKeyboard(field)
    await page.keyboard.type(answer)
    await page.keyboard.press('Enter')
  }
  await card.getByText('Noted: Lamp, Light.').waitFor()
  await hasKeyboard(card.locator(editor))
  await settled()
  // In a card this size changes to a file take the place of the input.
  await say('overwrite the note')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.getByText('The note is replaced.').waitFor()
  await hasKeyboard(card.locator(editor))
  await page.keyboard.type('thanks')
  expect(await card.locator(editor).innerText()).toContain('thanks')
})

it('takes a key without showing or keeping it', async () => {
  const { page, card, say, settled } = await agentDraft()
  await resizeCard(page, card, { width: 560, height: 620 })
  await say('key please')
  const field = card.getByPlaceholder('Enter the key')
  await field.fill('lin_api_12345678')
  expect(await field.getAttribute('type')).toBe('password')
  await shoot(page, '62-key')
  const stored = () => page.evaluate(() => [localStorage, sessionStorage]
    .flatMap(kept => Array.from({ length: kept.length }, (_, at) => kept.getItem(kept.key(at) ?? ''))).join('\n'))
  expect(await stored()).not.toContain('lin_api_12345678')
  await card.getByRole('button', { name: 'Submit' }).click()
  await card.getByText('The key has 16 characters.').waitFor()
  await settled()
  expect(await stored()).not.toContain('lin_api_12345678')
  expect(await page.locator('body').innerText()).not.toContain('lin_api_12345678')
  await shoot(page, '63-key-sent')
})

it('lets a command run whose directory the agent cannot tell, with everything the decision needs in sight', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('move the lines')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const command = card.locator('[data-approval-command]')
  const directory = card.locator('[data-approval-location]')
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    // Nothing is scrolled yet: the start of the command, the directory's last segment, the warning and both answers show.
    const parts = [command, directory.getByText('/default-workspace'), card.getByText('Fixture may have changed directory'),
      card.getByRole('button', { name: 'Reject' }), allow]
    await shoot(page, `10-unknown-directory-${String(size.width)}`)
    for (const part of parts) await expect.poll(() => shownWhole(part)).toBe(true)
    // The whole command is there once, and its end can be scrolled into view without moving the rest.
    const last = "printf '%s\\n' 'line 30' >> moved.txt"
    expect((await command.innerText()).split(last)).toHaveLength(2)
    expect(await command.evaluate((element) => {
      element.scrollTop = element.scrollHeight
      return { isAtEnd: element.scrollTop > 0, isWide: element.scrollWidth > element.clientWidth }
    })).toEqual({ isAtEnd: true, isWide: false })
    for (const part of parts) await expect.poll(() => shownWhole(part)).toBe(true)
    await shoot(page, `11-unknown-directory-end-${String(size.width)}`)
    await command.evaluate((element) => { element.scrollTop = 0 })
  }
  await directory.hover()
  const whole = page.getByRole('tooltip')
  await whole.waitFor()
  expect(await whole.innerText()).toMatch(/^Conversation started in: \/.+\/default-workspace$/u)
  await shoot(page, '14-directory-whole')
  await allow.click()
  await card.getByText('The lines are written.').waitFor()
  await settled()
})

it('warns in full before a call that is out of the ordinary or not shown whole can be allowed', async () => {
  const { page, card, say, settled } = await agentDraft()
  await resizeCard(page, card, cardSizes[1])
  await say('warn me')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const caution = card.locator('[data-approval-caution]')
  const body = card.locator('[data-approval-scroll]')
  const lines = [
    'Once allowed it runs outside the sandbox and may reach any file and the network',
    'The command keeps running in the background until it ends or you stop it',
    'A setting that is not understood: wantsUnfiltered = "yes"',
  ]
  expect((await caution.innerText()).split('\n')).toEqual(lines)
  for (const size of cardSizes.toReversed()) {
    await resizeCard(page, card, size)
    await body.evaluate((element) => { element.scrollTop = 0 })
    for (const answer of [card.getByRole('button', { name: 'Reject' }), allow]) await expect.poll(() => shownWhole(answer)).toBe(true)
    await shoot(page, `23-warned-${String(size.width)}`)
    if (size.width === 260) {
      // The smallest card does not hold it all, so it cannot be allowed until the rest was scrolled to.
      expect(await allow.isDisabled()).toBe(true)
      await body.evaluate((element) => { element.scrollTop = element.scrollHeight })
      await expect.poll(() => allow.isDisabled()).toBe(false)
      await shoot(page, '23-warned-260-end')
    } else await expect.poll(() => shownWhole(caution)).toBe(true)
  }
  // Twelve lines: all of them where there is room, and never less than three.
  const command = card.locator('[data-approval-command]')
  const heights = () => command.evaluate(element => ({ shown: element.clientHeight, whole: element.scrollHeight }))
  for (const size of [cardSizes[0], { width: 800, height: 800 }, cardSizes[1]]) {
    await resizeCard(page, card, size)
    await command.evaluate((element) => { element.scrollIntoView({ block: 'nearest' }) })
    await shoot(page, `26-long-command-${String(size.width)}`)
    const { shown, whole } = await heights()
    if (size.width === 800) expect(shown).toBe(whole)
    else expect(shown).toBeGreaterThanOrEqual(size.width === 260 ? 54 : 60)
    await expect.poll(() => shownWhole(command)).toBe(true)
  }
  expect(await card.getByRole('combobox', { name: 'Ways to allow' }).count()).toBe(0)
  expect(await page.getByRole('button', { name: 'Allow once' }).count()).toBe(1)
  await allow.click()
  await body.getByText('docs · find', { exact: true }).waitFor()
  await shoot(page, '24-call-260')
  expect(await caution.innerText()).toBe('The arguments of this call of docs · find are not shown')
  await expect.poll(() => shownWhole(caution)).toBe(true)
  await allow.click()
  await body.getByText('ls \u05D0\u05D1', { exact: true }).waitFor()
  // Hebrew letters stand in the order they are written: in the command, in the path and in the warning.
  const directory = card.locator('[data-approval-location]')
  for (const part of [command, directory.getByText('/\u05D0\u05D1'), caution]) {
    const [first = 0, second = 0] = await part.evaluate((element) => {
      const text = element.firstChild!
      const start = text.textContent!.indexOf('\u05D0')
      return [start, start + 1].map((at) => {
        const letter = document.createRange()
        letter.setStart(text, at)
        letter.setEnd(text, at + 1)
        return letter.getBoundingClientRect().left
      })
    })
    expect(first).toBeLessThan(second)
  }
  await shoot(page, '25-other-command-260')
  expect(await caution.innerText()).toBe('The command shown is not the one that would run, so it cannot be allowed\nWhat would run: /tmp/bash -c \u05D0\u05D1')
  expect(await allow.count()).toBe(0)
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('All were decided.').waitFor()
  await settled()
})

it('shows what would be written before a file is changed', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('overwrite the note')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const changes = card.locator('[data-approval-changes]')
  // A line starts with its mark, which is part of its text.
  const line = (number: number) => changes.getByText(new RegExp(`^\\+line ${String(number)} of the new note$`, 'u'))
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await shoot(page, `21-write-${String(size.width)}`)
    const parts = [changes, card.locator('[data-approval-location]').getByText('/note.txt'), card.getByRole('button', { name: 'Reject' }), allow]
    for (const part of parts) await expect.poll(() => shownWhole(part)).toBe(true)
    await expect.poll(() => shownWhole(line(1))).toBe(true)
    await changes.evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => shownWhole(line(60))).toBe(true)
    await changes.evaluate((element) => { element.scrollTop = 0 })
  }
  await allow.click()
  await card.getByText('The note is replaced.').waitFor()
  await settled()
})

it('sends the first message once when Enter is pressed again before the agent has started', async () => {
  const { page, card, say, settled } = await agentDraft({ slow: 1500 })
  await say('edit the note')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  expect(await card.getByText('edit the note', { exact: true }).count()).toBe(1)
  expect(await card.getByText('The note now says card.').count()).toBe(1)
})

it('settles a message whose delivery is unclear: sent again once, or handed back after the Host was away', async () => {
  const store = join(mkdtempSync(join(tmpdir(), 'agent-window-')), 'conversation.json')
  const { page, card, say, settled, stopHost, startHost } = await agentDraft({ store })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await say('vanish once')
  const again = card.getByRole('button', { name: 'Send again' })
  await again.waitFor()
  await shoot(page, '22-unclear')
  await again.click()
  await expect.poll(() => card.getByText('The note now says card.').count()).toBe(2)
  await settled()
  await again.waitFor({ state: 'hidden' })
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
  expect(await card.getByText('vanish once', { exact: true }).count()).toBe(1)

  await say('vanish for good')
  await again.waitFor()
  await expect.poll(() => again.isEnabled()).toBe(true)
  // The user went on writing; what comes back must not replace that.
  await card.locator(editor).click()
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Backspace')
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
  await card.locator(editor).click()
  await page.keyboard.insertText('edit the note once more')
  await expect.poll(() => card.locator(editor).textContent()).toBe('edit the note once more')
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: 30_000 }).toBe('offline')
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: 30_000 }).not.toBe('offline')
  const putBack = card.getByRole('button', { name: 'Put it back' })
  await putBack.waitFor()
  await shoot(page, '23-lost')
  await card.locator(editor).click()
  await page.keyboard.press('Enter')
  await card.locator('[data-chat-flow]').getByText('edit the note once more', { exact: true }).waitFor()
  await expect.poll(() => card.getByText('The note now says card.').count()).toBe(3)
  await settled()
  // An empty composer takes the lost message back by itself.
  await expect.poll(() => card.locator(editor).textContent()).toBe('vanish for good')
  await putBack.waitFor({ state: 'hidden' })
  expect(await card.getByText('vanish for good', { exact: true }).count()).toBe(1)
  await shoot(page, '24-returned')
})

it('goes on with another model, strength and mode, and says how full the context is', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-model-picker]').click()
  await card.getByRole('menuitemradio', { name: 'Large' }).click()
  await card.getByRole('menuitemradio', { name: 'High' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Large')
  await card.locator('[data-mode]').click()
  await card.getByText('Still asks before other commands').waitFor()
  await card.getByRole('menuitem', { name: 'Don’t ask inside the workspace' }).click()
  await expect.poll(() => card.locator('[data-mode]').innerText()).toContain('Don’t ask inside the workspace')
  await shoot(page, '30-settings')
  await page.reload()
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toMatch(/Large/u)
})

it('says how full the context is, what the conversation has cost and what is left of the account', async () => {
  const { page, card, say, settled } = await agentDraft({ limited: true })
  expect(await card.locator('[data-context-ring]').count()).toBe(0)
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  const ring = card.locator('[data-context-ring]')
  await expect.poll(() => ring.getAttribute('data-context-ring')).toBe('normal')
  const panel = card.locator('[data-context-panel]')
  const steps = [{ tokens: 130_000, level: 'normal' }, { tokens: 150_000, level: 'filling' }, { tokens: 190_000, level: 'full' }]
  for (const [index, { tokens, level }] of steps.entries()) {
    await say(`fill ${String(tokens)}`)
    await expect.poll(() => ring.getAttribute('aria-label')).toContain(`${String(tokens / 2000)}%`)
    expect(await ring.getAttribute('data-context-ring')).toBe(level)
    await settled()
    const size = cardSizes[index - 1]
    if (size !== undefined) await resizeCard(page, card, size)
    await ring.click()
    await panel.getByText(`· ${String(tokens / 2000)}%`, { exact: false }).waitFor()
    await panel.getByText('$1.84').waitFor()
    await panel.getByText('Week').waitFor()
    await shoot(page, `35-context-${level}`)
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
  }
})

it('starts as a definition of the user, with models to fall back on and the agent\'s own switches, and shows them after', async () => {
  const { page, card, say, settled } = await agentDraft({ tunable: true })
  const panel = card.getByRole('dialog', { name: 'Advanced' })
  // A small card shows the whole width of the panel, wherever its button is.
  const isInCard = async () => {
    // Measure on resize delivery, after useRoomInCard's earlier observer places the resized panel before paint.
    const box = await panel.evaluate(element => new Promise<Pick<DOMRect, 'x' | 'y' | 'width'>>((resolve) => {
      const observer = new ResizeObserver(() => {
        observer.disconnect()
        const { x, y, width } = element.getBoundingClientRect()
        resolve({ x, y, width })
      })
      observer.observe(element)
    }))
    const shown = await card.boundingBox()
    assert.ok(box && shown)
    expect(box.x).toBeGreaterThanOrEqual(shown.x)
    expect(box.x + box.width).toBeLessThanOrEqual(shown.x + shown.width)
    expect(box.y).toBeGreaterThanOrEqual(shown.y)
  }
  await card.locator('[data-model-picker]').click()
  await card.locator('[data-agent-switches]').click()
  // Told of before one is chosen: any conversation can hand work to it.
  await panel.getByText('reviewer may act without asking you when given work').waitFor()
  await panel.getByRole('combobox', { name: 'Start as' }).selectOption('reviewer')
  await panel.getByText('Its file asks for “Full access”').waitFor()
  await shoot(page, '84-draft-switches')
  await isInCard()
  await panel.getByRole('checkbox', { name: 'Large' }).check()
  const quick = panel.getByRole('switch', { name: 'Fast mode' })
  await quick.click()
  await expect.poll(() => quick.getAttribute('aria-checked')).toBe('true')
  await panel.getByRole('combobox', { name: 'Tone' }).selectOption('warm')
  const unknown = panel.getByRole('alertdialog', { name: 'Tone' })
  await unknown.getByText('may let the agent do more').waitFor()
  expect(await panel.getByRole('combobox', { name: 'Tone' }).inputValue()).toBe('plain')
  await unknown.scrollIntoViewIfNeeded()
  await shoot(page, '85-unknown-switch')
  await isInCard()
  await unknown.getByRole('button', { name: 'Change it' }).click()
  await expect.poll(() => panel.getByRole('combobox', { name: 'Tone' }).inputValue()).toBe('warm')
  await page.keyboard.press('Escape')
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await card.locator('[data-model-picker]').click()
  await card.locator('[data-agent-switches]').click()
  await panel.getByText('Started as').waitFor()
  await panel.getByText('reviewer', { exact: true }).waitFor()
  expect(await panel.getByRole('checkbox', { name: 'Large' }).isDisabled()).toBe(true)
  await expect.poll(() => quick.getAttribute('aria-checked')).toBe('true')
  const tone = panel.getByRole('combobox', { name: 'Tone' })
  await expect.poll(() => tone.inputValue()).toBe('warm')
  await tone.selectOption('plain')
  await panel.getByRole('button', { name: 'Change it' }).click()
  await expect.poll(() => tone.inputValue()).toBe('plain')
  await isInCard()
  await shoot(page, '81-switches')
  await page.reload()
  await card.locator('[data-model-picker]').click()
  await card.locator('[data-agent-switches]').click()
  await expect.poll(() => quick.getAttribute('aria-checked')).toBe('true')
  await expect.poll(() => tone.inputValue()).toBe('plain')
})

it('keeps an explicitly restricted mode when a running conversation changes connection', async () => {
  const { page, card, say, settled } = await agentDraft({ connected: true, fullDefault: true })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  const mode = card.locator('[data-mode]')
  await expect.poll(() => mode.getAttribute('aria-label')).toContain('Full access')
  await mode.click()
  await card.getByRole('menuitem', { name: 'Always ask' }).click()
  await expect.poll(() => mode.getAttribute('aria-label')).toContain('Always ask')
  await page.keyboard.press('Meta+Shift+Enter')
  const picker = card.locator('[data-model-picker]')
  await picker.click()
  await card.getByRole('menuitemradio', { name: 'Relay' }).click()
  await card.getByRole('menuitemradio', { name: 'Far' }).click()
  await expect.poll(() => picker.getAttribute('title')).toContain('Relay')
  await expect.poll(() => mode.getAttribute('aria-label')).toContain('Always ask')
  await page.keyboard.press('Escape')
  await say('edit the note again')
  await expect.poll(() => card.getByText('The note now says card.').count()).toBe(2)
  await settled()
  await expect.poll(() => mode.getAttribute('aria-label')).toContain('Always ask')
  await shoot(page, 'supplier-permission')
})

it('goes on over another connection of the agent, on its own model', async () => {
  const { page, card, say, settled } = await agentDraft({ connected: true })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await card.locator('[data-model-picker]').click()
  expect(await card.getByRole('menuitemradio', { name: 'Official' }).getAttribute('aria-checked')).toBe('true')
  await card.getByRole('menuitemradio', { name: 'Relay' }).click()
  await card.getByText('The whole conversation so far goes to Relay').waitFor()
  await shoot(page, '40-other-connection-440')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-model-picker]').click()
  expect(await card.getByRole('menuitemradio', { name: 'Official' }).getAttribute('aria-checked')).toBe('true')
  await card.getByRole('menuitemradio', { name: 'Relay' }).click()
  await card.getByText('The whole conversation so far goes to Relay').waitFor()
  await shoot(page, '40-other-connection')
  await card.getByRole('menuitemradio', { name: 'Far' }).click()
  await expect.poll(() => card.locator('[data-model-picker]').getAttribute('title')).toContain('Relay')
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Far')
  await shoot(page, '40-connection')
})

it('starts every new conversation on the connection set as the default, also after another was used', async () => {
  const { page, card, say } = await agentDraft({ standard: true })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  const { second: next } = await addSecondCard(page)
  await next.locator('[data-model-picker]').click()
  await next.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await expect.poll(() => next.getByRole('menuitemradio', { name: /Relay/u }).getAttribute('aria-checked')).toBe('true')
  await shoot(page, '41-default-connection-menu')
  expect((await next.locator('[data-list=supplier]').innerText()).split('\n')).toEqual(['Official', 'Relay', 'Default'])
  await next.getByRole('menuitemradio', { name: 'Far' }).click()
  await page.keyboard.press('Escape')
  const chosen = next.locator('[data-model-picker]')
  await expect.poll(() => chosen.getAttribute('title')).toContain('Relay')
  await expect.poll(() => chosen.locator('[data-column=model]').getAttribute('data-failed')).toBe('false')
  await shoot(page, '41-default-connection')
})

it('lets every one of many models be reached and chosen in a small card, before and after the start', async () => {
  const { page, card, say, settled } = await agentDraft({ models: 12 })
  const choose = async (name: string, shot: string) => {
    await card.locator('[data-model-picker]').click()
    const row = card.getByRole('menuitemradio', { name, exact: true })
    await row.scrollIntoViewIfNeeded()
    await shoot(page, shot)
    await expect.poll(() => shownWhole(row)).toBe(true)
    await row.click()
    await page.keyboard.press('Escape')
    await expect.poll(() => card.locator('[data-column=model]').innerText()).toBe(name)
  }
  await choose('More 12', '42-models-draft-440')
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  for (const [index, size] of cardSizes.entries()) {
    await resizeCard(page, card, size)
    await choose(`More ${String(11 - index)}`, `43-models-${String(size.width)}`)
  }
  await resizeCard(page, card, { width: 440, height: 360 })
  await card.locator('[data-model-picker]').click()
  expect(await card.getByRole('menu').locator('input').count()).toBe(0)
  await card.getByRole('menuitemradio', { name: 'More 7', exact: true }).scrollIntoViewIfNeeded()
  await shoot(page, '44-models-found')
  await card.getByRole('menuitemradio', { name: 'More 7', exact: true }).click()
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toBe('More 7')
})

async function pasteImages(card: Locator, pixels: Buffer, count: number) {
  await card.locator(editor).click()
  await card.locator(editor).evaluate((element, { data, copies }) => {
    const transfer = new DataTransfer()
    const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
    for (let copy = 0; copy < copies; copy += 1) transfer.items.add(new File([bytes], `pasted-${String(copy)}.png`, { type: 'image/png' }))
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
  }, { data: pixels.toString('base64'), copies: count })
}

async function pickImage(page: Page, card: Locator, home: string, pixels: Buffer) {
  const path = join(home, 'first.png')
  writeFileSync(path, pixels)
  const native = vi.fn()
  page.on('filechooser', native)
  await card.getByRole('button', { name: 'Attach' }).click()
  await card.getByRole('menuitem', { name: /image/iu }).click()
  const picker = page.locator('[data-oa-file-picker]')
  const search = picker.locator('label input')
  await search.fill(path)
  await search.press('Enter')
  await picker.locator('[data-oa-picker-target]').getByText('first.png', { exact: false }).waitFor()
  await picker.locator('[data-oa-picker-confirm]').click()
  await picker.waitFor({ state: 'detached' })
  page.off('filechooser', native)
  expect(native).not.toHaveBeenCalled()
}

it('sends pasted and picked images, shows them again after a reload, and has them wait in the queue', async () => {
  const { page, sandbox, card, say, settled } = await agentDraft()
  const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 360, height: 120 } })
  await pickImage(page, card, sandbox.home, pixels)
  await card.getByRole('button', { name: /remove.*first\.png/iu }).waitFor()
  await shoot(page, '50-image-draft')
  await say('look at it')
  await card.getByText('It came with image-1.png.').waitFor()
  await settled()
  const shown = card.getByRole('img', { name: 'image-1.png' })
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  await page.reload()
  await expect.poll(() => shown.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
  await expect.poll(async () => Math.round((await shown.locator('..').boundingBox())?.width ?? 0)).toBe(240)
  await shown.scrollIntoViewIfNeeded()
  await shoot(page, '51-image-shown')

  // More than the agent takes is refused at once, by its own limit.
  await pasteImages(card, pixels, 3)
  await shoot(page, '49-too-many')
  await card.getByText(/2 images/u).waitFor()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  // Answered by the message that was sent, long before the time to read it is over.
  expect(await card.getByText(/2 images/u).count()).toBe(0)
  await pasteImages(card, pixels, 1)
  await card.getByRole('button', { name: /remove.*pasted-0\.png/iu }).waitFor()
  await page.keyboard.insertText('look later')
  await page.keyboard.press('Control+Enter')
  const dock = card.locator('[data-queue-dock]')
  await dock.getByText('look later').waitFor()
  await dock.locator('img').waitFor()
  await shoot(page, '52-image-queued')
  // Changed in the composer, with its image, and last in the queue again.
  await dock.getByRole('button', { name: 'Edit queued message' }).click()
  await card.getByRole('button', { name: /remove.*(?:image|picture)/iu }).waitFor()
  await dock.waitFor({ state: 'hidden' })
  await shoot(page, '52-image-taken-back')
  await page.keyboard.insertText(' and closer')
  await page.keyboard.press('Control+Enter')
  await dock.getByText('look later and closer').waitFor()
  await dock.locator('img').waitFor()
  await card.getByText('↩ Steer · ⌘↩ Queue · Esc Stop').waitFor({ state: 'attached' })
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await card.locator('[data-agent-dock]').getByRole('button', { name: 'Send now' }).click()
  await card.getByText(/It came with image-\d\.png\./u).last().waitFor()
  await settled()
  await shoot(page, '53-image-after-queue')
  // An image alone is a message.
  await pasteImages(card, pixels, 1)
  await card.getByRole('button', { name: /remove.*pasted-0\.png/iu }).waitFor()
  await page.keyboard.press('Enter')
  await expect.poll(() => card.getByRole('img', { name: /^image-/u }).count()).toBeGreaterThanOrEqual(2)
  await settled()
})

async function openWorkspaceFiles(fileCount: number, extra: object = {}) {
  const { card, page, say, settled } = await agentDraft({ fileCount, ...extra })
  await resizeCard(page, card, { width: 740, height: 760 })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await card.locator('[data-oa-pill=workspace]').click()
  const list = card.locator('[data-workspace-files]')
  const rows = list.locator('[data-changed-files]')
  const file = (index: number) => list.getByRole('button', { name: `View changes to note-${String(index)}.txt`, exact: true })
  await file(0).waitFor()
  return { page, card, list, rows, file }
}

it('keeps an expanded workspace diff through task updates, turn ends, changed totals and a failed refresh', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'workspace-reads-'))
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }) })
  const readLog = join(folder, 'count')
  const { page, card, list, file } = await openWorkspaceFiles(30, { readLog, failRead: 4 })
  const other = await openAnotherWindow(page, { width: 1280, height: 900 })
  const send = async (text: string) => {
    await other.locator(cards).locator(editor).click()
    await other.keyboard.insertText(text)
    await other.keyboard.press('Enter')
  }
  await list.evaluate((node) => { node.scrollTop = 550 })
  await file(10).click()
  await list.getByText(/Revision 1/u).waitFor()
  const top = await list.evaluate(node => node.scrollTop)
  const panel = card.locator('[data-oa-pill-panel=workspace]')
  const monitor = await panel.evaluateHandle((node) => {
    const original = node.querySelector('[data-changes-below]')
    const failures: string[] = []
    const observer = new MutationObserver(() => {
      if (!original?.isConnected || node.textContent?.includes('Loading…')) failures.push('lost the open diff')
    })
    observer.observe(node, { childList: true, subtree: true })
    return { observer, failures }
  })
  await send('workspace')
  await card.getByText('A background command started.').waitFor()
  expect(readFileSync(readLog, 'utf8')).toBe('1')
  await other.keyboard.press('Escape')
  await list.getByText(/Revision 2/u).waitFor()
  await send('modify')
  await list.getByText(/Revision 3/u).waitFor()
  await card.getByText('Another line was added.').waitFor()
  await other.keyboard.press('Escape')
  await panel.getByRole('alert').filter({ hasText: /Refresh failed/u }).waitFor()
  expect(await list.innerText()).toContain('Revision 3')
  expect(await file(10).getAttribute('aria-expanded')).toBe('true')
  expect(await list.evaluate(node => node.scrollTop)).toBe(top)
  expect(await monitor.evaluate(({ observer, failures }) => { observer.disconnect(); return failures })).toEqual([])
  await monitor.dispose()
})

it('renders only the visible workspace rows and measures an expanded file among a thousand', async () => {
  const { list, rows, file } = await openWorkspaceFiles(1000)
  const bottom = async () => {
    await list.evaluate((node) => { node.scrollTop = node.scrollHeight })
    await file(999).waitFor()
    await expect.poll(() => shownWhole(list.locator('[data-index="999"]'))).toBe(true)
  }
  expect(await rows.count()).toBeLessThan(20)
  await bottom()
  await list.evaluate((node) => {
    node.style.setProperty('--oa-shell-font-delta', '3px')
    node.scrollTop = 0
  })
  await file(1).click()
  await file(0).click()
  await list.getByText(/Revision 1/u).first().waitFor()
  await expect.poll(() => rows.first().evaluate((row) => {
    const next = row.parentElement?.nextElementSibling
    return next !== null && next !== undefined && next.getBoundingClientRect().top >= row.getBoundingClientRect().bottom
  })).toBe(true)
  await bottom()
  expect(await rows.count()).toBeLessThan(20)
  expect(await file(0).count()).toBe(0)
  await list.evaluate((node) => { node.scrollTop = 0 })
  await list.getByText(/Revision 1/u).first().waitFor()
  expect(await file(0).getAttribute('aria-expanded')).toBe('true')
})

it('shows what runs beside the conversation as pills, opens a subagent to look at, stops it and puts it away', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('delegate it')
  await card.getByText('Two things go on beside this.').waitFor()
  await settled()
  // The step that started it leads to it as well, folded away with the work of the turn.
  await card.getByText(/^Completed in/u).last().click()
  const call = card.locator('[data-oa-task-call]')
  await card.getByText('Coordinated subagents').click()
  await call.getByText('Find the notes').waitFor()
  await call.scrollIntoViewIfNeeded()
  await shoot(page, '54-task-call')
  const pills = card.locator('[data-oa-pills]')
  const agents = pills.locator('[data-oa-pill=agents]')
  const scripts = pills.locator('[data-oa-pill=scripts]')
  expect(await agents.innerText()).toBe('1 subagents running')
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await agents.click()
    const panel = pills.locator('[data-oa-pill-panel=agents]')
    await expect.poll(() => shownWhole(panel)).toBe(true)
    await shoot(page, `55-agents-${String(size.width)}`)
    // In the smallest card the panel lies over the pills, so it is closed before the next one is pressed.
    await page.keyboard.press('Escape')
    await panel.waitFor({ state: 'hidden' })
    await scripts.click()
    await expect.poll(() => shownWhole(pills.locator('[data-oa-pill-panel=scripts]'))).toBe(true)
    await shoot(page, `55-scripts-${String(size.width)}`)
    await page.keyboard.press('Escape')
    await pills.locator('[data-oa-pill-panel]').waitFor({ state: 'hidden' })
  }
  await resizeCard(page, card, { width: 440, height: 360 })
  await scripts.click()
  const command = pills.locator('[data-oa-task=command]')
  await command.getByText('npm run dev').waitFor()
  await command.hover()
  await command.getByRole('button', { name: 'Stop' }).click()
  await scripts.waitFor({ state: 'hidden' })
  await agents.click()
  const finder = pills.locator('[data-oa-task=subagent]')
  await finder.getByText('Explore · Haiku 5.5 · Medium · 66.5k tokens').waitFor()
  await finder.getByRole('button', { name: /^Find the notes/u }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The page keeps the cards in the order they were last used, not the order they were opened in.
  const child = page.locator(cards).filter({ has: page.locator('[data-oa-task-bar]') })
  await child.getByText('There are two notes.').waitFor()
  // What it was given goes across the conversation under a line that says who gave it, without a time or a copy button.
  const given = child.locator('[data-chat-flow-kind=user]')
  expect(await given.innerText()).toBe('Given by the main conversation\nFind the notes')
  const widthOf = (part: Locator) => part.evaluate(element => element.getBoundingClientRect().width)
  expect(await widthOf(given.locator('[data-message-bubble]'))).toBe(await widthOf(given.locator('[data-oa-task-brief]')))
  const bar = child.locator('[data-oa-task-bar]')
  await bar.getByText('Subagent, read only').waitFor()
  await bar.getByText('Running').waitFor()
  expect(await child.locator(editor).isVisible()).toBe(false)
  await shoot(page, '56-subagent')
  // It is not another conversation of the user's.
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByText('Scripted agent').waitFor()
  expect(await recent.getByText('Find the notes').count()).toBe(0)
  await page.keyboard.press('Escape')
  await bar.getByRole('button', { name: 'Stop' }).click()
  await bar.getByText('Stopped').waitFor()
  await page.reload()
  await child.getByText('There are two notes.').waitFor()
  const owner = page.locator(cards).filter({ hasNot: page.locator('[data-oa-task-bar]') })
  await owner.locator('[data-oa-pill=agents]').click()
  await owner.getByRole('button', { name: 'Clear finished subagents' }).click()
  await owner.locator('[data-oa-pills]').waitFor({ state: 'hidden' })
})

it('has room for every pill at once, and marks the agent at work by its own mark', async () => {
  const { page, card, say } = await agentDraft()
  await say('survey the tree')
  const pills = card.locator('[data-oa-pills]')
  await pills.locator('[data-oa-pill=goal]').waitFor()
  expect(await pills.locator('[data-oa-pill]').evaluateAll(all => all.map(pill => pill.getAttribute('data-oa-pill')))).toEqual(['goal', 'agents', 'scripts', 'todos'])
  expect(await pills.locator('[data-oa-pill=agents]').innerText()).toMatch(/2 subagents running\s*1 failed/u)
  await card.getByText('Add the tests failed: fixtures/tree-big.json was not found').waitFor()
  const running = card.locator('[data-chat-running]')
  await running.getByText(/^Working for/u).waitFor()
  expect(await running.locator('[data-oa-icon]').count()).toBe(1)
  for (const size of [{ width: 1000, height: 720 }, ...cardSizes]) {
    await resizeCard(page, card, size)
    await shoot(page, `59-all-${String(size.width)}`)
    for (const key of ['goal', 'agents', 'scripts', 'todos']) {
      await pills.locator(`[data-oa-pill=${key}]`).click()
      const panel = pills.locator(`[data-oa-pill-panel=${key}]`)
      await expect.poll(() => shownWhole(panel)).toBe(true)
      await shoot(page, `59-${key}-${String(size.width)}`)
      await page.keyboard.press('Escape')
      await panel.waitFor({ state: 'hidden' })
    }
  }
  // The key closed the panel alone: the turn goes on.
  await running.getByText(/^Working for/u).waitFor()
})

it('keeps the goal in a pill of its own beside the to-dos, and has it changed, paused and ended there', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  // What the turn used, as far as the agent tells: it gives no whole.
  const usage = card.getByRole('button', { name: 'Turn usage' })
  await usage.click()
  const used = page.getByRole('dialog', { name: 'Turn usage' })
  await used.waitFor()
  expect((await used.locator('dd').allInnerTexts()).map(figure => figure.split(' ')[0])).toEqual(['opus-5.6', '93%', '12.4K', '8.3K'])
  await shoot(page, '60-usage')
  await usage.click()
  await used.waitFor({ state: 'hidden' })
  const pills = card.locator('[data-oa-pills]')
  const todos = pills.locator('[data-oa-pill=todos]')
  expect(await todos.innerText()).toBe('To-dos 1/2')
  await todos.click()
  const list = pills.locator('[data-oa-pill-panel=todos]')
  await list.getByText('Change it').waitFor()
  expect(await list.locator('[data-status=completed]').innerText()).toBe('Read the note')
  await shoot(page, '57-todos')
  await say('/goal every note says card')
  const goal = pills.locator('[data-oa-pill=goal]')
  await goal.getByText('every note says card').waitFor()
  await goal.click()
  const panel = pills.locator('[data-oa-pill-panel=goal]')
  await panel.getByText('Ongoing goal').waitFor()
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await expect.poll(() => shownWhole(panel)).toBe(true)
    await shoot(page, `58-goal-${String(size.width)}`)
  }
  await panel.getByRole('button', { name: 'Pause goal' }).click()
  await panel.getByText('Paused goal').waitFor()
  await goal.getByText('Paused').waitFor()
  await panel.getByRole('button', { name: 'Edit goal' }).click()
  await expect.poll(() => card.locator(editor).innerText()).toBe('/goal every note says card')
  await page.keyboard.press('End')
  await page.keyboard.insertText(' twice')
  await page.keyboard.press('Enter')
  await goal.getByText('every note says card twice').waitFor()
  await goal.click()
  await panel.getByText('Ongoing goal').waitFor()
  await panel.getByRole('button', { name: 'Clear goal' }).click()
  await goal.waitFor({ state: 'hidden' })
})

it('leaves the goal alone while an approval is open, which a command would refuse', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('/goal every note says card')
  await card.getByText('Understood.').waitFor()
  await settled()
  await say('write the note')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const goal = card.locator('[data-oa-pill=goal]')
  const panel = card.locator('[data-oa-pill-panel=goal]')
  const [pause, end] = [panel.getByRole('button', { name: 'Pause goal' }), panel.getByRole('button', { name: 'Clear goal' })]
  await goal.click()
  for (const button of [pause, end]) {
    expect(await button.getAttribute('aria-disabled')).toBe('true')
    // A press puts the hint away, so it is read first.
    await button.hover()
    const hint = page.getByText('Answer the request above first')
    await hint.waitFor()
    if (button === end) await shoot(page, '61-goal-held')
    // Playwright takes the button for disabled, and the user can press it all the same.
    await button.click({ force: true })
  }
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  // Nothing was sent: the approval still waits, and carries the command out once it is given.
  await allow.click()
  await card.locator('strong', { hasText: 'canvas' }).waitFor()
  await settled()
  await goal.click()
  await end.click()
  await goal.waitFor({ state: 'hidden' })
})

it('has a queued message take the place of a turn that waits for an approval, for who picked to queue', async () => {
  const { page, card, say, settled } = await agentDraft()
  await page.locator('[data-oa-bar="right"]').getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.locator('[data-shortcut-modal=settings]')
  await panel.locator('[data-oa-settings-row="page/chat"]').click()
  await panel.locator('[data-oa-settings-item="busyEnter"]').getByRole('button').last().click()
  await page.getByText('Sent after this turn').click()
  await panel.getByRole('button', { name: 'Back to Steer' }).waitFor()
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await say('hold on')
  await card.getByText('↩ Queue · ⌘↩ Interrupt · Esc Stop').waitFor({ state: 'attached' })
  await say('write the note')
  await card.locator('[data-queue-dock]').getByText('write the note').waitFor()
  await card.locator('[data-queue-dock]').getByRole('button', { name: 'Remove queued message' }).click()
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await settled()
  await say('write the note')
  await card.getByRole('button', { name: 'Allow once' }).waitFor()
  await card.getByText('↩ Interrupt · Esc Stop', { exact: true }).waitFor({ state: 'attached' })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  expect(await card.locator('[data-queue-dock]').count()).toBe(0)
  expect(await card.getByRole('button', { name: 'Allow once' }).count()).toBe(0)
})

it('stops a turn that waits for an approval or an answer with one Escape, and keeps what is written', async () => {
  const { page, card, say, settled } = await agentDraft()
  const requests = [
    ['write the note', card.getByRole('button', { name: 'Allow once' })],
    ['question', card.getByRole('heading', { name: 'Pick a color' })],
  ] as const
  let stops = 0
  for (const [words, request] of requests) {
    for (const draft of ['', 'half a thought']) {
      await say(words)
      await request.waitFor()
      await card.getByText('↩ Steer · ⌘↩ Queue · Esc Stop').waitFor({ state: 'attached' })
      await card.locator(editor).click()
      if (draft !== '') await page.keyboard.insertText(draft)
      await page.keyboard.press('Escape')
      await request.waitFor({ state: 'hidden' })
      await settled()
      stops += 1
      await expect.poll(() => card.getByText(/^You stopped it/u).count()).toBe(stops)
      expect((await card.locator(editor).innerText()).trim()).toBe(draft)
      await card.locator(editor).click()
      await page.keyboard.press('ControlOrMeta+a')
      await page.keyboard.press('Backspace')
    }
  }
  expect(await card.getByText(/The note is written|You picked|You left it open/u).count()).toBe(0)
}, 90_000)

it('gives Escape to what is open over a waiting turn first, and to the field of an answer', async () => {
  const { page, card, say, settled } = await agentDraft()
  const allow = card.getByRole('button', { name: 'Allow once' })
  await say('write the note')
  await allow.waitFor()
  const menu = card.getByRole('menuitem', { name: /file/iu })
  const picker = page.locator('[data-oa-file-picker]')
  const commands = card.getByRole('listbox')
  const layers = [
    [menu, async () => { await card.getByRole('button', { name: 'Attach' }).click() }],
    [picker, async () => {
      await card.getByRole('button', { name: 'Attach' }).click()
      await menu.click()
    }],
    [commands, async () => {
      await card.locator(editor).click()
      await page.keyboard.type('/')
    }],
  ] as const
  for (const [layer, open] of layers) {
    await open()
    await layer.first().waitFor()
    await page.keyboard.press('Escape')
    await layer.first().waitFor({ state: 'hidden' })
    expect(await allow.isVisible()).toBe(true)
  }
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await allow.waitFor({ state: 'hidden' })
  await settled()
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await say('question')
  const question = card.getByRole('heading', { name: 'Pick a color' })
  await question.waitFor()
  const field = card.locator('[data-composer-request] textarea').first()
  await field.click()
  await page.keyboard.insertText('Teal')
  await page.keyboard.press('Escape')
  await page.waitForTimeout(300)
  expect(await question.isVisible()).toBe(true)
  expect(await field.inputValue()).toBe('Teal')
  await card.getByRole('button', { name: 'Skip', exact: true }).focus()
  await page.keyboard.press('Escape')
  await question.waitFor({ state: 'hidden' })
  await settled()
}, 90_000)

it('tells of a turn that goes on in the mode before, and stops it where the one chosen asks about more', async () => {
  const { page, card, say, settled } = await agentDraft()
  const strip = card.locator('[data-agent-dock]')
  const choose = async (name: string) => {
    await card.locator('[data-mode]').click()
    await card.getByRole('menuitem', { name }).click()
    await expect.poll(() => card.locator('[data-mode]').getAttribute('aria-label')).toContain(name)
  }
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await choose('Don’t ask inside the workspace')
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await choose('Always ask')
  await strip.getByText('This turn goes on in the mode before').waitFor()
  // The lowest card has room for the composer only, whose own button stops the turn there.
  for (const { width } of cardSizes) {
    await resizeCard(page, card, { width, height: 360 })
    await shoot(page, `48-mode-waits-${String(width)}`)
    await expect.poll(() => shownWhole(strip.getByRole('button', { name: 'Stop this turn' }))).toBe(true)
  }
  await strip.getByRole('button', { name: 'Stop this turn' }).click()
  await strip.waitFor({ state: 'hidden' })
  await settled()
  await say('hold on')
  await expect.poll(() => card.getByText('Still working on it').count()).toBe(2)
  await choose('Don’t ask inside the workspace')
  // Asking about more than the one chosen, the turn needs no stopping, and the user is told once.
  await strip.getByRole('button', { name: 'Got it' }).click()
  await strip.waitFor({ state: 'hidden' })
})

it('queues a message while a turn runs, sends it along or takes it back, and sends the rest after the turn', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  const later = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Control+Enter')
    await card.locator('[data-queue-dock]').getByText(text).waitFor()
  }
  await later('first in line')
  await card.locator('[data-queue-dock]').getByRole('button', { name: 'Send now' }).click()
  await card.getByText('Taken along: first in line.').waitFor()
  await later('never mind')
  await card.getByRole('button', { name: /remove|delete|withdraw/iu }).first().click()
  await card.locator('[data-queue-dock]').waitFor({ state: 'hidden' })
  await later('edit the note')
  await shoot(page, '31-queue')
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  // Stopping the turn stops the queue as well, until the user lets it go on.
  const goOn = card.locator('[data-agent-dock]').getByRole('button', { name: 'Send now' })
  await goOn.waitFor()
  await shoot(page, '37-held')
  await goOn.click()
  await card.getByText('The note now says card.').waitFor()
  await settled()
  expect(await card.getByText('never mind').count()).toBe(0)
  expect(await card.getByText('edit the note', { exact: true }).count()).toBe(1)
  await say('compact now')
  await card.getByText('The conversation so far was compacted').waitFor()
  await card.getByText('120K → 18K tokens').waitFor()
  await settled()
  await card.getByText('See what was kept').click()
  await card.getByText('The note says card.', { exact: true }).waitFor()
  await shoot(page, '32-compacted')
})

it('keeps what waits in its order, changes a message in the composer and sends one with the ones ahead of it', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  const dock = card.locator('[data-queue-dock]')
  for (const text of ['first one', 'second one', 'third one']) {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Control+Enter')
    await expect.poll(async () => (await card.locator(editor).innerText()).trim()).toBe('')
  }
  await dock.getByRole('button', { name: '3 queued messages' }).click()
  const rows = dock.locator('[data-queue-row]')
  const order = () => rows.allInnerTexts()
  await shoot(page, '60-queue')
  // What is being written makes way for the message, as in Paseo.
  await card.locator(editor).click()
  await page.keyboard.insertText('half a thought')
  await rows.nth(1).getByRole('button', { name: 'Edit queued message' }).click()
  await expect.poll(order).toEqual(['first one', 'third one'])
  await expect.poll(() => card.locator(editor).innerText()).toBe('second one')
  await shoot(page, '62-queue-taken-back')
  await page.keyboard.insertText(', changed')
  await page.keyboard.press('Control+Enter')
  await expect.poll(order).toEqual(['first one', 'third one', 'second one, changed'])
  // The window goes and comes back: what waits is the Host's.
  await page.reload()
  await dock.getByRole('button', { name: '3 queued messages' }).click()
  await expect.poll(order).toEqual(['first one', 'third one', 'second one, changed'])
  // The second one takes the first along, and the last goes on waiting.
  await rows.nth(1).getByRole('button', { name: 'Send now' }).click()
  await card.getByText('Taken along: third one.').waitFor()
  await expect.poll(order).toEqual(['second one, changed'])
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await card.getByText('Stopped. The queued messages are waiting').waitFor()
  await shoot(page, '63-queue-held')
  await card.locator('[data-agent-dock]').getByRole('button', { name: 'Send now' }).click()
  await dock.waitFor({ state: 'hidden' })
  await settled()
  const said = await card.getByText(/^(?:first one|third one|second one, changed)$/u).allInnerTexts()
  expect(said).toEqual(['first one', 'third one', 'second one, changed'])
})

it('lists the files a turn changed below its answer, and shows what changed in each', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('rework the tree')
  await card.getByText('The tree can be searched now.').waitFor()
  await settled()
  const changed = card.locator('[data-changed-files]')
  await changed.getByText('Edited 6 files').waitFor()
  expect(await changed.locator('li').allInnerTexts()).toEqual(['README.md\n+3\n-0', 'src/filter.ts\n+3\n-2', 'src/index.ts\n+6\n-1', 'src/keys.ts\n+3\n-1'])
  await changed.scrollIntoViewIfNeeded()
  await shoot(page, '70-changed-files')
  await changed.getByRole('button', { name: 'View changes to src/filter.ts' }).click()
  const below = changed.locator('[data-changes-below]')
  await below.getByText('const isShown = matches(name)').waitFor()
  await below.scrollIntoViewIfNeeded()
  await shoot(page, '71-changed-file-below')
  await changed.getByRole('button', { name: 'View changes to src/filter.ts' }).click()
  await below.waitFor({ state: 'hidden' })
  await page.reload()
  await changed.getByText('Edited 6 files').waitFor()
})

it('cuts a long message short, and finds words in the whole conversation with ⌘F', async () => {
  const { page, card, say, settled } = await agentDraft()
  const wishes = Array.from({ length: 14 }, (_, index) => `${String(index + 1)}. 第 ${String(index + 1)} 个要求`)
  await say(['explain 给目录树加个搜索', ...wishes, '最后做过滤'].join('\n'))
  await card.getByRole('heading', { name: '做了什么' }).waitFor()
  await settled()
  await card.getByRole('button', { name: 'Show all' }).waitFor()
  // A block that was written before the reader's eyes stays open until they fold it.
  await card.locator('[data-code-block-content]').getByRole('button', { name: 'Collapse' }).click()
  await card.locator(editor).click()
  await page.keyboard.press(findKey)
  const bar = card.locator('[data-oa-chat-find]')
  const count = () => bar.locator('output').innerText()
  await bar.getByRole('textbox').waitFor()
  await card.locator('[data-oa-chat-find-room]').waitFor()
  await page.keyboard.insertText('过滤')
  await expect.poll(count).toBe('1 / 4')
  // The marks are painted, not only counted.
  expect(await card.locator('[data-chat-flow]').first().evaluate((flow) => {
    const [first] = CSS.highlights.get('oa-chat-find-current') ?? []
    const place = first?.startContainer.parentElement
    return place && flow.contains(place) ? getComputedStyle(place, '::highlight(oa-chat-find-current)').backgroundColor : undefined
  })).toBe('rgb(209, 154, 102)')
  // The first stands below the cut of the long message, which opens for it.
  await card.getByRole('button', { name: 'Show less' }).waitFor()
  await page.keyboard.press('Shift+Enter')
  await expect.poll(count).toBe('4 / 4')
  // In the folded middle of the code, which opens for it.
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText('line15')
  await expect.poll(count).toBe('1 / 1')
  await expect.poll(() => shownWhole(card.locator('[data-code-block-content] .line', { hasText: 'line15' }))).toBe(true)
  // Between the bar and the control over the input, not under either.
  const lineBox = await card.locator('[data-code-block-content] .line', { hasText: 'line15' }).boundingBox()
  const barBox = await bar.boundingBox()
  const endBox = await card.getByRole('button', { name: 'Back to bottom' }).boundingBox()
  const inputBox = await card.locator('[data-composer-seat] [data-composer-card]').boundingBox()
  assert.ok(lineBox && barBox && endBox && inputBox)
  // Close to the input: a small card has little room for text.
  expect(inputBox.y - endBox.y).toBeLessThanOrEqual(36)
  expect(inputBox.y - endBox.y - endBox.height).toBeGreaterThan(3)
  expect(lineBox.y).toBeGreaterThan(barBox.y + barBox.height)
  expect(lineBox.y + lineBox.height).toBeLessThan(endBox.y)
  // Opening colors the code anew; the mark is on the new text.
  await expect.poll(() => page.evaluate(() => {
    const [mark] = CSS.highlights.get('oa-chat-find-current') ?? []
    const token = mark?.startContainer.parentElement
    return token?.isConnected === true && token.matches('.line span') && token.textContent.includes('line15')
  })).toBe(true)
  await shoot(page, '85-find-in-folded-code')
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText('拼音')
  await expect.poll(count).toBe('None')
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
  // Cut short again, the message leaves its button where the reader pressed it.
  const less = card.getByRole('button', { name: 'Show less' })
  await less.evaluate((button) => { button.scrollIntoView({ block: 'center' }) })
  const pressed = await less.boundingBox()
  await less.click()
  await expect.poll(async () => (await card.getByRole('button', { name: 'Show all' }).boundingBox())?.y).toBeCloseTo(pressed?.y ?? 0, 0)
  await page.keyboard.insertText('typed again')
  await expect.poll(async () => (await card.locator(editor).innerText()).trim()).toBe('typed again')
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Backspace')
  if (shots !== undefined) await shootInChinese(page, await card.getAttribute('data-oa-card') ?? '')
})

it.each(['/con', '/context', '/review'])('fills %s from the menu and sends the finished line once', async (prefix) => {
  const folder = mkdtempSync(join(tmpdir(), 'agent-command-'))
  onTestFinished(() => { rmSync(folder, { recursive: true, force: true }) })
  const received = join(folder, 'received')
  writeFileSync(received, '')
  const { page, card, settled } = await agentDraft({ received })
  const command = prefix === '/review' ? 'review' : 'context'
  await card.locator(editor).click()
  await page.keyboard.type(prefix)
  await page.getByRole('option', { name: new RegExp(command, 'u') }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.getByRole('option').first().waitFor({ state: 'detached' })
  expect(readFileSync(received, 'utf8')).toBe('')
  await page.keyboard.insertText('the next change')
  await page.keyboard.press('Enter')
  await card.locator('[data-chat-flow]').getByText(`/${command} the next change`, { exact: true }).waitFor()
  await settled()
  const line = JSON.stringify([{ type: 'text', text: `/${command} the next change` }])
  await expect.poll(() => readFileSync(received, 'utf8').trim()).toBe(line)
})

it('offers the commands of the agent before and after the start, and carries out the ones that are ours', async () => {
  const { page, card, say, settled } = await agentDraft({ misconfigured: true, keyless: true })
  await card.getByText('A settings file is wrong, so its settings do not apply').waitFor()
  await shoot(page, '38-settings-problem')
  await card.getByRole('button', { name: 'Got it' }).click()
  await card.locator(editor).click()
  await page.keyboard.type('/')
  const row = (name: string) => page.getByRole('option', { name: new RegExp(name, 'u') }).first()
  await page.getByRole('option', { name: /context/u }).first().waitFor()
  await row('Ask the agent about models').waitFor()
  await shoot(page, '33-commands')
  // What nobody carries out is not offered, nor what only the Host's own agent understands.
  expect(await page.getByRole('option', { name: /dsh-doc/u }).count()).toBe(0)
  expect(await row('export').count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await card.locator(editor).click()
  await page.keyboard.type('/con')
  await page.getByRole('option', { name: /context/u }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await card.getByText('12% of the context is used').waitFor()
  await settled()
  await card.getByText('The key of MCP server tickets is gone').waitFor()
  await shoot(page, '46-key-missing')
  await card.getByRole('button', { name: 'Got it' }).click()
  const chinese = await openAnotherWindow(page, { width: 1440, height: 900 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  await chinese.locator(cards).locator(editor).click()
  await chinese.keyboard.type('/')
  await chinese.getByRole('option', { name: /先做计划/u }).waitFor()
  // The agent's own words stay as they are.
  await chinese.getByRole('option', { name: /Show what fills the context/u }).waitFor()
  await shoot(chinese, '33-commands-zh')
  await chinese.keyboard.press('Escape')
  await chinese.keyboard.press('Backspace')
  await chinese.context().close()
  await say('/model large')
  await card.locator('[data-chat-flow]').getByText('/model large', { exact: true }).waitFor()
  await settled()
  expect(await card.locator('[data-column=model]').innerText()).toContain('Small')
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
  await card.locator('[data-model-picker]').click()
  await card.getByRole('menuitemradio', { name: 'Large' }).click()
  await page.keyboard.press('Escape')
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Large')
  await say('/plan')
  await page.keyboard.press('Meta+Shift+Enter')
  const planning = card.locator('[data-planning]')
  await expect.poll(() => planning.innerText()).toBe('Plan')
  // The mode chosen stays in sight beside it.
  await expect.poll(() => card.locator('[data-mode]').innerText()).toContain('Always ask')
  await page.keyboard.press('Meta+Shift+Enter')
  for (const width of [440, 360, 300, 260]) {
    await resizeCard(page, card, { width, height: 180 })
    await expect.poll(() => crowdedIn(card)).toEqual([])
    await shoot(page, `47-planning-${String(width)}`)
  }
  const ring = card.locator('[data-context-ring]')
  expect(await ring.isVisible()).toBe(false)
  await planning.click()
  await planning.waitFor({ state: 'detached' })
  await ring.waitFor()
  await expect.poll(() => crowdedIn(card)).toEqual([])
  await say('/new')
  await card.getByText('12% of the context is used').waitFor({ state: 'detached' })
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Large')
})

/** The controls of the composer's toolbar that lie over the one before them or beyond the composer. */
function crowdedIn(card: Parameters<typeof resizeCard>[1]): Promise<string[]> {
  return card.locator('[data-oa-composer]').evaluate((composer) => {
    const send = composer.querySelector('[data-action]')
    const toolbar = send?.parentElement
    if (!toolbar) return ['no toolbar']
    const shown = [...toolbar.querySelectorAll('button')].filter(button => button.offsetWidth > 0)
    const edge = toolbar.getBoundingClientRect().right
    return shown.flatMap((button, index) => {
      const { left, right } = button.getBoundingClientRect()
      const before = shown[index - 1]?.getBoundingClientRect().right ?? 0
      return left < before - 0.5 || right > edge ? [`${button.ariaLabel ?? button.textContent}: ${String(left - before)}`] : []
    })
  })
}

it('makes the scope of MCP approval explicit and takes a separate form only once', async () => {
  const { card, say, settled } = await agentDraft()
  const choices = card.getByRole('combobox', { name: 'Ways to allow' })
  for (const scope of ['mcp_persist_session', 'mcp_persist_always']) {
    await say('mcp tool')
    await card.getByText('The arguments of this call of docs · find are not shown').waitFor()
    expect(await choices.inputValue()).toBe('allow_once')
    expect(await choices.locator('option').allInnerTexts()).toEqual(['Allow for this session', 'Always allow', 'This time only'])
    await choices.selectOption(scope)
    await card.getByRole('button', { name: 'Allow', exact: true }).click()
    await card.getByText(`Decided: ${scope}.`).waitFor()
    await settled()
  }
  await say('mcp form')
  await card.getByText(/This is a form from the MCP server docs/u).waitFor()
  expect(await choices.count()).toBe(0)
  await card.getByRole('button', { name: 'Allow once', exact: true }).click()
  await card.getByText('Decided: allow_once.').waitFor()
  await settled()
})

it('allows a command once, and carries out or refuses a plan', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('lasting permission')
  await card.getByRole('button', { name: 'Allow once', exact: true }).waitFor()
  expect(await card.getByRole('combobox', { name: 'Ways to allow' }).count()).toBe(0)
  await card.getByRole('button', { name: 'Allow once', exact: true }).click()
  await card.getByText('Decided: accept.').waitFor()
  await settled()
  await say('plan the change')
  await card.getByRole('heading', { name: 'Change the note' }).waitFor()
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await shoot(page, `36-plan-${String(size.width)}`)
    for (const button of ['Reject', 'Start']) {
      await expect.poll(() => shownWhole(card.getByRole('button', { name: button, exact: true }))).toBe(true)
    }
    // The mode it would go on in has room for more than the arrow of its list.
    const ways = await card.getByRole('combobox', { name: 'Ways to allow' }).boundingBox()
    expect(ways?.width ?? 0).toBeGreaterThan(LIST_ARROW_WIDTH)
  }
  await card.getByRole('button', { name: 'Enlarge' }).click()
  const whole = page.locator('[data-plan-preview]')
  await whole.getByText('Step 12 of the plan', { exact: false }).first().waitFor()
  expect(await page.locator('[data-oa-card]').count()).toBe(2)
  await shoot(page, '41-plan-whole')
  expect(await card.getByRole('button', { name: /say what to change/u }).count()).toBe(0)
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('Plan decision: reject.').waitFor()
  await settled()
  // Without another choice the plan is carried out in the first mode, by Enter as well.
  await say('plan the change again')
  await card.getByRole('combobox', { name: 'Ways to allow' }).waitFor()
  expect(await card.getByRole('combobox', { name: 'Ways to allow' }).inputValue()).toBe('implement')
  // A request this soon after the last one takes no answer for a moment.
  await card.locator('[data-composer-request]:not([inert])').waitFor()
  await card.locator('[data-approval-scroll]').focus()
  await page.keyboard.press('Enter')
  await card.getByText('Plan decision: implement.').waitFor()
  await settled()
  await say('plan the change once more')
  await card.locator('[data-composer-request]:not([inert])').waitFor()
  await card.getByRole('combobox', { name: 'Ways to allow' }).selectOption('implement_resume')
  await card.getByRole('button', { name: 'Start', exact: true }).click()
  await card.getByText('Plan decision: implement_resume.').waitFor()
  await settled()
})

it('shows what every tool gave back, how it ended, and what the agent said beside its reply', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('tools')
  await card.getByText('Every tool was tried.').waitFor()
  await settled()
  await page.keyboard.press('Meta+Shift+Enter')
  await card.getByText(/^Completed in/u).click()
  await card.getByText(/^Ran commands/u).click()
  await shoot(page, '18-tools')
  // How each one ended shows on its own line.
  for (const ending of ['exit code 2', 'File does not exist', 'You refused this, so it did not run', 'Stopped', 'The usage limit is close']) {
    await card.getByText(ending, { exact: true }).first().waitFor()
  }
  await card.getByText('canvas · /elsewhere', { exact: true }).waitFor()
  // Each one opens to what it gave back, and closes again.
  const opened: [row: string, output: string | RegExp][] = [
    ['seq 9000', /\n1\n2\n3\n[^]*\n8999\n9000/u], ['make check', 'two checks failed'], ['note.txt', /canvas[^]*card/u],
    ['canvas', 'note.txt:1:canvas'], ['*.txt', 'note.txt'], ['https://example.com', 'An example page'], ['notes · lookup', 'Seventh note'],
  ]
  for (const [row, output] of opened) {
    const line = card.locator('[data-disclosure-header]', { hasText: row }).last()
    await line.scrollIntoViewIfNeeded()
    await line.locator('button, [role=button], [data-disclosure-row]').first().click({ position: { x: 4, y: 8 } })
    await expect.poll(() => card.innerText()).toMatch(output instanceof RegExp ? output : new RegExp(output.replaceAll('.', '\\.'), 'u'))
    if (row === 'seq 9000' || row === 'make check' || row === 'note.txt') await shoot(page, `19-open-${row.replaceAll(/\W/gu, '-')}`)
  }
  // A line after `/` reaches the agent as it was typed, and its answer shows.
  await card.locator(editor).click()
  await page.keyboard.type('/con')
  await page.getByRole('option', { name: /context/u }).first().waitFor()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await card.getByText('12% of the context is used').waitFor()
  await settled()
  await shoot(page, '20-command')
})

it('takes the answer to a question, shows an edit with its to-dos, stops a turn and says why one failed', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('question')
  await card.getByRole('heading', { name: 'Pick a color' }).waitFor()
  await shoot(page, '5-question')
  await card.getByText('Green', { exact: true }).click()
  const submit = card.getByRole('button', { name: /submit|send/iu }).last()
  if (await submit.isVisible()) await submit.click()
  await card.getByText('You picked g.').waitFor()
  await settled()
  // The question and its answer stand in the conversation, and the row only says that it asked: the tool's own name and input
  // stay out of it.
  await card.getByText('Pick a color', { exact: true }).last().waitFor()
  await card.getByText(/^Completed in/u).click()
  await card.getByText('Asked questions').click()
  await card.locator('[data-tool=ask_user_question]').getByText('1/1 answered').waitFor()
  expect(await card.innerText()).not.toMatch(/AskUserQuestion|\{/u)
  await shoot(page, '5-asked')
  await say('question again')
  await card.getByRole('heading', { name: 'Pick a color' }).waitFor()
  await card.getByRole('button', { name: /^(?:close|dismiss|cancel)/iu }).last().click()
  await card.getByText('You left it open.').waitFor()
  await settled()
  await say('question skipped')
  await card.getByRole('heading', { name: 'Pick a color' }).waitFor()
  await card.getByRole('button', { name: 'Skip', exact: true }).click()
  await expect.poll(() => card.getByText('You left it open.').count()).toBe(2)
  await settled()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await card.locator('[data-oa-pill=todos]').waitFor()
  await settled()
  await shoot(page, '6-edit')
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await card.locator('[data-phase=running]').waitFor()
  await page.keyboard.press('Escape')
  await settled()
  await card.getByRole('button', { name: /^Stopped/u }).waitFor()
  await shoot(page, '7-stopped')
  await say('fail now')
  await card.getByText('The model has no quota left').waitFor()
  await settled()
  await shoot(page, '8-failed')
  // The reason is what the row begins with; only what it leaves out is behind the arrow.
  await say('refused again')
  const failure = card.locator('[data-turn-failure]').last()
  await failure.getByText('API Error: 403 Account temporarily unavailable').waitFor()
  await settled()
  expect((await failure.innerText()).split('\n')[0]).toMatch(/^API Error: 403 Account temporarily unavailable/u)
  await failure.getByText('Show the original message').click()
  await failure.getByText('code: authentication_failed', { exact: true }).waitFor()
  expect(await failure.getByText('Account temporarily unavailable').count()).toBe(1)
  await shoot(page, '8-refused')
})

it('keeps a remark between the parts of the answer it came between, once they are finished and after a reload', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('remark please')
  await settled()
  const order = async () => (await card.locator('[data-conversation-scroll]').innerText())
    .match(/I looked at the cache|The usage limit is close|It expires too early/gu)
  const expected = ['I looked at the cache', 'The usage limit is close', 'It expires too early']
  await expect.poll(order).toEqual(expected)
  await page.reload()
  await expect.poll(order).toEqual(expected)
})

it('shows each line of a reply written line by line, while it comes and after a reload', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('lines please')
  await settled()
  const paragraph = card.locator('p', { hasText: '甲' })
  const shown = () => paragraph.first().innerText()
  expect(await shown()).toBe('甲\n乙\n丙')
  expect(await card.locator('li', { hasText: '一' }).innerText()).toBe('一\n二')
  await page.reload()
  await expect.poll(shown).toBe('甲\n乙\n丙')
  await shoot(page, '9-lines')
})

it('goes on after the Host was away, and shows the turns before the window when they are asked for', async () => {
  const store = join(mkdtempSync(join(tmpdir(), 'agent-window-')), 'conversation.json')
  const { page, card, say, settled, stopHost, startHost } = await agentDraft({ store, paged: true })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await say('write the note')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.locator('strong', { hasText: 'canvas' }).waitFor()
  await settled()
  await stopHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: 30_000 }).toBe('offline')
  await startHost()
  await expect.poll(() => card.getAttribute('data-oa-status'), { timeout: 30_000 }).not.toBe('offline')
  expect(await card.locator('strong', { hasText: 'canvas' }).count()).toBe(1)
  await say('edit the note again')
  // The window opened anew holds the last turn, so the only such reply is the new one.
  await card.getByText('The note now says card.').waitFor()
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
  await settled()
  await shoot(page, '9-reconnected')
  // Opened anew, the window holds the last turn; scrolling to its top brings the ones before it, each once and in order.
  await page.reload()
  await card.getByText('edit the note again', { exact: true }).waitFor()
  expect(await card.getByText('write the note', { exact: true }).count()).toBe(0)
  const said = card.getByText(/^(?:edit the note|write the note|edit the note again)$/u)
  await expect.poll(async () => {
    await card.getByText('edit the note again', { exact: true }).hover()
    await page.mouse.wheel(0, -2000)
    return said.allInnerTexts()
  }, { timeout: 15_000 }).toEqual(['edit the note', 'write the note', 'edit the note again'])
  await shoot(page, '9-earlier')
  await say('edit the note once more')
  await card.locator('[data-chat-flow]').getByText('edit the note once more', { exact: true }).waitFor()
  await settled()
})

it('is archived with the key every conversation is, and asks first while a turn runs', async () => {
  const { page, card, say, settled } = await agentDraft()
  const archived = card.locator('[data-oa-status-strip="archived"]')
  const archive = async () => {
    await card.locator(editor).click()
    await page.keyboard.press('Meta+Alt+KeyA')
  }
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await archive()
  await archived.waitFor()
  await shoot(page, '94-archived')
  await archived.getByRole('button', { name: 'Unarchive' }).click()
  await card.locator(editor).waitFor()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await archive()
  const question = page.getByRole('dialog')
  await question.waitFor()
  await shoot(page, '95-archive-running')
  expect(await archived.count()).toBe(0)
  await question.getByRole('button', { name: 'Cancel' }).click()
  await question.waitFor({ state: 'hidden' })
  await card.getByRole('button', { name: 'Stop' }).click()
  await settled()
})

it('is not archived with the key pressed in the card of its subagent', async () => {
  const { page, card, say } = await agentDraft()
  await say('delegate it')
  await card.getByText('Two things go on beside this.').waitFor()
  await card.locator('[data-oa-pill=agents]').click()
  await card.locator('[data-oa-task=subagent]').getByRole('button', { name: /^Find the notes/u }).click()
  const child = page.locator(cards).filter({ has: page.locator('[data-oa-task-bar]') })
  const owner = page.locator(cards).filter({ hasNot: page.locator('[data-oa-task-bar]') })
  await child.getByText('There are two notes.').waitFor()
  await child.locator('[data-oa-task-bar]').getByRole('button', { name: 'Stop' }).click()
  await child.locator('[data-oa-task-bar]').getByText('Stopped').waitFor()
  await owner.locator(editor).click()
  await page.keyboard.insertText('hold on')
  await page.keyboard.press('Enter')
  await owner.getByText('Still working on it').waitFor()
  await child.getByText('There are two notes.').click()
  await page.keyboard.press('Meta+Alt+KeyA')
  await page.waitForTimeout(800)
  expect(await page.getByRole('dialog').count()).toBe(0)
  expect(await page.locator('[data-oa-status-strip="archived"]').count()).toBe(0)
  await shoot(page, '97-subagent-archive')
  await owner.getByRole('button', { name: 'Stop' }).waitFor()
})

it('keeps a draft when Enter is pressed twice on the last answer', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('forms')
  const field = card.locator('[data-question-key] textarea')
  await field.waitFor()
  await card.locator(editor).click()
  await page.keyboard.insertText('half a thought')
  await field.click()
  await page.keyboard.insertText('Lamp')
  await page.keyboard.press('Enter')
  await card.getByRole('heading', { name: 'What is it for?' }).waitFor()
  await expect.poll(() => field.isEditable()).toBe(true)
  await page.waitForTimeout(700)
  await field.click()
  await page.keyboard.insertText('Light')
  await page.keyboard.press('Enter')
  await page.waitForTimeout(150)
  await page.keyboard.press('Enter')
  await card.getByText('Noted: Lamp, Light.').waitFor()
  await settled()
  expect(await card.locator(editor).innerText()).toContain('half a thought')
})

it('is found where every conversation is: in the recent list and in search', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByText('Scripted agent').waitFor()
  await shoot(page, '15-recent')
  await page.keyboard.press('Escape')
  await placeBarButtons(page, [['Search', 'top.start']])
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.locator('[data-oa-search]')
  await search.waitFor()
  await page.keyboard.insertText('Scripted')
  await search.getByText('Scripted agent').first().waitFor()
  await shoot(page, '16-search')
})

/** What the conversation shows in each frame, from when it is first looked at. */
interface Glimpse { readonly at: number; readonly isSaid: boolean; readonly isAtWork: boolean; readonly isAnswered: boolean }

/** Has the page note every frame of a card until `answer` shows. */
async function watchFrames(card: Locator, said: string, answer: string): Promise<() => Promise<readonly Glimpse[]>> {
  const handle = await card.evaluateHandle((element, [said, answer]) => {
    const frames: Glimpse[] = []
    const start = performance.now()
    const look = (): void => {
      const conversation = element.querySelector('[data-chat-flow]')
      const text = conversation?.textContent ?? ''
      const isAnswered = text.includes(answer!)
      frames.push({
        at: performance.now() - start, isSaid: text.includes(said!), isAnswered,
        isAtWork: conversation?.querySelector('[data-chat-running]:not([data-holding])') != null,
      })
      if (!isAnswered) requestAnimationFrame(look)
    }
    look()
    return frames
  }, [said, answer])
  return async () => {
    try { return await handle.jsonValue() } finally { await handle.dispose() }
  }
}

it('shows a message and that it is worked on as it is sent, and without a break until the slow agent answers', async () => {
  const slow = 4000
  const { page, card, say, settled } = await agentDraft({ slow })
  const [mode, picker] = [card.locator('button[data-mode]'), card.locator('[data-model-picker]')]
  const chosen = async () => [await mode.getAttribute('aria-label'), await picker.getAttribute('aria-label')]
  const before = await chosen()
  const frames = await watchFrames(card, 'edit the note', 'The note now says card.')
  await say('edit the note')
  await card.locator('[data-chat-flow] [data-chat-running]').waitFor()
  // What was chosen is on its way with the message: it still shows, and cannot be changed.
  expect(await chosen()).toEqual(before)
  expect([await mode.isDisabled(), await picker.isDisabled()]).toEqual([true, true])
  const hiddenDraft = card.locator('[data-draft-away] [data-composer-input]')
  const { height } = (await hiddenDraft.boundingBox())!
  expect(height).toBe(0)
  await shoot(page, '12-on-its-way')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  const seen = await frames()
  const first = seen.findIndex(({ isSaid }) => isSaid)
  expect(seen[first]!.at).toBeLessThan(slow / 2)
  expect(seen.slice(first, -1).filter(({ isSaid, isAtWork }) => !isSaid || !isAtWork)).toEqual([])
  expect(await card.locator('[data-chat-flow]').getByText('edit the note', { exact: true }).count()).toBe(1)
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
})

it('gives a message back whole when its agent does not start, says why, and sends it with the next try', async () => {
  const { page, sandbox, card, settled } = await agentDraft({ slow: 1500, refused: 1 })
  const conversation = card.locator('[data-chat-flow]')
  await card.locator(editor).click()
  const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 40 } })
  await pickImage(page, card, sandbox.home, pixels)
  const attached = card.getByRole('button', { name: /remove.*first\.png/iu })
  await attached.waitFor()
  await card.locator(editor).click()
  await page.keyboard.insertText('look at it')
  await page.keyboard.press('Enter')
  await conversation.getByText('look at it', { exact: true }).waitFor()
  await attached.waitFor({ state: 'hidden' })
  await shoot(page, '13-on-its-way-with-image')
  await card.getByText('The command stopped as it started').waitFor()
  await attached.waitFor()
  await expect.poll(() => card.locator(editor).innerText()).toContain('look at it')
  expect(await conversation.getByText('look at it', { exact: true }).count()).toBe(0)
  expect(await card.locator('[data-chat-running]').count()).toBe(0)
  await shoot(page, '87-given-back')
  await card.locator(editor).click()
  await page.keyboard.press('Enter')
  await card.getByText(/^It came with/u).waitFor()
  await settled()
  expect(await conversation.getByText('look at it', { exact: true }).count()).toBe(1)
  await expect.poll(() => card.locator(editor).textContent()).toBe('')
})

it('goes back to before a message, with its text and image in the input again, or puts the files back alone', async () => {
  const { page, card, say, settled } = await agentDraft({ reversible: true })
  await say('edit the note')
  await settled()
  const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 40 } })
  await pasteImages(card, pixels, 1)
  await card.getByRole('button', { name: /remove.*pasted-0\.png/iu }).waitFor()
  await say('look at it')
  await card.getByText(/^It came with/u).waitFor()
  await settled()
  const back = card.getByRole('button', { name: 'Go back to before this message…' })
  await expect.poll(() => back.count()).toBe(2)
  await back.last().scrollIntoViewIfNeeded()
  await shoot(page, '70-message-actions')
  await back.last().click()
  const dialog = page.getByRole('dialog', { name: 'Go back' })
  expect(await dialog.getByRole('radio', { name: /^The conversation only/u }).isChecked()).toBe(true)
  await page.waitForTimeout(400)
  await shoot(page, '71-rewind')
  await dialog.getByRole('radio', { name: /^The files only/u }).check()
  await dialog.getByRole('button', { name: 'Go back' }).last().click()
  await card.getByText('The files were put back. The conversation is as it was').waitFor()
  await card.getByText(/^It came with/u).waitFor()
  await back.last().click()
  await dialog.getByRole('combobox').selectOption({ label: 'look at it' })
  await dialog.getByRole('button', { name: 'Go back' }).last().click()
  await dialog.waitFor({ state: 'hidden' })
  await card.getByText(/^It came with/u).waitFor({ state: 'hidden' })
  await expect.poll(() => card.locator(editor).innerText()).toContain('look at it')
  await card.getByRole('button', { name: /remove.*image/iu }).waitFor()
  await shoot(page, '72-went-back')
  await card.locator(editor).click()
  await page.keyboard.press('Enter')
  await card.getByText(/^It came with/u).waitFor()
  await settled()
  await back.first().click()
  await dialog.getByRole('button', { name: 'Go back' }).last().click()
  await dialog.getByText('You can no longer go back to this message').waitFor()
  await shoot(page, '82-too-early')
})

it('says so when the earlier conversation did not go with the first message, until that was read', async () => {
  const { page, card, say, settled } = await agentDraft({ reversible: true, forgetful: true })
  await say('edit the note')
  await settled()
  await card.getByRole('button', { name: 'Go on from here in a new conversation' }).click()
  await page.getByText('Fork to new tab', { exact: true }).click()
  const next = page.locator(cards).filter({ hasText: 'Goes on from' })
  await next.locator(editor).click()
  await page.keyboard.insertText('edit the note')
  await page.keyboard.press('Enter')
  const missed = page.getByText('Sent without the earlier conversation')
  await missed.waitFor()
  await page.reload()
  await missed.waitFor()
  await shoot(page, '83-without-origin')
  await page.getByRole('button', { name: 'Got it' }).click()
  await missed.waitFor({ state: 'hidden' })
})

it('goes on from a message in a new conversation that says where it came from, and works in a further directory', async () => {
  const { page, card, say, settled } = await agentDraft({ reversible: true })
  await say('edit the note')
  await settled()
  await card.getByRole('button', { name: 'Go on from here in a new conversation' }).click()
  await page.getByText('Fork to new workspace', { exact: true }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The order of the cards in the page follows the last one used.
  const next = page.locator(cards).filter({ hasText: 'Goes on from' })
  const source = page.locator(cards).filter({ hasNotText: 'Goes on from' })
  await next.getByText('Goes on from “Scripted agent”').waitFor()
  await next.getByText('sends the conversation up to that point to Fixture as text').waitFor()
  await expect.poll(() => next.locator('[data-column=model]').innerText()).toContain('Small')
  await shoot(page, '73-goes-on')
  await page.reload()
  await next.getByText('Goes on from “Scripted agent”').waitFor()
  await next.locator(editor).click()
  await page.keyboard.insertText('question about the note')
  await page.keyboard.press('Enter')
  await next.getByRole('heading', { name: 'Pick a color' }).waitFor()
  await next.getByRole('group', { name: 'Goes on from “Scripted agent”' }).getByRole('button', { name: 'Open the original' }).waitFor()
  await shoot(page, '74-went-on')
  const further = mkdtempSync(join(tmpdir(), 'further-'))
  await source.locator(editor).click()
  await page.keyboard.insertText(`/add-dir ${further}`)
  await page.keyboard.press('Enter')
  await source.getByText(`${further} was added`).waitFor()
  await source.locator('[data-further-directories]').waitFor()
  await shoot(page, '75-directory')
})

it('takes a conversation over from the terminal and shows it', async () => {
  const { page } = await agentDraft({ reversible: true })
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByRole('button', { name: 'Take over a conversation from the terminal…' }).click()
  await recent.getByRole('button', { name: /Started in the terminal/u }).waitFor()
  await recent.getByText('close it there first').waitFor()
  await recent.getByText('Open in a terminal', { exact: true }).click()
  await recent.getByText('A terminal still has it open').waitFor()
  await shoot(page, '76-terminal')
  await recent.getByRole('button', { name: /Started in the terminal/u }).click()
  await page.locator(cards).filter({ hasText: 'Started in the terminal' }).getByText('asked in the terminal').waitFor()
  // The list goes away a moment after the conversation shows.
  await recent.waitFor({ state: 'hidden' })
  await shoot(page, '78-terminal-open')
})

/** Another server with one image, 120 wide, and what it was asked for. */
async function imageServer() {
  const asked: string[] = []
  const server = createServer((request, response) => {
    asked.push(request.url ?? '')
    response.writeHead(200, { 'content-type': 'image/svg+xml' })
    response.end('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40"><rect width="120" height="40" fill="teal"/></svg>')
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  onTestFinished(() => { server.close() })
  const host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
  return { asked, host }
}

it('shows an image the agent made, and asks before it loads one from another server', async () => {
  const { asked, host } = await imageServer()
  const { page, card, say, settled } = await agentDraft()
  await say(`picture http://${host}/chart.svg`)
  await card.getByText('Here it is.').waitFor()
  await settled()
  const made = card.getByRole('img', { name: 'made.png' })
  await expect.poll(() => made.evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(1)
  const waiting = card.getByRole('button', { name: `Load the image from ${host}` })
  await waiting.waitFor()
  await waiting.scrollIntoViewIfNeeded()
  await shoot(page, '80-remote-image')
  expect(asked).toEqual([])
  await waiting.click()
  await expect.poll(() => card.getByRole('img', { name: 'chart' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(120)
  expect(asked).toEqual(['/chart.svg'])
})

it('loads no image of a plan by itself either, though its card takes the place of the input', async () => {
  const { asked, host } = await imageServer()
  const { page, card, say } = await agentDraft()
  await say(`plan http://${host}/progress.svg`)
  const waiting = card.getByRole('button', { name: `Load the image from ${host}` })
  await waiting.waitFor()
  await card.getByText('Step 12 of the plan').waitFor()
  await shoot(page, '86-plan-remote-image')
  expect(asked).toEqual([])
  await waiting.click()
  await expect.poll(() => card.getByRole('img', { name: 'progress' }).evaluate((image: HTMLImageElement) => image.naturalWidth)).toBe(120)
  expect(asked).toEqual(['/progress.svg'])
})

/** The card, told by its id, that something opened from a conversation came into. */
async function cardOf(page: Page, content: Locator): Promise<Locator> {
  await content.waitFor()
  const id = await content.evaluate(element => element.closest('[data-oa-card]')?.getAttribute('data-oa-card'))
  return page.locator(`[data-oa-card="${id ?? ''}"]`)
}

it('links file positions, folders and a local web page to one companion card', async () => {
  const { page, card, say, settled } = await agentDraft()
  await page.route('http://localhost:5173/**', route => route.fulfill({ body: 'Local preview', contentType: 'text/html' }))
  await say('links')
  const source = card.getByText('source', { exact: true })
  await source.waitFor({ timeout: 15_000 })
  await settled()
  await source.click()
  const linked = await cardOf(page, page.locator('[data-oa-editor]'))
  await expect.poll(() => linked.getByText('line160', { exact: true }).evaluateAll(lines => lines.length)).toBeGreaterThan(0)
  await expect.poll(() => shownWhole(linked.locator('[data-oa-editor]').getByText('line160', { exact: true }).last())).toBe(true)
  await shoot(page, 'link-file')
  await card.getByText('folder', { exact: true }).click()
  await linked.locator('[data-oa-files-change]').waitFor()
  await shoot(page, 'link-folder')
  await card.getByText('local', { exact: true }).click()
  await linked.locator('[data-oa-browser]').waitFor()
  await shoot(page, 'link-browser')
  expect(await page.locator(cards).count()).toBe(2)
})

it('shows a waiting plan beside its conversation for as long as it waits, and says so once it was handled', async () => {
  const { page, card, say, settled, restart } = await agentDraft()
  await say('plan the change')
  await card.getByRole('button', { name: 'Enlarge' }).click()
  const beside = await cardOf(page, page.locator('[data-plan-preview]'))
  const text = beside.getByText('Step 12 of the plan', { exact: false })
  await text.waitFor()
  await page.locator('[data-oa-canvas-name]').click()
  await page.getByRole('option', { name: /^New canvas/u }).click()
  await page.locator('[data-oa-canvas-naming]').getByRole('textbox').press('Enter')
  await page.locator('[data-oa-canvas-name]').filter({ hasText: 'Canvas 2' }).waitFor()
  await beside.waitFor({ state: 'detached' })
  await page.locator('[data-oa-canvas-name]').click()
  await page.locator('[data-oa-canvas-row]').filter({ hasText: 'Canvas 1' }).click()
  await text.waitFor()
  await page.reload()
  await text.waitFor()
  await shoot(page, 'plan-after-reload')
  await card.getByRole('button', { name: 'Reject' }).click()
  await settled()
  const handled = beside.getByText('This plan has already been handled')
  await handled.waitFor()
  await shoot(page, 'plan-handled')
  await restart()
  await handled.waitFor()
})

/** Run the recorded `seq 9000` again from its menu, in a home whose shell starts with `startup`. */
async function runAgain(startup: string) {
  const { page, card, say, settled, sandbox } = await agentDraft()
  for (const file of ['.zshrc', '.bashrc']) writeFileSync(join(sandbox.home, file), startup)
  await say('tools')
  await card.getByText('Every tool was tried.').waitFor()
  await settled()
  await card.getByText(/^Completed in/u).click()
  await card.getByText(/^Ran commands/u).click()
  await card.getByText('seq 9000', { exact: true }).first().click({ button: 'right' })
  const again = page.getByText('Run again', { exact: true })
  await again.waitFor()
  await again.evaluate(button => Promise.allSettled(button.getAnimations().map(motion => motion.finished)))
  await shoot(page, 'link-menu')
  await again.click()
  const terminal = page.locator('[data-oa-terminal]')
  await terminal.waitFor()
  return { page, terminal }
}

it('says that the account was not accepted without a command to type, and leaves what to do to the user', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('signin first')
  await card.getByText('The account of this CLI was not accepted').waitFor()
  await settled()
  expect(await card.getByRole('button', { name: /Sign in|Try again/u }).count()).toBe(0)
  expect(await card.innerText()).not.toContain('/login')
  await shoot(page, '96-sign-in')
})

it('leaves a repeated command at the prompt once, for Enter, and never in answer to a startup question', async () => {
  const { page, terminal } = await runAgain('read -k1 "answer?Update? [y/N] "\necho "answered=$answer"\n')
  await expect.poll(() => terminal.innerText()).toContain('Update?')
  await terminal.locator('.xterm-screen').click()
  await page.keyboard.press('n')
  await expect.poll(() => terminal.innerText()).toContain('seq 9000')
  const shown = await terminal.innerText()
  expect(shown).toContain('answered=n')
  expect(shown.split('seq 9000')).toHaveLength(2)
  expect(shown).not.toContain('8999')
  await shoot(page, 'link-terminal')
  await page.keyboard.press('Enter')
  await expect.poll(() => terminal.innerText()).toContain('8999')
})

it('offers to copy a repeated command when the shell shows no prompt', async () => {
  const { page, terminal } = await runAgain('read "answer?Name? "\n')
  await terminal.getByText('The shell showed no prompt in time').waitFor({ timeout: 20_000 })
  expect(await terminal.locator('.xterm-screen').innerText()).not.toContain('seq 9000')
  await terminal.getByRole('button', { name: 'Copy command' }).waitFor()
  await shoot(page, 'link-terminal-copy')
})

it('forks a reply in a new tab after dismissing its menu without a change', async () => {
  const { page, card, say, settled } = await agentDraft({ reversible: true })
  await say('explain 给目录树加个搜索')
  await card.getByRole('heading', { name: '做了什么' }).waitFor()
  await settled()
  const branch = card.getByRole('button', { name: 'Go on from here in a new conversation' })
  await branch.click()
  await page.getByText('Fork to new workspace', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await expect.poll(() => page.locator(cards).count()).toBe(1)
  await branch.click()
  await page.getByText('Fork to new tab', { exact: true }).click()
  await card.getByText('Goes on from “Scripted agent”').waitFor()
  expect(await page.locator(cards).count()).toBe(1)
})

it.skipIf(!shots)('captures fork destinations in the product window', async () => {
  const checkout = join(mkdtempSync(join(tmpdir(), 'checkout-')), 'quiet-pine')
  mkdirSync(checkout)
  const { page, card, say, settled } = await agentDraft({ reversible: true, checkout })
  await say('explain 给目录树加个搜索')
  await card.getByRole('heading', { name: '做了什么' }).waitFor()
  await settled()
  const chinese = await openAnotherWindow(page, { width: 1680, height: 1000 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const view = chinese.locator(cards).first()
  await view.getByRole('heading', { name: '做了什么' }).waitFor()
  await resizeCard(chinese, view, { width: 800, height: 770 })
  await view.locator(editor).click()
  await chinese.keyboard.insertText('再补一个测试，检查筛选后的目录树。')
  const branch = view.getByRole('button', { name: '从这里另开一个对话接着聊' }).last()
  await branch.scrollIntoViewIfNeeded()
  await chinese.waitForTimeout(500)
  await view.screenshot({ path: join(shots!, 'entries.png') })
  await branch.click()
  await chinese.getByText('分支到新工作区', { exact: true }).waitFor()
  await chinese.waitForTimeout(300)
  await view.screenshot({ path: join(shots!, 'branch-open.png') })
  await chinese.getByText('分支到新工作区', { exact: true }).click()
  await chinese.getByText('quiet-pine', { exact: true }).first().waitFor()
  await shoot(chinese, 'workspace')
})

it('captures fork failure without opening a tab or losing the original draft', async () => {
  const checkoutError = 'Cannot create checkout: disk full'
  const { page, card, say, settled } = await agentDraft({ reversible: true, checkoutError })
  await say('edit the note')
  await settled()
  await card.locator(editor).click()
  await page.keyboard.insertText('unfinished draft')
  await card.getByRole('button', { name: 'Go on from here in a new conversation' }).click()
  await page.getByText('Fork to new workspace', { exact: true }).click()
  await page.getByText(checkoutError, { exact: true }).waitFor()
  expect(await page.locator(cards).count()).toBe(1)
  expect(await card.locator(editor).innerText()).toContain('unfinished draft')
  await shoot(page, 'checkout-error')
})

it.each(['origin', 'files', 'both'])('captures fork draft with %s at both card sizes', async (kind) => {
  const { page: first, card: source, say, settled } = await agentDraft({ reversible: true })
  if (kind !== 'files') {
    await say('edit the note')
    await settled()
    await source.getByRole('button', { name: 'Go on from here in a new conversation' }).click()
    await first.getByText('Fork to new tab', { exact: true }).click()
    await source.getByText('Goes on from “Scripted agent”').waitFor()
  }
  const page = await openAnotherWindow(first, { width: 1680, height: 1000 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const card = page.locator(cards).first()
  await card.locator(editor).waitFor()
  if (kind !== 'origin') {
    const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 40 } })
    await card.locator(editor).click()
    await card.locator(editor).evaluate((element, data) => {
      const transfer = new DataTransfer()
      const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
      for (const name of ['a.png', 'b.png']) transfer.items.add(new File([bytes], name, { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    }, pixels.toString('base64'))
    await card.getByRole('img').last().waitFor()
  }
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await page.waitForTimeout(300)
    if (shots) await card.screenshot({ path: join(shots, kind + '-' + String(size.width) + '.png') })
    const button = card.locator('button[data-action="send"]').last()
    const bottom = await button.evaluate(element => element.getBoundingClientRect().bottom)
    const bounds = await card.locator('[data-conversation-content]').last().evaluate(element => element.getBoundingClientRect().bottom)
    expect(bottom).toBeLessThanOrEqual(bounds)
    const top = await button.evaluate(element => element.getBoundingClientRect().top)
    expect(top).toBeGreaterThanOrEqual(await card.evaluate(element => element.getBoundingClientRect().top))
  }
})

it('expands the composer in place without replacing its draft or its conversation', async () => {
  const { page: first, card: original, say, settled } = await agentDraft()
  await say('explain 给目录树加个搜索')
  await original.getByRole('heading', { name: '做了什么' }).waitFor()
  await settled()
  const page = await openAnotherWindow(first, { width: 1440, height: 980 }, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const card = page.locator(cards).first()
  await card.getByRole('heading', { name: '做了什么' }).waitFor()
  await resizeCard(page, card, { width: 800, height: 770 })
  const draft = card.locator(editor)
  await draft.click()
  const words = '再补一个测试，检查筛选后的目录树。'
  await page.keyboard.insertText(words)
  const capture = async (name: string) => {
    await page.mouse.move(1, 1)
    await expect.poll(() => draft.innerText()).toContain(words)
    if (!shots) return
    await page.waitForTimeout(400)
    await card.screenshot({ path: join(shots, name + '.png'), animations: 'disabled', caret: 'hide' })
  }
  const toggle = (name: string) => card.getByRole('button', { name, exact: true })
  const height = async () => (await card.locator('[data-composer-card]').boundingBox())?.height ?? 0
  await capture('entry')
  const before = await height()
  await toggle('展开输入框').click()
  await capture('expanded')
  expect(await height()).toBeGreaterThan(600)
  await toggle('收起输入框').click()
  await capture('collapsed')
  expect(await height()).toBe(before)
  await toggle('展开输入框').click()
  await draft.click()
  await page.keyboard.press('Enter')
  await toggle('展开输入框').waitFor()
  await card.locator('[data-phase=idle]').waitFor()
  if (shots) await card.screenshot({ path: join(shots, 'after-send.png'), animations: 'disabled', caret: 'hide' })
})

it('an expanded composer collapses on send and consumes Escape before interrupting a turn', async () => {
  const { page, card, say, settled } = await agentDraft()
  const expand = card.getByRole('button', { name: 'Expand composer' })
  await expand.click()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  await expand.waitFor()
  await expand.click()
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await expand.waitFor()
  await card.locator('[data-phase=running]').waitFor()
  await page.keyboard.press('Escape')
  await settled()
  await card.getByRole('button', { name: /^Stopped/u }).waitFor()
})

it('an expanded composer gives approval and question cards their space', async () => {
  const { card, say, settled } = await agentDraft()
  const expand = card.getByRole('button', { name: 'Expand composer' })
  await expand.click()
  await say('write the note')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  await expect.poll(() => shownWhole(allow)).toBe(true)
  await allow.click()
  await settled()
  await expand.click()
  await say('question')
  const question = card.getByRole('heading', { name: 'Pick a color' })
  await question.waitFor()
  await expect.poll(() => shownWhole(question)).toBe(true)
})

it('keeps another conversation usable when one card cannot open', async () => {
  const { page: first, say, settled } = await agentDraft()
  await say('explain 给目录树加个搜索')
  await settled()
  const page = await openAnotherWindow(first, { width: 1280, height: 760 }, {
    locale: 'zh-CN', deviceScaleFactor: 2, expectedError: /A conversation could not be drawn:.*fixture chat failure/u,
  })
  const original = await page.locator(cards).getAttribute('data-oa-card')
  const good = page.locator(`[data-oa-card="${original}"]`)
  await good.getByRole('heading', { name: '做了什么' }).waitFor()
  await good.locator('[data-phase=idle]').waitFor()
  await good.locator(editor).click()
  await page.evaluate(() => { window.__OA_PROBE__.failNextChat() })
  await page.keyboard.press('Meta+Alt+Shift+KeyN')
  const failed = page.locator(cards).filter({ hasText: '这段对话显示出错' })
  const reopen = failed.getByRole('button', { name: '重新打开' })
  await reopen.waitFor()
  const id = await failed.getAttribute('data-oa-card')
  await good.locator(editor).click()
  await page.keyboard.insertText('edit the note')
  await page.keyboard.press('Enter')
  await good.getByText('The note now says card.').waitFor()
  await shoot(page, 'two-cards')
  await resizeCard(page, failed, cardSizes[1])
  await reopen.waitFor()
  if (shots) await failed.screenshot({ path: join(shots, 'narrow.png') })
  await reopen.click()
  await reopen.waitFor()
  await page.evaluate(() => { window.__OA_PROBE__.recoverChat() })
  await reopen.click()
  await page.locator(`[data-oa-card="${id}"]`).locator(editor).waitFor()
})
