/**
 * A blank conversation given another directory keeps everything the user set for it, or its directory; in the whole
 * canvas window.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from 'playwright'
import { expect, it } from 'vitest'
import {
  addSecondCard, cards, chooseFolder, editor, newChat, NO_PROJECT_FOLDER, openCanvas, pickHeld, promptsOf, reply, sessionShown,
} from '../../canvas/tests/support/composition-window.ts'

/** The product's directory listing the scripted agent in place of the installed ones. */
const directory = { id: 'oa-agent-directory', config: { agents: [
  { id: 'fixture-agent', label: 'Fixture' },
] } }
const scriptedAgent = join(import.meta.dirname, '../../chat-agent-sessions/tests/support/scripted-agent.mjs')
/** How long a setting the Host says it took is waited for. */
const SETTING_MS = 15_000

async function setMode(page: Page, card: Locator, name: string) {
  await card.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name }).click()
  await expect.poll(() => card.locator('[data-mode]').getAttribute('aria-label')).toContain(name)
}

const modeOf = (card: Locator) => card.locator('[data-mode]').getAttribute('aria-label')

async function send(page: Page, card: Locator, text: string) {
  await card.locator(editor).click()
  await page.keyboard.insertText(text)
  await page.keyboard.press('Enter')
}

/** A window with a new conversation left to the scripted agent. */
async function agentDraft(agent: object = {}) {
  const window = await openCanvas('own', 'dark', [directory, { id: 'fixture-scripted-agent', name: scriptedAgent, config: agent }])
  const { page } = window
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=model]').click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  await card.getByRole('menuitemradio', { name: /Official/u }).click()
  await card.getByRole('menuitemradio', { name: 'Small' }).click()
  await page.keyboard.press('Escape')
  return { ...window, card }
}

it('lists the official account next to the others and remembers the explicit choice', async () => {
  const { page } = await openCanvas('own', 'dark', [directory, {
    id: 'fixture-scripted-agent', name: scriptedAgent, config: { connected: true, tunable: true, models: 10 },
  }])
  await newChat(page)
  const card = page.locator(cards).last()
  const open = card.locator('[data-model-picker]')
  await open.click()
  await card.getByRole('menuitemradio', { name: 'Fixture' }).click()
  const official = card.getByRole('menuitemradio', { name: 'Official', exact: true })
  await official.click()
  expect(await card.getByRole('menu').locator('input').count()).toBe(0)
  await card.getByRole('menuitemradio', { name: 'Large' }).click()
  await card.getByRole('menuitemradio', { name: 'High' }).click()
  await card.getByRole('menu').waitFor({ state: 'hidden' })
  await expect.poll(() => open.getAttribute('title')).toContain('Official')
  await open.click()
  expect(await official.getAttribute('aria-checked')).toBe('true')
  await page.keyboard.press('Escape')
  expect(await open.getAttribute('title')).toContain('Official')
  await open.click()
  await card.locator('[data-agent-switches]').click()
  await card.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await card.getByRole('dialog').waitFor({ state: 'hidden' })
})

/** What the conversations the window starts from now on are made with. */
function startedBy(page: Page) {
  const started: string[] = []
  page.on('request', (request) => {
    if (request.url().endsWith('/api/oaConversation/create')) started.push(JSON.stringify(request.postDataJSON()))
  })
  return started
}

it('goes on asking and planning in the directory picked', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const card = page.locator(cards)
  await setMode(page, card, 'Always ask')
  await card.getByRole('button', { name: 'Attachments' }).click()
  await card.getByRole('menuitemcheckbox', { name: 'Plan mode' }).click()
  const planning = card.getByRole('button', { name: /Plan mode/i })
  await planning.waitFor()
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  expect(await planning.isDisabled()).toBe(true)
  release()
  await expect.poll(isReplaced).toBe(true)
  expect(await modeOf(card)).toContain('Always ask')
  await planning.waitFor()
  const [prompts, started] = [promptsOf(page), startedBy(page)]
  await send(page, card, 'look around')
  await page.locator('p').filter({ hasText: reply }).waitFor()
  expect(prompts).toEqual([{ folder: 'Picked folder', text: 'look around' }])
  for (const part of ['"modeId":"ask"', '"configId":"plan_mode","value":true']) expect(started[0]).toContain(part)
  expect(await modeOf(card)).toContain('Always ask')
})

