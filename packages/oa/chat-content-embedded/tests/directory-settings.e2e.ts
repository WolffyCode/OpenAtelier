/**
 * A blank conversation given another directory keeps everything the user set for it, and what was sent meanwhile leaves
 * with those settings or not at all; in the whole canvas window.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  addSecondCard, cards, chooseFolder, editor, newChat, openCanvas, pickHeld, promptsOf, reply, sessionShown,
} from '../../canvas/tests/support/composition-window.ts'

/** The product's directory listing the scripted agent in place of the installed ones. */
const directory = { id: 'oa-agent-directory', config: { agents: [
  { id: 'builtin:deepseek', label: 'Own' }, { id: 'fixture-agent', label: 'Fixture' },
] } }
const scriptedAgent = join(import.meta.dirname, '../../chat-agent-sessions/tests/support/scripted-agent.mjs')
/** Well past the time a tab takes to change its conversation once the Host has answered. */
const WOULD_HAVE_LEFT_MS = 1500
/** How long a setting the Host says it took is waited for. */
const SETTING_MS = 15_000
const input = '[data-composer-input]'

/** The command lines the window runs from now on, each as its Session and the line, noted once the Host answered. */
function commandsOf(page: Page) {
  const lines: { session: string; line: string }[] = []
  page.on('response', (response) => {
    if (!response.url().endsWith('/api/commands/execute')) return
    const { payload } = response.request().postDataJSON() as { payload: { args: { agentId: string; line: string } } }
    lines.push({ session: payload.args.agentId, line: payload.args.line.trim() })
  })
  return lines
}

async function setMode(page: Page, card: Locator, name: string) {
  await card.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name }).click()
  await expect.poll(() => card.locator('[data-mode]').getAttribute('aria-label')).toContain(name)
}

/** Let the agent do everything unasked, which is asked about first. */
async function allowEverything(page: Page, card: Locator) {
  await card.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: /full access/iu }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Switch', exact: true }).click()
  await expect.poll(() => modeOf(card)).toMatch(/full access/iu)
}

const modeOf = (card: Locator) => card.locator('[data-mode]').getAttribute('aria-label')

async function send(page: Page, card: Locator, text: string) {
  await card.locator(editor).click()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Enter')
}

/** A window with a new conversation left to the scripted agent. */
async function agentDraft(agent: object = {}) {
  const window = await openCanvas('script', 'dark', [directory, { id: 'fixture-scripted-agent', name: scriptedAgent, config: agent }])
  const { page } = window
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await card.getByRole('menuitemradio', { name: /Official/u }).click()
  await card.getByRole('menuitemradio', { name: 'Small' }).click()
  await page.keyboard.press('Escape')
  return { ...window, card }
}

it.each(['meanwhile', 'afterwards'])('stays read-only and planning in the directory picked, for a message sent %s', async (when) => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await setMode(page, card, 'Read Only')
  const commands = commandsOf(page)
  await send(page, card, '/plan')
  // The first Enter takes the command from the list, the second runs it.
  await page.keyboard.press('Enter')
  await expect.poll(() => commands.map(({ line }) => line)).toEqual(['/plan'])
  const planning = card.getByRole('button', { name: 'Plan mode on, press to turn off' })
  await planning.waitFor()
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  const prompts = promptsOf(page)
  // Set on the new conversation already, though no tab shows it yet.
  const carried = commands.slice(1)
  expect(carried.map(({ line }) => line)).toEqual(['/plan', '/permission read-only'])
  if (when === 'meanwhile') {
    await send(page, card, 'look around')
    await page.locator('[data-action="sending"]').waitFor()
  }
  release()
  await expect.poll(isReplaced).toBe(true)
  expect(await card.locator('[data-mode]').getAttribute('aria-label')).toContain('Read Only')
  await planning.waitFor()
  if (when === 'afterwards') await send(page, card, 'look around')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionShown(page)
  expect(prompts).toEqual([{ session, text: 'look around' }])
  expect(new Set(carried.map(each => each.session))).toEqual(new Set([session]))
  expect(await card.locator('[data-mode]').getAttribute('aria-label')).toContain('Read Only')
})

it.each(['meanwhile', 'afterwards'])('starts the agent chosen before, set as it was, in the directory picked, for a message sent %s', async (when) => {
  const { page, card, sandbox } = await agentDraft()
  await setMode(page, card, 'Don’t ask inside the workspace')
  await send(page, card, '/plan')
  await expect.poll(() => card.locator('[data-planning]').count()).toBe(1)
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  const prompts = promptsOf(page)
  const started: unknown[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/oaConversation/create')) started.push(request.postDataJSON())
  })
  if (when === 'meanwhile') {
    await send(page, card, 'edit the note')
    await page.locator('[data-action="sending"]').waitFor()
  }
  release()
  if (when === 'afterwards') {
    await expect.poll(isReplaced).toBe(true)
    await card.getByRole('button', { name: 'CLI Fixture' }).waitFor()
    expect(await card.locator('[data-planning]').count()).toBe(1)
    await send(page, card, 'edit the note')
  }
  await card.getByText('The note now says card.').waitFor()
  expect(started).toHaveLength(1)
  expect(JSON.stringify(started[0])).toMatch(/Picked folder/u)
  for (const part of ['"agentId":"fixture-agent"', '"modelId":"small"', '"modeId":"edits"', '"configId":"plan_mode","value":true']) {
    expect(JSON.stringify(started[0])).toContain(part)
  }
  // The built-in one was sent nothing.
  expect(prompts).toEqual([])
})

