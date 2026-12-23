/**
 * A blank conversation given another directory keeps everything the user set for it, or its directory; in the whole
 * canvas window.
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
/** How long a setting the Host says it took is waited for. */
const SETTING_MS = 15_000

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
  await card.locator('[data-column=model]').click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await card.locator('[data-agent-switches]').click()
  await card.getByRole('switch', { name: 'Show official' }).click()
  await page.keyboard.press('Escape')
  await card.locator('[data-model-picker]').click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await card.getByRole('menuitemradio', { name: /Official/u }).click()
  await card.getByRole('menuitemradio', { name: 'Small' }).click()
  await page.keyboard.press('Escape')
  return { ...window, card }
}

it('keeps the hidden official account out of a new path and remembers the explicit choice', async () => {
  const { page } = await openCanvas('script', 'dark', [directory, {
    id: 'fixture-scripted-agent', name: scriptedAgent, config: { connected: true, tunable: true, models: 10 },
  }])
  await newChat(page)
  const card = page.locator(cards).last()
  const open = card.locator('[data-model-picker]')
  await open.click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  const official = card.getByRole('menuitemradio', { name: 'Official', exact: true })
  expect(await official.count()).toBe(0)
  await expect.poll(() => card.locator('[data-list=model] button').allTextContents()).toEqual(['Far'])
  expect(await card.getByText('Show official').count()).toBe(0)
  const toggle = card.getByRole('switch', { name: 'Show official' })
  await card.locator('[data-agent-switches]').click()
  await toggle.click()
  await page.keyboard.press('Escape')
  await open.click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await official.click()
  expect(await card.getByRole('menu').locator('input').count()).toBe(0)
  await card.getByRole('menuitemradio', { name: 'Large' }).click()
  await card.getByRole('menuitemradio', { name: 'High' }).click()
  await card.getByRole('menu').waitFor({ state: 'hidden' })
  await expect.poll(() => open.getAttribute('title')).toContain('Official')
  await open.click()
  await official.waitFor()
  await card.locator('[data-agent-switches]').click()
  await toggle.click()
  await page.keyboard.press('Escape')
  await open.click()
  expect(await official.count()).toBe(0)
  await page.keyboard.press('Escape')
  expect(await open.getAttribute('title')).toContain('Official')
  await open.click()
  await card.locator('[data-agent-switches]').click()
  await card.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await card.getByRole('dialog').waitFor({ state: 'hidden' })
})

it('stays read-only and planning in the directory picked', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await setMode(page, card, 'Read Only')
  const commands = commandsOf(page)
  await card.getByRole('button', { name: 'Attachments' }).click()
  await card.getByRole('menuitemcheckbox', { name: 'Plan mode' }).click()
  await expect.poll(() => commands.map(({ line }) => line)).toEqual(['/plan'])
  const planning = card.getByRole('button', { name: /Plan mode/i })
  await planning.waitFor()
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  const prompts = promptsOf(page)
  // Set on the new conversation already, though no tab shows it yet.
  const carried = commands.slice(1)
  expect(carried.map(({ line }) => line)).toEqual(['/plan', '/permission read-only'])
  expect(await planning.isDisabled()).toBe(true)
  release()
  await expect.poll(isReplaced).toBe(true)
  expect(await modeOf(card)).toContain('Read Only')
  await planning.waitFor()
  await send(page, card, 'look around')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  const session = await sessionShown(page)
  expect(prompts).toEqual([{ session, text: 'look around' }])
  expect(new Set(carried.map(each => each.session))).toEqual(new Set([session]))
  expect(await modeOf(card)).toContain('Read Only')
})

it('starts the agent chosen before, set as it was, in the directory picked', async () => {
  const { page, card, sandbox } = await agentDraft()
  await setMode(page, card, 'Don’t ask inside the workspace')
  await send(page, card, '/plan')
  const planning = card.locator('[data-planning]')
  await expect.poll(() => planning.count()).toBe(1)
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  const prompts = promptsOf(page)
  const started: unknown[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/oaConversation/create')) started.push(request.postDataJSON())
  })
  expect(await planning.isDisabled()).toBe(true)
  release()
  await expect.poll(isReplaced).toBe(true)
  await card.getByRole('button', { name: /Model Fixture/u }).waitFor()
  expect(await planning.count()).toBe(1)
  expect(started).toEqual([])
  await send(page, card, 'edit the note')
  await card.getByText('The note now says card.').waitFor()
  expect(started).toHaveLength(1)
  expect(JSON.stringify(started[0])).toMatch(/Picked folder/u)
  for (const part of ['"agentId":"fixture-agent"', '"modelId":"small"', '"modeId":"edits"', '"configId":"plan_mode","value":true']) {
    expect(JSON.stringify(started[0])).toContain(part)
  }
  // The built-in one was sent nothing.
  expect(prompts).toEqual([])
})

it('changes nothing when the mode cannot be taken along, and says which setting it was', { timeout: 60_000 }, async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await setMode(page, card, 'Read Only')
  const left = await sessionShown(page)
  // The Host takes the command and has no such mode, so nothing changes.
  const asked = Promise.withResolvers<undefined>()
  await page.route('**/api/commands/execute', async (route) => {
    asked.resolve(undefined)
    await route.continue({ postData: (route.request().postData() ?? '').replace('/permission read-only', '/permission no-such-mode') })
  })
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'))
  await asked.promise
  await card.getByText('“Access mode” could not be taken to the new directory').waitFor({ timeout: SETTING_MS })
  expect(await sessionShown(page)).toBe(left)
  expect(await modeOf(card)).toContain('Read Only')
  await expect.poll(() => card.getByRole('button', { name: 'Choose a project' }).isEnabled()).toBe(true)
  // The conversation goes on as before.
  const prompts = promptsOf(page)
  await send(page, card, 'look around')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(prompts).toEqual([{ session: left, text: 'look around' }])
})

it.each(['the toolbar', 'a command line'])('changes no directory until a setting made by %s is answered', async (by) => {
  const { page } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  const directory = card.locator('button[title="Directory"]')
  const [asked, answer] = [Promise.withResolvers<undefined>(), Promise.withResolvers<undefined>()]
  await page.route('**/api/commands/execute', async (route) => {
    const response = await route.fetch()
    asked.resolve(undefined)
    await answer.promise
    await route.fulfill({ response })
  })
  expect(await directory.isEnabled()).toBe(true)
  if (by === 'the toolbar') {
    await card.locator('[data-mode]').click()
    await page.getByRole('menuitem', { name: 'Read Only' }).click()
  } else {
    await send(page, card, '/plan')
    await page.keyboard.press('Enter')
  }
  await asked.promise
  await expect.poll(() => directory.isDisabled()).toBe(true)
  answer.resolve(undefined)
  await expect.poll(() => directory.isEnabled()).toBe(true)
})

it('asks whether to trust the directory picked before the agent starts there', async () => {
  const { page, card, sandbox } = await agentDraft({ untrusted: true })
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  release()
  await expect.poll(isReplaced).toBe(true)
  await send(page, card, 'edit the note')
  await card.getByText('Trust this directory?').waitFor()
  expect(await card.getByText('The note now says card.').count()).toBe(0)
  await card.getByRole('button', { name: 'Trust', exact: true }).click()
  await card.getByText('The note now says card.').waitFor()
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
