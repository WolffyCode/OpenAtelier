import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import { failureText } from '../../src/client/views/requests/index.ts'
import type * as Fixture from './question.browser.ts'

const openPage = testPage('https://chat.test/', { entry: 'tests/views/question.browser.ts', globalName: 'fixture' })
type Window = {
  fixture: typeof Fixture
  chat: Awaited<ReturnType<typeof Fixture.open>>
  queue: Awaited<ReturnType<typeof Fixture.queue>>
}

async function opened(kind: 'color' | 'secret') {
  const { page, errors } = await openPage()
  await page.evaluate(async (kind) => {
    const root = window as unknown as Window
    root.chat = await root.fixture.open(kind)
  }, kind)
  const form = () => page.evaluate(() => (window as unknown as Window).chat.form())
  const decisions = () => page.evaluate(() => (window as unknown as Window).chat.decisions())
  const call = (name: 'snapshot' | 'remount') => page.evaluate(name => (window as unknown as Window).chat[name](), name)
  return { page, errors, form, decisions, call, card: page.locator('.approval') }
}

test('arrows and digits choose, Enter turns the page and submits, and other typing reaches the composer', async (t) => {
  const { page, errors, form, decisions, card } = await opened('color')
  t.after(() => page.close())
  await page.locator('textarea.input').focus()
  await page.keyboard.type('12')
  assert.equal(await page.locator('textarea.input').inputValue(), '12')
  assert.deepEqual((await form())!.answers[0]!.picked, [])
  await card.locator('[role=radio]').first().focus()
  await page.keyboard.press('ArrowDown')
  assert.deepEqual((await form())!.answers[0]!.picked, [1])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.type('紫')
  assert.deepEqual((await form())!.answers[0], { picked: [], text: '紫' })
  await page.keyboard.press('Enter')
  assert.equal((await form())!.page, 1)
  await page.keyboard.press('Enter')
  assert.deepEqual(await decisions(), [])
  await page.keyboard.press('1')
  assert.deepEqual((await form())!.answers[1]!.picked, [0])
  await page.keyboard.press('Enter')
  const [response] = await decisions()
  assert.deepEqual(response!.behavior === 'allow' && response!.updatedInput!.answers,
    { 颜色: '紫', '按钮用什么颜色？': '蓝色', 第二题: '蓝色' })
  await card.waitFor({ state: 'hidden' })
  assert.deepEqual(errors, [])
})

test('Enter confirms an input method first, and a repeated snapshot does not interrupt it', async (t) => {
  const { page, form, call, card } = await opened('color')
  t.after(() => page.close())
  const input = card.locator('input')
  await input.focus()
  const session = await page.context().newCDPSession(page)
  await session.send('Input.imeSetComposition', { text: 'zi', selectionStart: 2, selectionEnd: 2 })
  await call('snapshot')
  await session.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 229 })
  assert.equal((await form())!.page, 0)
  await session.send('Input.insertText', { text: '紫' })
  assert.equal(await input.inputValue(), '紫')
  assert.equal((await form())!.answers[0]!.text, '紫')
  await page.keyboard.press('Enter')
  assert.equal((await form())!.page, 1)
})

test('a rebuilt view returns to the same page with its answers, and names what is missing', async (t) => {
  const { page, call, card } = await opened('color')
  t.after(() => page.close())
  await card.getByRole('button', { name: '向后翻一题' }).click()
  await card.locator('input').fill('写了一半')
  await call('remount')
  assert.equal(await card.locator('.question-count').textContent(), '2/2')
  assert.equal(await card.locator('input').inputValue(), '写了一半')
  assert.equal(await card.locator('.question-missing').textContent(), '第 1 题还没答')
  assert.equal(await card.getByRole('button', { name: '提交' }).isDisabled(), true)
  const [cardBox, footBox] = await Promise.all([card.boundingBox(), card.locator('.question-foot').boundingBox()])
  assert.ok(footBox!.y + footBox!.height <= cardBox!.y + cardBox!.height)
})

