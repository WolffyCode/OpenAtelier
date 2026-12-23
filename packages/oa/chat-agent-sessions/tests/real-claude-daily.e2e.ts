/**
 * Optional: a day's use of the real `claude` command behind the owner's relay: its commands, other settings half way,
 * messages that wait or join, an approval that lasts, a plan, a compaction, and what is added in the
 * settings. Runs with OA_REAL_CLAUDE_GLM=1.
 */
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { claudeEnvironment, relayChoice, relayEntry, useRelay } from '../../agent-claude/tests/support/glm-relay.ts'
import { cards, editor, newChat, openCanvas, sessionsButton } from '../../canvas/tests/support/composition-window.ts'

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined
const shots = process.env.OA_AGENT_SHOTS
/** A plugin with one of every part, and an MCP server that gives back its variable `WORD`. */
const kit = join(import.meta.dirname, '../../agent-claude/tests/fixtures/kit')
const TURN_MS = 120_000
const HOST_MS = 60_000

type Page = Awaited<ReturnType<typeof openCanvas>>['page']

/** @returns Keeps a picture of the page under a name, when pictures are asked for. */
function shooter(page: Page) {
  return async (name: string): Promise<void> => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `daily-${name}.png`) })
  }
}

/** A conversation with the real command, its directory trusted and its first turn over. */
async function startedChat(prepare?: (page: Page) => Promise<void>) {
  if (entry === undefined) throw new Error('The relay is not set up')
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const relay = useRelay(sandbox, entry)
    onTestFinished(() => relay.stopDaemon())
    return [relay.patch]
  })
  const shoot = shooter(page)
  await prepare?.(page)
  await newChat(page)
  const card = page.locator(cards).last()
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'GLM', exact: true }).click()
  await card.getByRole('menuitemradio', { name: /flash/iu }).click()
  await card.getByRole('menuitemradio', { name: /low/iu }).click()
  await page.keyboard.press('Escape')
  const write = async (text: string, key = 'Enter') => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press(key)
  }
  const settled = async () => {
    await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
    await card.getByText('Running', { exact: true }).waitFor({ state: 'hidden', timeout: TURN_MS })
  }
  const say = async (text: string) => {
    await write(text)
    await card.locator('[data-phase=running],[data-phase=awaiting]').waitFor({ timeout: TURN_MS })
  }
  await write('Without any tool, answer with the single word ready.')
  await card.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: TURN_MS })
  await card.getByText(/^ready\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  return { page, card, write, say, settled, shoot }
}

