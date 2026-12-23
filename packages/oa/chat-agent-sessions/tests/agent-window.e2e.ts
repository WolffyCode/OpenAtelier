/** A directory agent's conversation in the card every conversation is shown in, in the whole canvas window. */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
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
  { id: 'builtin:deepseek', label: 'Own' }, { id: 'fixture-agent', label: 'Fixture' },
] } }

type Page = Awaited<ReturnType<typeof openCanvas>>['page']
type Locator = ReturnType<Page['locator']>

async function shoot(page: Page, name: string): Promise<void> {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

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
  const window = await openCanvas('script', 'dark', [
    directory, { id: 'fixture-scripted-agent', name: join(support, 'scripted-agent.mjs'), config: agent },
  ])
  const { page } = window
  await newChat(page)
  // The canvas orders its cards by their random ids, so a place among them stops naming this one once another opens.
  const card = page.locator(`[data-oa-card="${await page.locator(cards).getAttribute('data-oa-card') ?? ''}"]`)
  const picker = card.locator('[data-model-picker]')
  await picker.click()
  if ('connected' in agent || 'standard' in agent) {
    await card.locator('[data-agent-switches]').click()
    await card.getByRole('switch', { name: 'Show official' }).click()
    await page.keyboard.press('Escape')
    await picker.click()
  }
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
  await card.getByRole('button', { name: /say what to change/u }).click()
  await card.getByPlaceholder(/say what to change/u).fill('use another file')
  await shoot(page, '4-refusal-note')
  await expect.poll(() => shownWhole(card.locator('[data-approval-command]'))).toBe(true)
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('I left the note unwritten: use another file.').waitFor()
  await settled()
  await shoot(page, '4-rejected')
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
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await shoot(page, `21-write-${String(size.width)}`)
    const parts = [changes, card.locator('[data-approval-location]').getByText('/note.txt'), card.getByRole('button', { name: 'Reject' }), allow]
    for (const part of parts) await expect.poll(() => shownWhole(part)).toBe(true)
    await expect.poll(() => shownWhole(changes.getByText('line 1 of the new note', { exact: true }))).toBe(true)
    await changes.evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => shownWhole(changes.getByText('line 60 of the new note', { exact: true }))).toBe(true)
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
  await card.getByText('edit the note once more', { exact: true }).waitFor()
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
    const box = await panel.boundingBox()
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
  await card.locator('[data-column=supplier]').click()
  await card.getByRole('menuitemradio', { name: 'Relay' }).click()
  await card.getByRole('menuitemradio', { name: 'Far' }).click()
  await expect.poll(() => card.locator('[data-column=supplier]').innerText()).toContain('Relay')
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
  await card.getByText('sends this conversation’s history to Relay').waitFor()
  await shoot(page, '40-other-connection-440')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Meta+Shift+Enter')
  await card.locator('[data-model-picker]').click()
  expect(await card.getByRole('menuitemradio', { name: 'Official' }).getAttribute('aria-checked')).toBe('true')
  await card.getByRole('menuitemradio', { name: 'Relay' }).click()
  await card.getByText('sends this conversation’s history to Relay').waitFor()
  await shoot(page, '40-other-connection')
  await card.getByRole('menuitemradio', { name: 'Far' }).click()
  await expect.poll(() => card.locator('[data-model-picker]').getAttribute('title')).toContain('Relay')
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Far')
  await shoot(page, '40-connection')
})