test('a secret answer is masked, says where it will be kept, and survives folding the card', async (t) => {
  const { page, card } = await opened('secret')
  t.after(() => page.close())
  assert.equal(await card.locator('input').getAttribute('type'), 'password')
  const kept = card.getByText('输入时不显示。交出去以后，会留在对话记录里。')
  const [cardBox, keptBox] = await Promise.all([card.boundingBox(), kept.boundingBox()])
  assert.ok(keptBox!.y + keptBox!.height <= cardBox!.y + cardBox!.height)
  assert.equal(await card.locator('.question-missing').isVisible(), false)
  await card.locator('input').fill('private')
  await card.getByRole('button', { name: '收起' }).click()
  assert.equal(await card.getByRole('button', { name: '提交' }).isVisible(), false)
  await card.getByRole('button', { name: '展开' }).click()
  assert.equal(await card.locator('input').inputValue(), 'private')
})

test('reply actions appear and disappear without moving any reply on screen', async (t) => {
  const { page } = await openPage()
  t.after(() => page.close())
  const [initial, ...states] = await page.evaluate(() => (window as unknown as Window).fixture.scrolling())
  assert.equal(initial!.shown, 30)
  assert.deepEqual(states.map(state => state.shown), [0, 0, 30])
  for (const state of states) assert.deepEqual(state.tops, initial!.tops)
})

test('a lost or missing receipt reads as unconfirmed, and a refusal keeps its reason', () => {
  const failure = { name: 'Error', message: 'native reason' }
  assert.match(failureText({ ...failure, code: 'DAEMON_REQUEST_TIMEOUT' }), /15 秒没有回音/)
  assert.match(failureText({ ...failure, code: 'oa:error.disconnected' }), /连接断了/)
  for (const code of ['oa:error.timeout', 'oa:error.disconnected', 'oa:error.unconfirmed', 'oa:error.conflict', 'DAEMON_CONNECTION_LOST']) {
    assert.match(failureText({ ...failure, code }), /无法确认/)
  }
  assert.match(failureText({ ...failure, outcome: 'unknown' }), /无法确认/)
  assert.equal(failureText(failure), '没交成 · native reason')
  for (const message of ['Request failed: A response to this permission request is already being submitted code=handler_error',
    "No pending permission request with id '1'", "No pending Codex app-server permission request with id '1'"]) {
    assert.equal(failureText({ name: 'Error', message, code: 'handler_error' }), '这次回答未被接受 · ' + message)
  }
})

const kinds = ['question', 'tool', 'plan'] as const
type Kind = Parameters<typeof Fixture.queue>[number]

async function queued(...waiting: Kind[]) {
  const { page } = await openPage()
  await page.evaluate(async (waiting) => {
    const root = window as unknown as Window
    root.queue = await root.fixture.queue(...waiting)
  }, waiting)
  const card = page.locator('.approval')
  return {
    page, card,
    answered: () => page.evaluate(() => (window as unknown as Window).queue.answered()),
    waiting: () => page.evaluate(() => (window as unknown as Window).queue.waiting()),
    /** Ready the first card and find its main button. */
    async primary(kind: Kind) {
      if (kind === 'question') await card.locator('[role=radio]').first().click()
      if (waiting.length > 1) await card.first().locator('.allow').click({ trial: true, timeout: 1800 })
      const box = await card.first().locator('.allow').boundingBox()
      return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 }
    },
  }
}

for (const first of kinds) {
  for (const second of kinds) {
    test('a double click on a ' + first + ' leaves the ' + second + ' behind it waiting', async (t) => {
      const { page, card, answered, waiting, primary } = await queued(first, second)
      t.after(() => page.close())
      const { x, y } = await primary(first)
      await page.mouse.dblclick(x, y)
      await page.keyboard.press('Enter')
      await page.keyboard.press('1')
      assert.deepEqual(await answered(), ['0'])
      assert.deepEqual(await waiting(), ['1'])
      if (second === 'question') await card.locator('[role=radio]').first().click()
      await card.locator('.allow').click()
      assert.deepEqual(await answered(), ['0', '1'])
    })
  }
}