it('starts the agent chosen before, set as it was, in the directory picked', async () => {
  const { page, card, sandbox } = await agentDraft()
  await setMode(page, card, 'Don’t ask inside the workspace')
  await send(page, card, '/plan')
  const planning = card.locator('[data-planning]')
  await expect.poll(() => planning.count()).toBe(1)
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  const started = startedBy(page)
  expect(await planning.isDisabled()).toBe(true)
  release()
  await expect.poll(isReplaced).toBe(true)
  await card.getByRole('button', { name: /Model Fixture/u }).waitFor()
  expect(await planning.count()).toBe(1)
  expect(started).toEqual([])
  await send(page, card, 'edit the note')
  await card.getByText('The note now says card.').waitFor()
  expect(started).toHaveLength(1)
  expect(started[0]).toMatch(/Picked folder/u)
  for (const part of ['"agentId":"fixture-agent"', '"modelId":"small"', '"modeId":"edits"', '"configId":"plan_mode","value":true']) {
    expect(started[0]).toContain(part)
  }
})

it('changes nothing when a switch cannot be taken along, and says which it was', { timeout: 60_000 }, async () => {
  const { page, card, sandbox } = await agentDraft({ tunable: true, plainFolder: 'Picked folder' })
  await card.locator('[data-model-picker]').click()
  await card.locator('[data-agent-switches]').click()
  const quick = card.getByRole('dialog', { name: 'Advanced' }).getByRole('switch', { name: 'Fast mode' })
  await quick.click()
  await expect.poll(() => quick.getAttribute('aria-checked')).toBe('true')
  await page.keyboard.press('Escape')
  const left = await sessionShown(page)
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'), card)
  await card.getByText('“Fast mode” could not be taken to the new directory').waitFor({ timeout: SETTING_MS })
  expect(await sessionShown(page)).toBe(left)
  await expect.poll(() => card.getByRole('button', { name: 'Choose a project' }).isEnabled()).toBe(true)
  // The conversation goes on as before.
  const prompts = promptsOf(page)
  await send(page, card, 'edit the note')
  await card.getByText('The note now says card.').waitFor()
  expect(prompts).toEqual([{ folder: NO_PROJECT_FOLDER, text: 'edit the note' }])
})

it('starts the agent in the directory picked without asking about it', async () => {
  const { page, card, sandbox } = await agentDraft({})
  const { isReplaced, release } = await pickHeld(page, sandbox.home)
  release()
  await expect.poll(isReplaced).toBe(true)
  await send(page, card, 'edit the note')
  await card.getByText('The note now says card.').waitFor()
})

it('defaults to Full access, remembers Always ask on a blank conversation and confirms switching back to Full access', async () => {
  const { page, sandbox } = await openCanvas()
  await newChat(page)
  const { first, second } = await addSecondCard(page)
  expect(await modeOf(second)).toMatch(/full access/iu)
  await setMode(page, second, 'Always ask')
  const left = await sessionShown(page)
  mkdirSync(join(sandbox.home, 'Picked folder'))
  await chooseFolder(page, join(sandbox.home, 'Picked folder'), second)
  await expect.poll(() => sessionShown(page)).not.toBe(left)
  await expect.poll(() => modeOf(second)).toContain('Always ask')
  const known = await page.locator(cards).evaluateAll(all => all.map(card => card.getAttribute('data-oa-card')))
  // A new one goes to the directory of the conversation the user is in: the one left.
  await first.locator(editor).click()
  await newChat(page)
  const third = page.locator(cards + known.map(id => `:not([data-oa-card="${String(id)}"])`).join(''))
  await third.locator('[data-mode]').waitFor()
  expect(await sessionShown(page)).toBe(left)
  expect(await modeOf(third)).toContain('Always ask')
  await setMode(page, third, 'Don’t ask inside the workspace')
  await third.locator('[data-mode]').click()
  await page.getByRole('menuitem', { name: /full access/iu }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await modeOf(third)).toContain('Don’t ask inside the workspace')
})