it('starts every new conversation on the connection set as the default, also after another was used, and says what is wrong with it', async () => {
  const { page, card, say } = await agentDraft({ standard: true })
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  const { second: next } = await addSecondCard(page)
  await next.locator('[data-model-picker]').click()
  await next.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await expect.poll(() => next.getByRole('menuitemradio', { name: /Relay/u }).getAttribute('aria-checked')).toBe('true')
  await shoot(page, '41-default-connection-menu')
  await next.getByText('Its command did not answer', { exact: false }).waitFor()
  await next.getByRole('menuitemradio', { name: 'Far' }).click()
  await page.keyboard.press('Escape')
  const chosen = next.locator('[data-model-picker]')
  await expect.poll(() => chosen.getAttribute('title')).toContain('Relay')
  await expect.poll(() => chosen.locator('[data-column=model]').getAttribute('data-failed')).toBe('true')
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

it('sends pasted and picked images, shows them again after a reload, and has them wait in the queue', async () => {
  const { page, card, say, settled } = await agentDraft()
  const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 360, height: 120 } })
  await card.getByRole('button', { name: 'Attach' }).click()
  const chooser = page.waitForEvent('filechooser')
  await card.getByRole('menuitem', { name: /image/iu }).click()
  await (await chooser).setFiles({ name: 'first.png', mimeType: 'image/png', buffer: pixels })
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

  const paste = async (count: number) => {
    await card.locator(editor).click()
    await card.locator(editor).evaluate((element, { data, copies }) => {
      const transfer = new DataTransfer()
      const bytes = Uint8Array.from(atob(data), character => character.charCodeAt(0))
      for (let copy = 0; copy < copies; copy += 1) transfer.items.add(new File([bytes], `pasted-${String(copy)}.png`, { type: 'image/png' }))
      element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }))
    }, { data: pixels.toString('base64'), copies: count })
  }
  // More than the agent takes is refused at once, by its own limit.
  await paste(3)
  await shoot(page, '49-too-many')
  await card.getByText(/2 images/u).waitFor()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  // Answered by the message that was sent, long before the time to read it is over.
  expect(await card.getByText(/2 images/u).count()).toBe(0)
  await paste(1)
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
  await card.getByText('↩ Queue again · ⌃↩ Steer · Esc Stop').waitFor({ state: 'attached' })
  await shoot(page, '52-image-taken-back')
  await page.keyboard.insertText(' and closer')
  await page.keyboard.press('Enter')
  await dock.getByText('look later and closer').waitFor()
  await dock.locator('img').waitFor()
  await card.getByText('↩ Steer · ⌃↩ Queue · Esc Stop').waitFor({ state: 'attached' })
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Send now' }).click()
  await card.getByText(/It came with image-\d\.png\./u).last().waitFor()
  await settled()
  await shoot(page, '53-image-after-queue')
  // An image alone is a message.
  await paste(1)
  await card.getByRole('button', { name: /remove.*pasted-0\.png/iu }).waitFor()
  await page.keyboard.press('Enter')
  await expect.poll(() => card.getByRole('img', { name: /^image-/u }).count()).toBeGreaterThanOrEqual(2)
  await settled()
})

it('lists what runs beside the conversation, opens a subagent to look at, stops it and puts it away', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('/tasks')
  await card.getByText('There are no subagents or background commands').waitFor()
  await say('delegate it')
  await card.getByText('Two things go on beside this.').waitFor()
  await settled()
  // The line that started it leads to it as well, folded away with the work of the turn.
  await card.getByText(/^Completed in/u).last().click()
  const call = card.locator('[data-oa-task-call]')
  await card.getByText('Coordinated subagents').click()
  await call.getByRole('button', { name: 'View' }).waitFor()
  await call.scrollIntoViewIfNeeded()
  await shoot(page, '54-task-call')
  const strip = card.locator('[data-oa-tasks]')
  await strip.getByRole('button', { name: '2 running in the background' }).click()
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await shoot(page, `55-tasks-${String(size.width)}`)
  }
  await resizeCard(page, card, { width: 440, height: 360 })
  const finder = strip.locator('[data-oa-task=subagent]')
  await strip.locator('[data-oa-task=command]').getByRole('button', { name: 'Stop' }).click()
  await strip.getByRole('button', { name: '1 running in the background' }).waitFor()
  await finder.getByRole('button', { name: 'View' }).click()
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The page keeps the cards in the order they were last used, not the order they were opened in.
  const child = page.locator(cards).filter({ has: page.locator('[data-oa-task-bar]') })
  await child.getByText('There are two notes.').waitFor()
  const bar = child.locator('[data-oa-task-bar]')
  await bar.getByText('It can only be read').waitFor()
  expect(await child.locator(editor).isVisible()).toBe(false)
  await shoot(page, '56-subagent')
  // It is not another conversation of the user's.
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByText('Scripted agent').waitFor()
  expect(await recent.getByText('Find the notes').count()).toBe(0)
  await page.keyboard.press('Escape')
  await bar.getByRole('button', { name: 'Stop' }).click()
  await bar.getByRole('button', { name: 'Stop' }).waitFor({ state: 'hidden' })
  await page.reload()
  await child.getByText('There are two notes.').waitFor()
  const owner = page.locator(cards).filter({ hasNot: page.locator('[data-oa-task-bar]') })
  await owner.getByRole('button', { name: '1 finished' }).click()
  await owner.locator('[data-oa-task=subagent]').getByRole('button', { name: 'Put away' }).click()
  await owner.locator('[data-oa-tasks]').waitFor({ state: 'hidden' })
})