test('a request that arrives right after an answer is held too, and one that comes alone is not', async (t) => {
  const { page, card, answered, primary } = await queued('tool')
  t.after(() => page.close())
  assert.equal(await card.evaluate(node => (node as HTMLElement).inert), false)
  const { x, y } = await primary('tool')
  await page.mouse.click(x, y)
  await page.evaluate(() => (window as unknown as Window).queue.ask('tool'))
  await page.mouse.click(x, y)
  assert.deepEqual(await answered(), ['0'])
  await card.locator('.allow').click()
  assert.deepEqual(await answered(), ['0', 'late'])
})

for (const kind of kinds) {
  test('a lost connection locks every button on a ' + kind, async (t) => {
    const { page, card, answered, primary } = await queued(kind)
    t.after(() => page.close())
    const { x, y } = await primary(kind)
    assert.equal(await card.locator('.allow').isEnabled(), true)
    await page.evaluate(() => (window as unknown as Window).queue.disconnect())
    const answers = card.locator('.answers button, .question-close, .question-foot button')
    assert.ok(await answers.count() > 0)
    assert.deepEqual(await answers.evaluateAll(nodes => nodes.filter(node => !(node as HTMLButtonElement).disabled).length), 0)
    await page.mouse.click(x, y)
    assert.deepEqual(await answered(), [])
  })
}

const draft = '一行\n'.repeat(6)
for (const [name, width, height] of [
  ['the default card', 440, 322], ['the smallest card', 260, 142], ['the lowest card', 440, 142],
  ['a wide, low card', 700, 322], ['a large card', 1000, 620],
] as const) {
  test('every answer can be reached beside any draft on ' + name, async (t) => {
    const { page, errors } = await openPage()
    t.after(() => page.close())
    for (const kind of ['secrets', 'resumable', 'plan', 'command'] as const) {
      for (const state of [{}, { draft }, { draft, expanded: true }, { draft, expanded: true, failed: true }]) {
        const found = await page.evaluate(([kind, width, height, state]) =>
          (window as unknown as Window).fixture.layout(kind, { width, height }, state), [kind, width, height, state] as const)
        const where = [kind, width + 'x' + height, JSON.stringify(state)].join(' ')
        if (name === 'the default card' && !('draft' in state) && (kind === 'secrets' || kind === 'resumable')) {
          assert.equal(found.covered, false, where)
        }
        assert.deepEqual(found.unreachable, [], where)
        assert.ok(found.room >= 24, where + ' leaves ' + found.room)
        assert.ok(found.scrolls || !found.overflow, where)
        if (kind === 'secrets') assert.match(found.text, /会留在对话记录里[^]*第 1、2、3 题还没答/)
        if (kind === 'resumable') {
          assert.match(found.text, /完全访问[^]*一般什么都不再问你/)
          // A refused answer was given with the warning in sight. Its reason can take that line on the smallest card.
          assert.ok(found.isWarned || 'failed' in state, where)
        }
      }
    }
    assert.deepEqual(errors, [])
  })
}