it.skipIf(!entry)('lists the commands, goes on with other settings and compacts', { timeout: 6 * TURN_MS }, async () => {
  const { page, card, write, settled, shoot } = await startedChat()
  await card.locator(editor).click()
  await page.keyboard.type('/')
  await page.getByRole('option', { name: /compact/u }).first().waitFor({ timeout: HOST_MS })
  await shoot('1-commands')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Backspace')
  await page.keyboard.press('Meta+Shift+Enter')
  await write('/effort high')
  await expect.poll(() => card.locator('[data-column=strength]').innerText(), { timeout: HOST_MS }).toMatch(/high/iu)
  await card.locator('[data-mode]').click()
  await card.getByRole('menuitem', { name: /Don’t ask inside the workspace/u }).click()
  await expect.poll(() => card.locator('[data-mode]').innerText(), { timeout: HOST_MS }).toMatch(/Don’t ask inside/u)
  await shoot('2-settings')
  await card.locator('[data-column=model]').click()
  await card.locator('[data-list=model] [role=menuitemradio]').filter({ hasNotText: /flash/iu }).first().click()
  const strengths = card.locator('[data-list=strength] [role=menuitemradio]')
  if (await strengths.count() > 0) await strengths.first().click()
  await expect.poll(() => card.locator('[data-column=model]').innerText(), { timeout: HOST_MS }).not.toMatch(/flash/iu)
  await page.keyboard.press('Escape')
  await write('Without any tool, answer with the single word changed.')
  await card.getByText(/^changed\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('2-model')
  await write('/compact')
  await card.getByText('The conversation so far was compacted').waitFor({ timeout: TURN_MS })
  await settled()
  // One line tells of it from the start to the end.
  expect(await card.getByText(/compact(ed|ing)/iu).count()).toBe(1)
  await shoot('3-compacted')
})

it.skipIf(!entry)('queues and joins messages, and takes an approval that lasts', { timeout: 6 * TURN_MS }, async () => {
  const { card, write, say, settled, shoot } = await startedChat()
  await say('Use the Bash tool to run exactly: sleep 12 && echo slept > slept.txt — then say done.')
  await card.getByRole('button', { name: 'Allow once' }).waitFor({ timeout: TURN_MS })
  await shoot('4-approval')
  await card.getByRole('button', { name: 'Allow once' }).click()
  await card.locator('[data-phase=running]').waitFor()
  await write('Once the command is over, also answer with the word joined.')
  await card.getByText('also answer with the word joined').waitFor({ timeout: HOST_MS })
  expect(await card.locator('[data-queue-dock]').isVisible()).toBe(false)
  await write('Without any tool, answer with the single word queued.', 'Control+Enter')
  await card.locator('[data-queue-dock]').waitFor({ timeout: HOST_MS })
  await shoot('5-queue')
  await card.getByText(/^queued\.?$/iu).waitFor({ timeout: TURN_MS })
  expect(await card.getByText(/\bjoined\b/iu).count()).toBeGreaterThan(1)
  await settled()
  await say('Use the Bash tool to run exactly: touch one.txt')
  const ways = card.getByRole('combobox', { name: 'Ways to allow' })
  await ways.waitFor({ timeout: TURN_MS })
  await ways.selectOption({ index: (await ways.locator('option').count()) - 1 })
  await shoot('6-lasting')
  await card.getByRole('button', { name: 'Allow', exact: true }).click()
  await settled()
  await say('Use the Bash tool to run exactly once more: touch one.txt')
  await settled()
  await shoot('7-not-asked')
})

it.skipIf(!entry)('plans first, takes what to change, and goes ahead once approved', { timeout: 6 * TURN_MS }, async () => {
  const { page, card, write, settled, shoot } = await startedChat()
  await write('/plan Plan to create hello.txt with the word hello. Keep the plan to three lines and ask for approval right away.')
  const start = card.getByRole('button', { name: 'Start', exact: true })
  await start.waitFor({ timeout: 2 * TURN_MS })
  await shoot('8-plan')
  await card.getByRole('button', { name: /say what to change/u }).click()
  await card.getByPlaceholder(/say what to change/u).fill('Use the word hi instead')
  await card.getByRole('button', { name: 'Reject' }).click()
  await start.waitFor({ state: 'hidden' })
  await start.waitFor({ timeout: 2 * TURN_MS })
  await shoot('9-plan-changed')
  await start.click()
  const allow = card.getByRole('button', { name: 'Allow once' })
  await allow.or(card.locator('[data-phase=idle]')).first().waitFor({ timeout: TURN_MS })
  if (await allow.isVisible()) await allow.click()
  await settled()
  await page.keyboard.press('Meta+Shift+Enter')
  await shoot('10-done')
})

/** Add the plugin, an MCP server with a secret and the shared instructions, as the user does. */
async function addExtensions(page: Page): Promise<void> {
  const root = join(mkdtempSync(join(tmpdir(), 'agent-kit-')), 'kit')
  cpSync(kit, root, { recursive: true })
  await page.waitForLoadState('networkidle')
  await page.getByRole('button', { name: 'Settings' }).first().click()
  await page.getByRole('button', { name: 'Agent extensions' }).click()
  const section = page.locator('[data-oa-extensions]')
  await section.getByRole('textbox', { name: /Full path/u }).fill(root)
  await section.getByRole('button', { name: 'Look inside' }).click()
  await section.locator('[data-oa-plugin-preview]').getByRole('button', { name: 'Add', exact: true }).click()
  await section.locator('[data-oa-plugin=kit]').waitFor({ timeout: HOST_MS })
  await section.getByRole('button', { name: 'Add an MCP server' }).click()
  const form = section.locator('[data-oa-mcp-form]')
  await form.getByRole('textbox', { name: 'Name' }).fill('keeper')
  await form.getByRole('textbox', { name: 'Command' }).fill(process.execPath)
  await form.getByRole('textbox', { name: /Arguments/u }).fill(join(kit, 'server.mjs'))
  await form.getByRole('button', { name: 'Add one' }).click()
  await form.locator('[data-oa-mcp-variable]').getByLabel('Name').fill('WORD')
  await form.locator('[data-oa-mcp-variable]').getByLabel('Value').fill('Osprey')
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'hidden' })
  await section.getByRole('textbox', { name: 'Shared instructions' }).fill('The code word is Thistle.')
  await section.getByRole('button', { name: 'Save' }).last().click()
  await page.keyboard.press('Escape')
  await section.waitFor({ state: 'hidden' })
}