it('sends no waiting message along while an approval is open, which would refuse it', async () => {
  const { page, card, say } = await agentDraft()
  await say('hold on')
  await card.getByText('Still working on it').waitFor()
  for (const text of ['write the note', 'edit the note']) {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Control+Enter')
    await expect.poll(() => card.locator(editor).textContent()).toBe('')
  }
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: 'Send now' }).click()
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  await expect.poll(() => card.locator('[data-queue-dock]').isVisible()).toBe(false)
  await allow.click()
  await card.getByText('The note now says card.').waitFor()
})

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
  await card.getByRole('button', { name: /steer/iu }).first().click()
  await card.getByText('Taken along: first in line.').waitFor()
  await later('never mind')
  await card.getByRole('button', { name: /remove|delete|withdraw/iu }).first().click()
  await card.locator('[data-queue-dock]').waitFor({ state: 'hidden' })
  await later('edit the note')
  await shoot(page, '31-queue')
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  // Stopping the turn stops the queue as well, until the user lets it go on.
  const goOn = card.getByRole('button', { name: 'Send now' })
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

it('sends what waits in the order it was dragged into, and changes a waiting message in the composer', async () => {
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
  const from = await rows.nth(2).boundingBox()
  const to = await rows.nth(0).boundingBox()
  assert.ok(from && to)
  await page.mouse.move(from.x + 80, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + 80, to.y + to.height / 2, { steps: 6 })
  await dock.locator('[data-queue-place]').waitFor()
  await shoot(page, '61-queue-dragged')
  await page.mouse.up()
  await expect.poll(order).toEqual(['third one', 'first one', 'second one'])
  // The strip takes the next change once the Host has the last one.
  await dock.locator('button[aria-controls]:enabled').waitFor()
  await rows.nth(2).focus()
  await page.keyboard.press('Alt+ArrowUp')
  await expect.poll(order).toEqual(['third one', 'second one', 'first one'])
  await dock.locator('button[aria-controls]:enabled').waitFor()
  await rows.nth(1).getByRole('button', { name: 'Edit queued message' }).click()
  await expect.poll(order).toEqual(['third one', 'first one'])
  await expect.poll(() => card.locator(editor).innerText()).toBe('second one')
  expect(await rows.nth(0).getByRole('button', { name: 'Edit queued message' }).isDisabled()).toBe(true)
  await shoot(page, '62-queue-taken-back')
  await page.keyboard.insertText(', changed')
  await page.keyboard.press('Enter')
  await expect.poll(order).toEqual(['third one', 'first one', 'second one, changed'])
  // The window goes and comes back: what waits is the Host's.
  await page.reload()
  await dock.getByRole('button', { name: '3 queued messages' }).click()
  await expect.poll(order).toEqual(['third one', 'first one', 'second one, changed'])
  await card.locator(editor).click()
  await page.keyboard.press('Escape')
  await card.getByText('Stopped. The queued messages are waiting').waitFor()
  await shoot(page, '63-queue-held')
  await card.getByRole('button', { name: 'Send now' }).click()
  await dock.waitFor({ state: 'hidden' })
  await settled()
  const said = await card.getByText(/^(?:first one|third one|second one, changed)$/u).allInnerTexts()
  expect(said).toEqual(['third one', 'first one', 'second one, changed'])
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
  await bar.getByText('Folded code was not searched').waitFor()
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
  await page.keyboard.press('Meta+a')
  await page.keyboard.insertText('拼音')
  await expect.poll(count).toBe('None')
  await page.keyboard.press('Escape')
  await bar.waitFor({ state: 'hidden' })
  await page.keyboard.insertText('typed again')
  await expect.poll(async () => (await card.locator(editor).innerText()).trim()).toBe('typed again')
  await page.keyboard.press('Meta+a')
  await page.keyboard.press('Backspace')
  if (shots !== undefined) await shootInChinese(page, await card.getAttribute('data-oa-card') ?? '')
})

