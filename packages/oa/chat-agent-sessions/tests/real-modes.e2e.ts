/**
 * Optional: the modes of the real `claude` and `codex` commands in the whole window, in Chinese and in the card sizes that
 * matter: the menu, the confirmation of one that may not ask, an approval and a plan with the modes to carry it out in.
 * Claude runs with OA_REAL_CLAUDE_GLM=1 behind the owner's relay, Codex with OA_REAL_CODEX=1 against a scripted model.
 */
import { randomBytes } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it, onTestFailed, onTestFinished } from 'vitest'
import { relayEntry, useRelay } from '../../agent-claude/tests/support/glm-relay.ts'
import { fakeResponses } from '../../agent-codex/tests/support/fake-responses.ts'
import { realCodex, useOfflineCodex } from '../../agent-codex/tests/support/offline-codex.ts'
import { cardSizes, resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS
const TURN_MS = 180_000
const HOST_MS = 60_000
const VIEWPORT = { width: 1200, height: 860 }

type Setup = NonNullable<Parameters<typeof openCanvas>[3]>
type Page = Awaited<ReturnType<typeof openCanvas>>['page']
type Card = ReturnType<Page['locator']>

/** What differs between the two in this window. */
interface Subject {
  readonly name: string
  /** Chooses the agent, its connection and a cheap model in the open list. */
  readonly choose: (card: Card) => Promise<void>
  /** A message that ends in something to approve, and two that end in a plan. */
  readonly change: string
  readonly plans: readonly [string, string]
  /** The agent's own switches, in the words of the interface. */
  readonly switches: readonly string[]
  /** What the small print says of the default mode. */
  readonly practice: string
}

/** A plan costs little when it is short and read from nothing. */
const planFor = (name: string) => (
  `Plan how to create ${name} with the text one. The plan is one short line. Do not look at any file. Present it with ExitPlanMode. Once it is approved, write the file and reply with the word done.`
)

async function run(setup: Setup, subject: Subject): Promise<void> {
  const { page: first } = await openCanvas('script', 'dark', [], setup)
  const page = await openAnotherWindow(first, VIEWPORT, { locale: 'zh-CN', deviceScaleFactor: 2 })
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `${subject.name}-${name}.png`) })
  }
  onTestFailed(() => shoot('failed'))
  await newChat(page)
  const card = page.locator(cards).last()
  const inBothSizes = async (name: string, check?: () => Promise<void>) => {
    for (const size of cardSizes.toReversed()) {
      await resizeCard(page, card, size)
      await check?.()
      await shoot(`${name}-${String(size.width)}`)
    }
  }
  const say = async (text: string) => {
    await card.locator(editor).click()
    await page.keyboard.insertText(text)
    await page.keyboard.press('Enter')
  }
  const settled = async () => { await card.locator('[data-phase=idle]').waitFor({ timeout: TURN_MS }) }

  await card.locator(editor).click()
  await card.locator('[data-model-picker]').click()
  await subject.choose(card)
  await page.keyboard.press('Escape')

  const mode = card.locator('[data-mode]')
  await expect.poll(() => mode.getAttribute('aria-label'), { timeout: HOST_MS }).toContain('完全访问')
  const menu = card.getByRole('menu')
  await inBothSizes('1-menu', async () => {
    if (!await menu.isVisible()) await mode.click()
    const names = await menu.getByRole('menuitem').evaluateAll(rows => rows.map(row => Array.from(row.childNodes).find(node => node.nodeType === Node.TEXT_NODE)?.textContent))
    expect(names).toEqual(['每次都问', '工作区内不问', '自动审查', '完全访问'])
    await menu.getByText(subject.practice).waitFor()
    // The menu stays inside the card, whose edge would cut it off, and its last row can be reached.
    const [box, shown] = [await menu.boundingBox(), await card.boundingBox()]
    expect(box !== null && shown !== null && box.x >= shown.x && box.x + box.width <= shown.x + shown.width && box.y >= shown.y).toBe(true)
  })
  await menu.getByRole('menuitem').last().scrollIntoViewIfNeeded()
  await shoot('2-menu-end')
  await menu.getByRole('menuitem', { name: /^自动审查/u }).click()
  const confirmation = page.getByRole('dialog', { name: '切到「自动审查」？' })
  await confirmation.getByText('由另一个模型替你决定').waitFor()
  await shoot('3-confirm')
  await confirmation.getByRole('button', { name: '取消' }).click()
  await expect.poll(() => mode.getAttribute('aria-label')).toContain('完全访问')

  await mode.click()
  await menu.getByRole('menuitem', { name: /^每次都问/u }).click()

  // Planning is chosen beside the mode, before the first message too.
  const switches = card.locator('[data-agent-switches]')
  const planning = card.getByRole('menuitemcheckbox', { name: '计划模式' })
  const mark = card.locator('[data-planning]')
  const isPlanning = (isOn: boolean) => expect.poll(() => mark.count(), { timeout: HOST_MS }).toBe(isOn ? 1 : 0)
  const inMode = (name: string) => expect.poll(() => mode.getAttribute('aria-label'), { timeout: HOST_MS }).toContain(name)
  const switchTo = async (name: RegExp) => {
    await mode.click()
    await menu.getByRole('menuitem', { name }).click()
  }
  const planFirst = async () => {
    await card.getByRole('button', { name: '附件', exact: true }).click()
    await planning.click()
    await isPlanning(true)
  }
  await planFirst()
  await inBothSizes('4-switches', async () => {
    if (!await card.getByRole('dialog', { name: '更多设置' }).isVisible()) {
      await card.locator('[data-model-picker]').click()
      await switches.click()
    }
    await card.locator('[data-agent-switch]').first().waitFor()
    const shown = (await card.locator('[data-agent-switch]').allInnerTexts()).join('\n')
    for (const name of subject.switches) expect(shown).toContain(name)
  })
  await page.keyboard.press('Escape')
  // The toolbar keeps the mark in the smallest card, inside its edge.
  await inBothSizes('5-planning', async () => {
    const [box, shown] = [await mark.boundingBox(), await card.boundingBox()]
    expect(box !== null && shown !== null && box.width > 0 && box.x + box.width <= shown.x + shown.width).toBe(true)
  })
  await inMode('每次都问')

  await say(subject.plans[0])
  const ways = card.locator('[data-approval-choices]')
  await ways.waitFor({ timeout: TURN_MS })
  expect(await ways.locator('option').allInnerTexts()).toEqual(['每次都问', '工作区内不问', '自动审查', '完全访问'])
  // Which one it is stays in sight in the smallest card, whose list has no room for a name.
  const isInSight = (text: string) => async () => {
    const practice = card.locator('[data-approval-lets]')
    expect((await practice.innerText()).startsWith(`${text}：`)).toBe(true)
    const [line, answers] = [await practice.boundingBox(), await ways.boundingBox()]
    expect(line !== null && answers !== null && line.y + 14 < answers.y).toBe(true)
  }
  await inBothSizes('6-plan', isInSight('每次都问'))
  await ways.selectOption({ label: '工作区内不问' })
  await card.getByRole('button', { name: '按计划做' }).click()
  await isPlanning(false)
  await inMode('工作区内不问')
  await settled()
  await shoot('7-carried-out')

  // The next plan goes on in the mode it was asked for in.
  await planFirst()
  await page.keyboard.press('Escape')
  await inMode('工作区内不问')
  await say(subject.plans[1])
  await ways.waitFor({ timeout: TURN_MS })
  await inBothSizes('8-plan-preselected', isInSight('工作区内不问'))
  await card.getByRole('button', { name: '按计划做' }).click()
  await isPlanning(false)
  await inMode('工作区内不问')
  await settled()

  // Turned on and off again: a mode chosen meanwhile leaves it on, and is the one the agent is in afterwards.
  await planFirst()
  await page.keyboard.press('Escape')
  await switchTo(/^每次都问/u)
  await inMode('每次都问')
  await isPlanning(true)
  await mark.click()
  await isPlanning(false)
  await inMode('每次都问')
  await say(subject.change)
  await card.getByRole('button', { name: '拒绝' }).waitFor({ timeout: TURN_MS })
  await inBothSizes('9-approval')
  await card.getByRole('button', { name: '拒绝' }).click()
  await settled()
}