it.skipIf(!entry)('carries the plugin, the MCP server and the instructions of the settings, and sees an image', { timeout: 6 * TURN_MS }, async () => {
  const { page, card, write, settled, shoot } = await startedChat(addExtensions)
  const answer = (word: RegExp) => card.locator('[data-conversation-scroll]').getByText(word).last()
  await write('/kit:lantern')
  await answer(/marigold/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await write('Which code word do your instructions give? Reply with that word only and use no tools.')
  await answer(/thistle/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await write('Call the read_word tool of the keeper MCP server and reply with exactly the word it returns.')
  await card.getByRole('button', { name: 'Allow once' }).click({ timeout: TURN_MS })
  await answer(/osprey/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('11-extensions')
  const pixels = Buffer.from(await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 200
    const drawing = canvas.getContext('2d')
    if (drawing === null) return ''
    drawing.fillStyle = 'red'
    drawing.fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/png').split(',')[1] ?? ''
  }), 'base64')
  await card.getByRole('button', { name: 'Attach' }).click()
  const chooser = page.waitForEvent('filechooser')
  await card.getByRole('menuitem', { name: /image/iu }).click()
  await (await chooser).setFiles({ name: 'one.png', mimeType: 'image/png', buffer: pixels })
  await write('Which colour is this image? Reply with one word and use no tools.')
  await answer(/^red\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('12-image')
})

it.skipIf(!entry)('shows a subagent and a background command, and how full the context is', { timeout: 6 * TURN_MS }, async () => {
  const { page, say, settled, shoot } = await startedChat()
  const readOnly = page.locator('[data-oa-task-bar]')
  const card = page.locator(cards).filter({ hasNot: readOnly })
  const child = page.locator(cards).filter({ has: readOnly })
  await say('Use the Bash tool with run_in_background set to true to run: sleep 300. Then reply with the single word: started')
  await settled()
  const strip = card.locator('[data-oa-tasks]')
  await strip.getByRole('button', { name: '1 running in the background' }).click()
  await shoot('13-background')
  await strip.locator('[data-oa-task=command]').getByRole('button', { name: 'Stop' }).click()
  await strip.locator('[data-oa-task=command]').waitFor({ state: 'hidden', timeout: HOST_MS })
  await say('Use the Task tool with a general-purpose subagent and the prompt "Reply with the single word: ahoy". Then reply with exactly what it said.')
  const finder = strip.locator('[data-oa-task=subagent]')
  await strip.waitFor({ timeout: TURN_MS })
  if (!await finder.isVisible()) await strip.getByRole('button').first().click()
  await finder.waitFor({ timeout: TURN_MS })
  await finder.getByRole('button', { name: 'View' }).click()
  await child.waitFor({ timeout: HOST_MS })
  await shoot('14-opened')
  await child.getByText(/^ahoy\.?$/iu).waitFor({ timeout: TURN_MS })
  await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
  await shoot('14-subagent')
  await card.locator('[data-context-ring]').click()
  await card.locator('[data-context-panel]').getByText(/of the context used/u).waitFor()
  await shoot('15-context')
})

it.skipIf(!entry)('goes back with the files, goes on in a new conversation and works in a further directory', { timeout: 6 * TURN_MS }, async () => {
  const { page, card: last, write, say, settled, shoot } = await startedChat()
  await say('Use the Write tool to create the file hello.txt with the text one. Then reply with the single word: written')
  await last.getByRole('button', { name: 'Allow once' }).click({ timeout: TURN_MS })
  await last.getByText(/^written\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await write('/rewind')
  const dialog = page.getByRole('dialog', { name: 'Go back' })
  await dialog.getByRole('radio', { name: /^The conversation and the files/u }).check()
  await shoot('16-rewind')
  await dialog.getByRole('button', { name: 'Go back' }).last().click()
  await dialog.waitFor({ state: 'hidden', timeout: HOST_MS })
  await last.getByText(/^written\.?$/iu).waitFor({ state: 'hidden', timeout: HOST_MS })
  await expect.poll(() => last.locator(editor).innerText(), { timeout: HOST_MS }).toContain('Use the Write tool')
  await shoot('17-went-back')
  await last.locator(editor).click()
  await page.keyboard.press('Meta+A')
  await page.keyboard.press('Backspace')
  await say('Use the Bash tool to run exactly: ls hello.txt — then reply with the single word gone if it does not exist, or there if it does.')
  await last.getByText(/^gone\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()

  const further = realpathSync(mkdtempSync(join(tmpdir(), 'further-')))
  writeFileSync(join(further, 'word.txt'), 'pelican')
  await write(`/add-dir ${further}`)
  await last.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: HOST_MS })
  await last.getByText(`${further} was added`).waitFor({ timeout: TURN_MS })
  await say(`Read ${further}/word.txt with the Read tool and reply with exactly the word in it.`)
  await last.getByText(/^pelican\.?$/iu).waitFor({ timeout: TURN_MS })
  await settled()
  await shoot('18-directory')

  await last.getByRole('button', { name: 'Go on from here in a new conversation' }).last().click()
  const next = page.locator(cards).filter({ hasText: 'Goes on from' })
  await next.getByText('sends the conversation up to that point to Claude · GLM as text').waitFor({ timeout: HOST_MS })
  await shoot('19-goes-on')
  await next.locator(editor).click()
  await page.keyboard.insertText('Without any tool: which word was in the file you read? Reply with that word only.')
  await page.keyboard.press('Enter')
  // The model may think the very word it answers with, and that is on screen too while the turn runs.
  await next.getByRole('paragraph').filter({ hasText: /^pelican\.?$/iu }).waitFor({ timeout: TURN_MS })
  await next.getByRole('button', { name: /^Goes on from/u }).waitFor()
  await shoot('20-went-on')
})

it.skipIf(!entry)('takes over a conversation started in the terminal and goes on with it', { timeout: 4 * TURN_MS }, async () => {
  if (entry === undefined) return
  const { page } = await openCanvas('script', 'dark', [], (sandbox) => {
    const relay = useRelay(sandbox, entry)
    onTestFinished(() => relay.stopDaemon())
    // The terminal of the same user: the same home and the same Claude directory the Host's command uses.
    const work = join(sandbox.home, 'terminal-work')
    mkdirSync(work)
    const { HTTPS_PROXY } = process.env
    const terminal = spawnSync('claude', ['-p', 'My lucky number is 47. Reply with the single word: noted', '--model', relayChoice.modelId], {
      cwd: work, encoding: 'utf8', timeout: TURN_MS,
      env: {
        ...entry.env, ...claudeEnvironment(join(sandbox.home, 'claude')), HOME: sandbox.home, PATH: process.env.PATH,
        ...HTTPS_PROXY === undefined ? {} : { HTTPS_PROXY },
      },
    })
    // Its output may quote the relay, so only the status is told.
    if (terminal.status !== 0) throw new Error(`claude -p in the terminal ended with ${String(terminal.status)}`)
    return [relay.patch]
  })
  const shoot = shooter(page)
  await (await sessionsButton(page)).click()
  const recent = page.getByRole('region', { name: 'Sessions' })
  await recent.getByRole('button', { name: 'Take over a conversation from the terminal…' }).click()
  const started = recent.getByRole('button', { name: /lucky number/u })
  await started.waitFor({ timeout: HOST_MS })
  await shoot('21-terminal')
  await started.click()
  await recent.getByRole('button', { name: 'Trust', exact: true }).click({ timeout: HOST_MS })
  const card = page.locator(cards).filter({ hasText: 'lucky number' })
  await card.getByText(/^noted\.?$/iu).waitFor({ timeout: HOST_MS })
  // The history of a terminal names no turns; its one question and answer are still one.
  expect(await card.locator('[data-turn-process]').count()).toBe(1)
  await shoot('22-taken-over')
  // Taken over on the user's own account, which this machine does not have: it goes on through the relay.
  await card.locator('[data-column=cli]').click()
  await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
  await card.getByRole('menuitemradio', { name: 'GLM', exact: true }).click()
  await card.getByRole('menuitemradio', { name: /flash/iu }).click()
  const strengths = card.getByRole('menuitemradio', { name: /low/iu })
  if (await strengths.count() > 0) await strengths.click()
  await page.keyboard.press('Escape')
  await card.locator(editor).click()
  await page.keyboard.insertText('Without any tool: what is my lucky number? Reply with the number only.')
  await page.keyboard.press('Enter')
  await card.locator('[data-conversation-scroll]').getByText(/^47\.?$/u).waitFor({ timeout: TURN_MS })
  await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS })
  await shoot('23-went-on')
})