it('offers the commands of the agent before and after the start, and carries out the ones that are ours', async () => {
  const { page, card, say, settled } = await agentDraft({ misconfigured: true, keyless: true })
  await card.getByText('A settings file is wrong, so its settings do not apply').waitFor()
  await shoot(page, '38-settings-problem')
  await card.getByRole('button', { name: 'Got it' }).click()
  await card.locator(editor).click()
  await page.keyboard.type('/')
  const row = (name: string) => page.getByRole('option', { name: new RegExp(name, 'u') }).first()
  await row('context').waitFor()
  await shoot(page, '33-commands')
  // What nobody carries out is not offered, nor what only the Host's own agent understands.
  expect(await page.getByRole('option', { name: /dsh-doc/u }).count()).toBe(0)
  expect(await row('export').count()).toBe(0)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await say('/context')
  await card.getByText('12% of the context is used').waitFor()
  await settled()
  await card.getByText('The key of MCP server tickets is gone').waitFor()
  await shoot(page, '46-key-missing')
  await card.getByRole('button', { name: 'Got it' }).click()
  await say('/plugins')
  await page.locator('[data-oa-extensions]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('[data-oa-extensions]').waitFor({ state: 'hidden' })
  await say('/rename The note')
  await card.getByText('The note', { exact: true }).first().waitFor()
  await say('/model large')
  await expect.poll(() => card.locator('[data-column=model]').innerText()).toContain('Large')
  await say('/model')
  await card.getByRole('menuitemradio', { name: 'Small' }).waitFor()
  await shoot(page, '34-model-command')
  await page.keyboard.press('Escape')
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
  await planning.click()
  await planning.waitFor({ state: 'detached' })
  await say('/new')
  await expect.poll(() => page.locator(cards).count()).toBe(2)
  // The canvas orders its cards by id, so both are read: the new one starts with the model of the one it came from.
  await expect.poll(async () => (await page.locator(cards).locator('[data-column=model]').allInnerTexts()).filter(text => text.includes('Large')))
    .toHaveLength(2)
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

it('lets a command through from now on with the rule in sight, and carries out or refuses a plan', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('lasting permission')
  await card.getByRole('combobox', { name: 'Ways to allow' }).selectOption('project')
  await expect.poll(() => shownWhole(card.getByText('Bash(npm test:*)'))).toBe(true)
  await shoot(page, '35-lasting')
  await card.getByRole('combobox', { name: 'Ways to allow' }).selectOption('user')
  await expect.poll(() => shownWhole(card.getByText('Every later call of Bash runs without asking'))).toBe(true)
  await shoot(page, '39-whole-tool')
  await card.getByRole('combobox', { name: 'Ways to allow' }).selectOption('project')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await card.getByText('Decided: project.').waitFor()
  await settled()
  await say('plan the change')
  await card.getByRole('heading', { name: 'Change the note' }).waitFor()
  for (const size of cardSizes) {
    await resizeCard(page, card, size)
    await shoot(page, `36-plan-${String(size.width)}`)
    for (const button of ['Reject', 'Start']) {
      await expect.poll(() => shownWhole(card.getByRole('button', { name: button, exact: true }))).toBe(true)
    }
  }
  await card.getByRole('button', { name: 'Enlarge' }).click()
  const whole = page.locator('[data-plan-preview]')
  await whole.getByText('Step 12 of the plan', { exact: false }).first().waitFor()
  expect(await page.locator('[data-oa-card]').count()).toBe(2)
  await shoot(page, '41-plan-whole')
  await card.getByRole('button', { name: /say what to change/u }).click()
  await card.getByPlaceholder(/say what to change/u).fill('Smaller steps')
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('To change: Smaller steps.').waitFor()
  await settled()
  // Without another choice the plan is carried out in the first mode, by Enter as well.
  await say('plan the change again')
  await card.getByRole('combobox', { name: 'Ways to allow' }).waitFor()
  expect(await card.getByRole('combobox', { name: 'Ways to allow' }).inputValue()).toBe('ask')
  await card.locator('[data-approval-scroll]').focus()
  await page.keyboard.press('Enter')
  await card.getByText('The plan is carried out in ask.').waitFor()
  await settled()
  // A mode that never asks is confirmed first, and a second Enter does not do that.
  await say('plan the change once more')
  await card.getByRole('combobox', { name: 'Ways to allow' }).selectOption('free')
  await card.locator('[data-approval-scroll]').focus()
  await page.keyboard.press('Enter')
  const confirmation = page.getByRole('dialog', { name: 'Go on in “Full access”?' })
  await confirmation.getByText('From then on it acts without asking').waitFor()
  await confirmation.evaluate(dialog => Promise.all(dialog.getAnimations().map(motion => motion.finished)))
  await shoot(page, '45-confirm-mode')
  await page.keyboard.press('Enter')
  await confirmation.waitFor({ state: 'hidden' })
  await expect.poll(() => shownWhole(card.getByRole('button', { name: 'Start', exact: true }))).toBe(true)
  await card.getByRole('button', { name: 'Start', exact: true }).click()
  await confirmation.getByRole('button', { name: 'Start' }).click()
  await card.getByText('The plan is carried out in free.').waitFor()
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
    ['seq 9000', /Earlier output was not kept[^]*9000/u], ['make check', 'two checks failed'], ['note.txt', /canvas[^]*card/u],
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
  await say('/context')
  await card.getByText('12% of the context is used').waitFor()
  await settled()
  await shoot(page, '20-command')
})

it('takes the answer to a question, shows an edit with its to-dos, stops a turn and says why one failed', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('question')
  await card.getByText('Pick a color').waitFor()
  await shoot(page, '5-question')
  await card.getByText('Green', { exact: true }).click()
  const submit = card.getByRole('button', { name: /submit|send/iu }).last()
  if (await submit.isVisible()) await submit.click()
  await card.getByText('You picked g.').waitFor()
  await settled()
  await say('question again')
  await card.getByText('Pick a color').last().waitFor()
  await card.getByRole('button', { name: /^(?:close|dismiss|cancel)/iu }).last().click()
  await card.getByText('You left it open.').waitFor()
  await settled()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await card.getByTestId('todo-panel').waitFor()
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
  await card.getByText('edit the note once more', { exact: true }).waitFor()
  await settled()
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
  await placeBarButtons(page, [['Search', 'Top']])
  await page.locator('[data-oa-bar="top"]').getByRole('button', { name: 'Search', exact: true }).click()
  const search = page.locator('[data-oa-search]')
  await search.waitFor()
  await page.keyboard.insertText('Scripted')
  await search.getByText('Scripted agent').first().waitFor()
  await shoot(page, '16-search')
})

it('asks before starting in a directory that runs things of its own', async () => {
  const { page, card, say, settled } = await agentDraft({ untrusted: true })
  await say('edit the note')
  await card.getByText('Trust this directory?').waitFor()
  const body = card.locator('[data-approval-scroll]')
  for (const named of [
    'hook PreToolUse: ./check.sh', 'settings command apiKeyHelper: ./key.sh', 'Plugin helper', 'MCP notes: npx notes', 'Plugin far',
    'NOTES_KEY=${FIXTURE_KEY}', 'Hands FIXTURE_KEY to npx notes',
    'These plugins cannot be read', '.fixture/broken.json', 'It lets these through:', 'permissions.allow: Bash(npm:*)',
  ]) expect(await body.innerText()).toContain(named)
  expect(await card.locator('[data-approval-caution]').innerText())
    .toBe('Hands FIXTURE_KEY to npx notes\n.fixture/agents/reviewer.md may act without asking you when given work')
  // More below shows as a fading edge, which goes at the end of the list.
  const moreBelow = () => body.evaluate(element => getComputedStyle(element).getPropertyValue('--dsh-approval-more'))
  await expect.poll(moreBelow).toBe('28px')
  await expect.poll(() => shownWhole(card.locator('[data-approval-command]'))).toBe(true)
  await shoot(page, '12-trust')
  await body.evaluate((element) => { element.scrollTop = element.scrollHeight })
  await expect.poll(moreBelow).toBe('0px')
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('The directory was not trusted, so the conversation did not start').waitFor()
  await shoot(page, '13-not-trusted')
  // The message is still there to be sent once the user agrees.
  await card.locator(editor).click()
  await page.keyboard.press('Enter')
  await card.getByRole('button', { name: 'Trust', exact: true }).click()
  await card.getByText('The note now says card.').waitFor()
  await settled()
})

it('asks again in a conversation whose directory brings more than it did, and sends what waited for the answer once', async () => {
  const { page, card, say, settled } = await agentDraft({ untrusted: true })
  await say('outgrow')
  const trust = card.getByRole('button', { name: 'Trust', exact: true })
  await trust.click()
  await card.getByText('There is more above now.').waitFor()
  await settled()
  await say('edit the note')
  await card.getByText('Trust this directory?').waitFor()
  await shoot(page, '87-trust-again')
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('The directory was not trusted, so this was not sent').waitFor()
  await expect.poll(() => card.locator(editor).innerText()).toContain('edit the note')
  await shoot(page, '88-not-sent')
  await card.locator(editor).click()
  await page.keyboard.press('Enter')
  await trust.click()
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await expect.poll(() => card.locator(editor).innerText()).not.toContain('edit the note')
  await page.reload()
  await card.getByText('The note now says card.').waitFor()
  expect(await card.locator('[data-conversation-scroll]').getByText('edit the note', { exact: true }).count()).toBe(1)
  await say('look around')
  await card.getByText('It came with nothing.').waitFor()
  expect(await trust.count()).toBe(0)
})

it('goes back to before a message, with its text and image in the input again, or puts the files back alone', async () => {
  const { page, card, say, settled } = await agentDraft({ reversible: true })
  await say('edit the note')
  await settled()
  await card.locator(editor).click()
  await card.getByRole('button', { name: 'Attach' }).click()
  const chooser = page.waitForEvent('filechooser')
  await card.getByRole('menuitem', { name: /image/iu }).click()
  const pixels = await page.screenshot({ clip: { x: 0, y: 0, width: 60, height: 40 } })
  await (await chooser).setFiles({ name: 'first.png', mimeType: 'image/png', buffer: pixels })
  await card.getByRole('button', { name: /remove.*first\.png/iu }).waitFor()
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
  await say('/rewind')
  await dialog.getByRole('combobox').selectOption({ label: 'look at it' })
  await dialog.getByRole('button', { name: 'Go back' }).last().click()
  await dialog.waitFor({ state: 'hidden' })
  await card.getByText(/^It came with/u).waitFor({ state: 'hidden' })
  await expect.poll(() => card.locator(editor).innerText()).toContain('look at it')
  await card.getByRole('button', { name: /remove.*image/iu }).waitFor()
  await shoot(page, '72-went-back')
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
  await next.getByText('Pick a color').waitFor()
  await next.getByRole('button', { name: 'Goes on from “Scripted agent”' }).waitFor()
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
  const { page } = await agentDraft({ reversible: true, untrusted: true })
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByRole('button', { name: 'Take over a conversation from the terminal…' }).click()
  await recent.getByRole('button', { name: /Started in the terminal/u }).waitFor()
  await recent.getByText('close it there first').waitFor()
  await recent.getByText('Open in a terminal', { exact: true }).click()
  await recent.getByText('A terminal still has it open').waitFor()
  await shoot(page, '76-terminal')
  await recent.getByRole('button', { name: /Started in the terminal/u }).click()
  await recent.getByText('Trust this directory?').waitFor()
  await recent.getByText('Hands FIXTURE_KEY to npx notes').waitFor()
  await shoot(page, '77-terminal-trust')
  await recent.getByRole('button', { name: 'Trust', exact: true }).click()
  await page.locator(cards).filter({ hasText: 'Started in the terminal' }).getByText('asked in the terminal').waitFor()
  // The list goes away with the question it asked, a moment after the conversation shows.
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