it('changes nothing and sends nothing when the mode cannot be taken along, and says which setting it was', { timeout: 60_000 }, async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await setMode(page, card, 'Read Only')
  const left = await sessionShown(page)
  const prompts = promptsOf(page)
  // The Host takes the command and has no such mode, so nothing changes.
  const asked = Promise.withResolvers<undefined>()
  await page.route('**/api/commands/execute', async (route) => {
    asked.resolve(undefined)
    await route.continue({ postData: (route.request().postData() ?? '').replace('/permission read-only', '/permission no-such-mode') })
  })
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'))
  await asked.promise
  await send(page, card, 'look around')
  await page.locator('[data-action="sending"]').waitFor()
  await card.getByText('“Access mode” could not be taken to the new directory').waitFor({ timeout: SETTING_MS })
  await expect.poll(() => card.locator(input).getAttribute('contenteditable')).toBe('true')
  await page.waitForTimeout(WOULD_HAVE_LEFT_MS)
  expect(await card.locator(input).innerText()).toBe('look around')
  expect(prompts).toEqual([])
  expect(await sessionShown(page)).toBe(left)
  expect(await card.locator('[data-mode]').getAttribute('aria-label')).toContain('Read Only')
  await card.getByRole('button', { name: '/ No project' }).waitFor()
})

it('asks whether to trust the directory picked before a message sent meanwhile starts the agent there', async () => {
  const { page, card, sandbox } = await agentDraft({ untrusted: true })
  const { release } = await pickHeld(page, sandbox.home)
  await send(page, card, 'edit the note')
  await page.locator('[data-action="sending"]').waitFor()
  release()
  await card.getByText('Trust this directory?').waitFor()
  await page.waitForTimeout(WOULD_HAVE_LEFT_MS)
  expect(await card.getByText('The note now says card.').count()).toBe(0)
  await card.getByRole('button', { name: 'Trust', exact: true }).click()
  await card.getByText('The note now says card.').waitFor()
})

it('sends a word half spelled as it stands when Send is pressed while the directory changes', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { input: typed, release } = await pickHeld(page, sandbox.home)
  const prompts = promptsOf(page)
  await typed.click()
  await page.keyboard.insertText('在')
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 })
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
  await page.locator('[data-action="sending"]').waitFor()
  release()
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(prompts).toEqual([{ session: await sessionShown(page), text: '在zhong' }])
})

it('sends read-only what was sent after Full access was taken back while the new conversation was being set', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await allowEverything(page, card)
  const commands = commandsOf(page)
  const [asked, answer] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  await page.route('**/api/commands/execute', async (route) => {
    if (!(route.request().postData() ?? '').includes('danger-full-access')) return route.fallback()
    const response = await route.fetch()
    asked.resolve(undefined)
    await answer.promise
    await route.fulfill({ response })
  })
  const prompts = promptsOf(page)
  const setBefore: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/session/prompt')) setBefore.push(...commands.map(({ session, line }) => session + ' ' + line))
  })
  const left = await sessionShown(page)
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'))
  await asked.promise
  await setMode(page, card, 'Read Only')
  await send(page, card, 'look around')
  await page.locator('[data-action="sending"]').waitFor()
  answer.resolve(undefined)
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionShown(page)
  expect(session).not.toBe(left)
  expect(prompts).toEqual([{ session, text: 'look around' }])
  expect(setBefore.filter(line => line.startsWith(String(session)))).toEqual([
    `${String(session)} /permission danger-full-access`, `${String(session)} /permission read-only`,
  ])
  expect(await modeOf(card)).toContain('Read Only')
})

it('starts a new conversation with the usual mode on a blank one left with Full access, and asks before allowing it again', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  const usual = await modeOf(second)
  await allowEverything(page, second)
  const left = await sessionShown(page)
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'), second)
  await expect.poll(() => sessionShown(page)).not.toBe(left)
  await expect.poll(() => modeOf(second)).toMatch(/full access/iu)
  const known = await page.locator(cards).evaluateAll(all => all.map(card => card.getAttribute('data-oa-card')))
  // A new one goes to the directory of the conversation the user is in: the one left.
  await first.locator(editor).click()
  await newChat(page)
  const third = page.locator(cards + known.map(id => `:not([data-oa-card="${String(id)}"])`).join(''))
  await third.locator('[data-mode]').waitFor()
  expect(await sessionShown(page)).toBe(left)
  expect(await modeOf(third)).toBe(usual)
  await third.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: /full access/iu }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await modeOf(third)).toBe(usual)
})