test('三张都能先答，先交第三再交第二，失败和回执各归其位', async (t) => {
  const { page, card, answered, waiting } = await queued('question', 'question', 'tool')
  t.after(() => page.close())
  await page.evaluate(() => {
    const { queue } = window as unknown as Window
    queue.hold('2')
    queue.hold('1')
  })
  assert.equal(await card.count(), 3)
  const first = card.first().locator('input')
  await first.fill('写到一半')
  await card.nth(2).locator('.allow').click()
  assert.ok(await card.nth(2).locator('.deny').isDisabled())
  assert.ok(await card.first().getByRole('radio').first().isEnabled())
  await card.nth(1).getByRole('radio').last().click()
  await card.nth(1).locator('.allow').click()
  assert.deepEqual(await answered(), ['2', '1'])
  assert.ok(await card.nth(1).locator('input').isDisabled())
  await first.click()
  await first.press('End')
  await page.evaluate(() => (window as unknown as Window).queue.finish('1', '第二张被拒绝'))
  assert.equal(await card.nth(1).locator('.failure').textContent(), '没交成 · 第二张被拒绝')
  assert.equal(await card.locator('.failure').count(), 1)
  assert.ok(await card.nth(1).locator('.allow').isEnabled())
  assert.ok(await card.nth(2).locator('.allow').isDisabled())
  await page.evaluate(() => (window as unknown as Window).queue.finish('2'))
  await page.keyboard.insertText('接着写')
  assert.equal(await first.inputValue(), '写到一半接着写')
  assert.deepEqual((await waiting()).sort(), ['0', '1'])
  assert.equal(await card.nth(1).getByRole('radio').last().getAttribute('aria-checked'), 'true')
  await card.nth(1).locator('.allow').click()
  assert.deepEqual(await answered(), ['2', '1', '1'])
  assert.deepEqual(await waiting(), ['0'])
})

for (const raw of [0, 1]) {
  test('读不懂的第 ' + (raw + 1) + ' 张只有原文，第三张提交时能答剩下的', async (t) => {
    const { page, card, answered, waiting } = await queued(...(raw ? ['tool', 'raw'] as const : ['raw', 'question'] as const), 'plan')
    t.after(() => page.close())
    const text = card.nth(raw)
    assert.equal(await text.locator('pre').textContent(), JSON.stringify({ 提问: '保留原价吗？' }))
    assert.equal(await text.locator('button,input,textarea,[role=button]').count(), 0)
    await text.click()
    await page.keyboard.press('Enter')
    assert.deepEqual(await answered(), [])
    await page.evaluate(() => (window as unknown as Window).queue.hold('2'))
    await card.nth(2).locator('.allow').click()
    const other = card.nth(1 - raw)
    if (!raw) await other.getByRole('radio').first().click()
    await other.locator('.allow').click()
    assert.deepEqual(await answered(), ['2', String(1 - raw)])
    await page.evaluate(() => (window as unknown as Window).queue.finish('2'))
    assert.deepEqual(await waiting(), [String(raw)])
    assert.equal(await card.locator('button').count(), 0)
  })
}

for (const [width, height, covered] of [[440, 322, false], [260, 322, true], [820, 756, false]] as const) {
  test('三张请求 · ' + width + '：布局和按钮可达，草稿只在放得下时露出', async (t) => {
    const { page, card, answered } = await queued('read', 'raw', 'write')
    t.after(() => page.close())
    await page.evaluate(async ([width, height]) => {
      const { queue } = window as unknown as Window
      await queue.size(width, height)
      queue.hold('2')
    }, [width, height] as const)
    const composer = page.locator('.composer')
    assert.equal(await composer.evaluate(node => node.hasAttribute('inert')), covered)
    const positions = await card.evaluateAll(cards => cards.map((card) => {
      const body = card.querySelector('.request-body')!.getBoundingClientRect()
      const foot = card.querySelector('.answers')?.getBoundingClientRect()
      return { bottom: card.getBoundingClientRect().bottom, side: !!foot && foot.left >= body.right - 1,
        scroll: card.parentElement!.scrollHeight - card.parentElement!.clientHeight }
    }))
    assert.equal(positions[0]!.side, width === 440)
    assert.ok(positions[2]!.scroll <= 1, JSON.stringify(positions))
    if (!covered) assert.ok(positions[2]!.bottom <= (await composer.boundingBox())!.y)
    await card.last().locator('.allow').click({ timeout: 1800 })
    assert.ok(await card.last().locator('.allow').isDisabled())
    await card.first().locator('.deny').click({ timeout: 1800 })
    assert.deepEqual(await answered(), ['2', '0'])
  })
}

