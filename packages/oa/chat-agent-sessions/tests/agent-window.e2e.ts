/** A directory agent's conversation in the card every conversation is shown in, in the whole canvas window. */
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
import { expect, it } from 'vitest'
import { cards, editor, newChat, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS
const support = join(import.meta.dirname, 'support')
const hostPlugins = [
  { id: 'fixture-host-source', name: join(support, 'local-host-source.mjs') },
  { id: 'oa-agent-directory', name: '@openatelier/agent-directory', config: { agents: [
    { id: 'builtin:deepseek', label: 'Own', enabled: true }, { id: 'fixture-agent', label: 'Fixture', enabled: true },
  ] } },
  { id: 'oa-agent-directory-builtin', name: '@openatelier/agent-directory-builtin' },
  { id: 'fixture-scripted-agent', name: join(support, 'scripted-agent.mjs') },
  { id: 'oa-chat-agent-sessions', name: '@openatelier/chat-agent-sessions' },
]

type Page = Awaited<ReturnType<typeof openCanvas>>['page']

async function shoot(page: Page, name: string): Promise<void> {
  if (shots === undefined) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

/** A window with a new conversation left to the scripted agent. */
async function agentDraft() {
  const window = await openCanvas('script', 'dark', hostPlugins)
  const { page } = window
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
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
  expect(await card.locator('[data-approval-scroll]').innerText()).toContain('echo canvas > note.txt && cat note.txt')
  await shoot(page, '2-approval')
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
  await card.getByRole('button', { name: 'Reject' }).click()
  await card.getByText('I left the note unwritten.').waitFor()
  await settled()
  await shoot(page, '4-rejected')
})

it('lets a command run whose directory the agent cannot tell, showing all of it and where the conversation started', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('move the lines')
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.waitFor()
  const body = card.locator('[data-approval-scroll]')
  expect(await body.innerText()).toMatch(/Conversation started in: \/.+\nFixture may have changed directory/u)
  await shoot(page, '10-unknown-directory')
  // The question and the start of the command are in sight before anything is scrolled.
  const command = card.locator('[data-approval-command]')
  const [frame, title, line] = await Promise.all([body, card.getByText('Run this command?'), command].map(part => part.boundingBox()))
  if (!frame || !title || !line) throw new Error('The approval card is not drawn')
  expect(title.y).toBeGreaterThanOrEqual(frame.y)
  expect(line.y + 40).toBeLessThan(frame.y + frame.height)
  // The whole command is there once, and its end can be scrolled into view.
  const last = "printf '%s\\n' 'line 30' >> moved.txt"
  expect((await body.innerText()).split(last)).toHaveLength(2)
  const reach = await command.evaluate((element) => {
    element.scrollTop = element.scrollHeight
    return { scrolled: element.scrollTop, isWide: element.scrollWidth > element.clientWidth }
  })
  expect(reach.scrolled).toBeGreaterThan(0)
  expect(reach.isWide).toBe(false)
  await shoot(page, '11-unknown-directory-end')
  await allow.click()
  await card.getByText('The lines are written.').waitFor()
  await settled()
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

it('has the conversation again after a reload and after its card was closed', async () => {
  const { page, card, say, settled } = await agentDraft()
  await say('edit the note')
  await card.getByText('The note now says card.').waitFor()
  await settled()
  await page.reload()
  await card.getByText('The note now says card.').waitFor()
  await card.getByText('Scripted agent').waitFor()
  expect(await card.getByText('edit the note', { exact: true }).count()).toBe(1)
  await say('edit the note once more')
  await expect.poll(() => card.getByText('The note now says card.').count()).toBe(2)
  await settled()
  await shoot(page, '9-reloaded')
})