const entry = process.env.OA_REAL_CLAUDE_GLM === '1' ? relayEntry() : undefined

it.skipIf(!entry)('shows the modes of the real claude command', { timeout: 6 * TURN_MS }, async () => {
  if (entry === undefined) return
  let redact = (text: string): string => text
  try {
    await run((sandbox) => {
      const relay = useRelay(sandbox, entry)
      redact = relay.redact
      onTestFinished(() => relay.stopDaemon())
      return [relay.patch]
    }, {
      name: 'claude', switches: [], practice: '读项目外的文件、用 MCP 工具、上网查，都先问你',
      choose: async (card) => {
        await card.getByRole('menuitemradio', { name: 'Claude' }).click({ timeout: HOST_MS })
        await card.getByRole('menuitemradio', { name: 'GLM', exact: true }).click()
        await card.getByRole('menuitemradio', { name: /flash/iu }).click()
        await card.getByRole('menuitemradio', { name: /low/iu }).click()
      },
      change: 'Use the Write tool to create note.txt with the text one. If it is refused, stop and reply with the word done.',
      plans: [planFor('one.txt'), planFor('two.txt')],
    })
  } catch (error) {
    throw new Error(redact(error instanceof Error ? error.stack ?? error.message : String(error)))
  }
})

const codex = process.env.OA_REAL_CODEX === '1' ? realCodex() : undefined

it.skipIf(!codex)('shows the modes of the real codex command', { timeout: 6 * TURN_MS }, async () => {
  if (codex === undefined) return
  const key = `fake-${randomBytes(8).toString('hex')}`
  const fake = await fakeResponses([key])
  onTestFinished(() => fake.close())
  await run((sandbox) => {
    const offline = useOfflineCodex(sandbox, codex, fake.port, key)
    onTestFinished(() => offline.stopDaemon())
    return [offline.patch]
  }, {
    name: 'codex', switches: ['处理速度', '标准'], practice: '命令先在只能看的沙箱里跑',
    choose: async (card) => {
      await card.getByRole('menuitemradio', { name: 'Codex' }).click({ timeout: HOST_MS })
      await card.getByRole('menuitemradio', { name: '官方' }).click()
      expect(await card.getByRole('menu').locator('input').count()).toBe(0)
      await card.getByRole('menuitemradio', { name: /5\.5/u }).first().click()
      await card.getByRole('menuitemradio', { name: /low/iu }).click()
    },
    change: 'RUN touch canvas.txt', plans: ['PLAN', 'PLAN'],
  })
})