test('选过但没交，切回来按回车不会发送草稿，答完主动切回来能接着写', async (t) => {
  const { page, card, answered } = await queued('question')
  t.after(() => page.close())
  await page.evaluate(() => (window as unknown as Window).queue.size(440, 322))
  const input = page.locator('textarea.input')
  await input.fill('草稿')
  await card.getByRole('radio').first().click()
  const revisit = () => page.evaluate(() => (window as unknown as Window).queue.revisit())
  await revisit()
  await page.keyboard.press('Enter')
  assert.deepEqual(await answered(), [])
  assert.equal(await input.inputValue(), '草稿')
  assert.ok(await card.evaluate(node => node.matches(':focus')))
  await card.locator('input').fill('手填')
  await card.locator('input').press('Enter')
  await card.waitFor({ state: 'hidden', timeout: 1800 })
  assert.ok(await page.locator('.feedback').evaluate(node => node.matches(':focus')))
  await page.keyboard.press('Enter')
  assert.equal(await input.inputValue(), '草稿')
  await revisit()
  assert.ok(await input.evaluate(node => node.matches(':focus')))
})

for (const removed of [true, false]) {
  test('多张请求中答题结束只停在外框，后续按键不进下一张或草稿，别窗收走 ' + removed, async (t) => {
    const { page, card, answered } = await queued('secret', 'secret', 'question')
    t.after(() => page.close())
    const input = page.locator('textarea.input')
    const secret = card.first().locator('input')
    await secret.fill('first')
    if (removed) await page.evaluate(() => (window as unknown as Window).queue.remove('0'))
    else await secret.press('Enter')
    await page.keyboard.type('second')
    await page.keyboard.press('Enter')
    assert.equal(await card.count(), 2)
    assert.ok(await page.locator('.feedback').evaluate(node => node.matches(':focus')))
    assert.deepEqual(await card.locator('input').evaluateAll(nodes => nodes.map(n => (n as HTMLInputElement).value)), ['', ''])
    assert.equal(await input.inputValue(), '')
    assert.deepEqual(await answered(), removed ? [] : ['0'])
  })
}

test('多张请求中放大计划只看这张，Esc 还原，别张的答案还在', async (t) => {
  const { page, card } = await queued('question', 'plan', 'tool')
  t.after(() => page.close())
  await card.first().locator('input').fill('还在')
  await card.nth(1).getByRole('button', { name: '放大看' }).click()
  assert.equal(await page.locator('.approval:visible').count(), 1)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.approval:visible').count(), 3)
  assert.equal(await card.first().locator('input').inputValue(), '还在')
})

test('多张请求中敲拼音时别张被收走，切走再回来保留题号和文字', async (t) => {
  const { page, card, answered } = await queued('tool', 'secrets', 'plan')
  t.after(() => page.close())
  const form = card.filter({ has: page.locator('.question-count') })
  await form.getByRole('button', { name: '向后翻一题' }).click()
  const input = form.locator('input')
  await input.fill('写到')
  await input.press('End')
  const ime = await page.context().newCDPSession(page)
  await ime.send('Input.imeSetComposition', { text: 'zhe', selectionStart: 3, selectionEnd: 3 })
  await page.evaluate(() => (window as unknown as Window).queue.remove('0'))
  await ime.send('Input.insertText', { text: '这' })
  assert.equal(await input.inputValue(), '写到这')
  await page.evaluate(() => (window as unknown as Window).queue.revisit())
  assert.equal(await form.locator('.question-count').textContent(), '2/3')
  assert.equal(await input.inputValue(), '写到这')
  await page.keyboard.press('Enter')
  assert.deepEqual(await answered(), [])
})
