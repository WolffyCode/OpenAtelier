/** Where a request goes, and what the pointer and the keyboard reach then. */
import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './request.browser.ts'

const open = testPage('https://place.test/', { entry: 'tests/views/request.browser.ts', globalName: 'requests' })
declare global {
  interface Window {
    requests: typeof Fixture
    currentCard: Awaited<ReturnType<typeof Fixture.open>>
    keys: string[]
    trail: string[]
  }
}

const sizes = { 默认: [440, 322], 矮: [440, 200], 最小: [260, 142] } as const
const drafts = { 空草稿: '', 正在打字: '写到一半', 长草稿: '一行\n'.repeat(9) + '末行' } as const
const kinds = ['tool', 'command', 'question', 'questions', 'secret', 'short', 'claude'] as const

async function mounted(t: TestContext, kind: Fixture.Scenario, [width, height]: readonly [number, number], failed = false) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(async (args) => {
    window.currentCard = await window.requests.open(...args)
    window.keys = []
    window.addEventListener('keydown', (event) => { if (event.code.startsWith('Key')) window.keys.push(event.code) })
    const shadow = document.querySelector('.oa-chat')!.shadowRoot!
    window.trail = []
    const note = () => window.trail.push(shadow.querySelector<HTMLElement>('.composer')!.inert ? 'covered' : 'open')
    new MutationObserver(note).observe(shadow, { subtree: true, attributes: true, attributeFilter: ['inert', 'class'] })
  }, [kind, width, height, failed] as const)
  const shadow = <T>(read: (root: ShadowRoot) => T) => page.evaluate(
    `(${read.toString()})(document.querySelector('.oa-chat').shadowRoot)`) as Promise<T>
  return {
    page, card: page.locator('.approval'), input: page.locator('textarea.input'), primary: page.locator('.composer .send'),
    arrive: () => page.evaluate(() => window.currentCard.arrive()),
    finish: () => page.evaluate(() => window.currentCard.finish()),
    resize: (size: readonly [number, number]) => page.evaluate(([w, h]) => window.currentCard.resize(w, h), size),
    read: () => page.evaluate(() => window.currentCard.read()),
    covered: () => shadow(root => root.querySelector<HTMLElement>('.composer')!.inert),
    focus: () => shadow(root => root.activeElement?.classList[0]),
    async shortcut() {
      await page.evaluate(() => { window.keys = [] })
      await page.keyboard.press('Shift+Meta+KeyD')
      return page.evaluate(() => window.keys)
    },
  }
}

type Mounted = Awaited<ReturnType<typeof mounted>>

/** Its text can be read and every one of its buttons clicked. Beside the input box, three lines show without scrolling. */
async function usable({ card, covered }: Mounted, where: string) {
  const text = await card.evaluate((node, isCovered) => {
    const body = node.querySelector('.request-body')!
    const foot = node.querySelector('.answers,.question-foot')!
    if (isCovered) node.scrollTop = node.scrollHeight
    const { top, bottom } = body.getBoundingClientRect()
    const end = foot.getBoundingClientRect().top
    if (isCovered) return { height: end - bottom, wanted: 0 }
    return { height: Math.min(bottom, end) - top, wanted: Math.min(3 * parseFloat(getComputedStyle(body).lineHeight), body.scrollHeight) }
  }, await covered())
  assert.ok(text.height >= text.wanted - 1, where + ' 正文 ' + text.height + '，要 ' + text.wanted)
  for (const button of await card.locator('.answers button, .question-foot .allow').all()) {
    const hit = await button.evaluate((node) => {
      const { left, top, width, height } = node.getBoundingClientRect()
      return (node.getRootNode() as ShadowRoot).elementFromPoint(left + width / 2, top + height / 2) === node
    })
    assert.ok(hit, where + ' 点不到 ' + await button.textContent())
  }
}

for (const [size, box] of Object.entries(sizes)) {
  for (const kind of kinds) {
    test(`${size} · ${kind}：盖不盖、打字、焦点和快捷键`, async (t) => {
      for (const [name, draft] of Object.entries(drafts)) {
        const where = [size, kind, name].join(' ')
        const m = await mounted(t, kind, box)
        const { page, input, primary, arrive, finish, covered, focus, shortcut, read } = m
        await input.click()
        await page.keyboard.insertText(draft)
        const before = await input.evaluate((node: HTMLTextAreaElement) => { node.setSelectionRange(1, 1); return node.value })
        assert.equal(before, draft)
        const caret = draft ? 1 : 0
        await arrive()
        const isCovered = await covered()
        if (size === '默认') assert.equal(isCovered, false, where)
        if (size === '最小') assert.equal(isCovered, true, where)
        // The first answer is the final one.
        const trail = await page.evaluate(() => window.trail)
        assert.ok(!trail.includes(isCovered ? 'open' : 'covered'), where + ' 先判错了再改 ' + trail.join())
        await usable(m, where)
        assert.deepEqual(await shortcut(), ['KeyD'], where + ' 画布快捷键')

        await page.keyboard.type('zq7')
        await page.keyboard.press('Shift+Enter')
        const typed = draft.slice(0, caret) + 'zq7\n' + draft.slice(caret)
        if (isCovered) {
          assert.equal(await focus(), 'approval', where)
          assert.ok(!JSON.stringify(await read()).includes('zq7'), where + ' 盖住时的字漏了出去')
          assert.equal(await input.inputValue(), draft, where)
        } else {
          assert.equal(await focus(), 'input', where)
          assert.equal(await input.inputValue(), typed, where)
          await primary.click({ trial: true, timeout: 1500 })
          assert.equal(await covered(), false, where + ' 接着打字以后')
          await usable(m, where + ' 接着打字以后')
        }
        await finish()
        assert.equal(await focus(), isCovered ? 'feedback' : 'input', where + ' 收走以后')
        await page.keyboard.insertText('接')
        const resumed = isCovered ? draft : draft.slice(0, caret) + 'zq7\n接' + draft.slice(caret)
        assert.equal(await input.inputValue(), resumed, where + ' 收走以后')
        assert.equal((await read()).draft, resumed)
      }
    })
  }
}

test('连着敲三十个字，中途来了请求，一个不少', async (t) => {
  for (const kind of ['tool', 'questions', 'claude'] as const) {
    const { page, input, arrive } = await mounted(t, kind, sizes.默认)
    await input.click()
    const text = 'abcdefghijklmnopqrstuvwxyz1234'
    const typing = page.keyboard.type(text, { delay: 20 })
    await page.waitForTimeout(150)
    await arrive()
    await typing
    assert.equal(await input.inputValue(), text, kind)
  }
})

test('正打着拼音来了请求，没盖住就接着打，盖住也不丢已经打的', async (t) => {
  for (const [size, expected] of [[sizes.默认, '先写你好'], [sizes.最小, '先写ni']] as const) {
    const { page, input, arrive, finish, read } = await mounted(t, 'tool', size)
    await input.click()
    await page.keyboard.insertText('先写')
    const ime = await page.context().newCDPSession(page)
    await ime.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 })
    await arrive()
    await ime.send('Input.insertText', { text: '你好' })
    assert.equal(await input.inputValue(), expected)
    assert.equal((await read()).draft, expected)
    await finish()
    if (size === sizes.最小) await input.click()
    await input.press('End')
    await page.keyboard.insertText('。')
    assert.equal(await input.inputValue(), expected + '。')
  }
})

test('请求等着时草稿越写越长，输入框自己让，请求始终读得到、点得到', async (t) => {
  for (const [kind, size] of [['tool', [440, 322]], ['claude', [440, 322]], ['claude', [561, 481]], ['command', [440, 322]]] as const) {
    const m = await mounted(t, kind, size)
    await m.input.click()
    await m.arrive()
    await m.page.getByRole('button', { name: '展开输入框' }).click()
    for (let line = 1; line <= 10; line++) {
      await m.page.keyboard.type('第 ' + line + ' 行')
      await m.page.keyboard.press('Shift+Enter')
    }
    assert.equal(await m.covered(), false, kind)
    assert.equal(await m.focus(), 'input', kind)
    await usable(m, kind + ' ' + size)
    await m.primary.click({ trial: true, timeout: 1500 })
    assert.equal((await m.input.inputValue()).split('\n').length, 11)
    const before = (await m.input.boundingBox())!.height
    await m.finish()
    assert.ok((await m.input.boundingBox())!.height > before, kind + ' 收走以后输入框长回来')
  }
})

test('慢发送没有额外提示，请求到达时输入框仍可用', async (t) => {
  const m = await mounted(t, 'tool', sizes.默认)
  await m.input.click()
  await m.page.evaluate(() => window.currentCard.sending())
  assert.equal(await m.page.getByText('发送中…').count(), 0)
  assert.equal(await m.page.locator('.outgoing .bubble').innerText(), '另一句')
  await m.arrive()
  assert.equal(await m.covered(), false)
  await m.page.evaluate(() => window.currentCard.taken())
  assert.equal(await m.covered(), false)
  assert.equal(await m.focus(), 'input')
  assert.ok(!(await m.page.evaluate(() => window.trail)).includes('covered'))
})

test('点过卡里的东西，画布快捷键照常', async (t) => {
  for (const [kind, target] of [['questions', '[role=radio]'], ['tool', '.request-body'], ['claude', '.request-body']] as const) {
    for (const size of [sizes.默认, sizes.最小]) {
      const { card, arrive, shortcut } = await mounted(t, kind, size)
      await arrive()
      await card.locator(target).first().click()
      assert.deepEqual(await shortcut(), ['KeyD'], kind + ' ' + size)
    }
  }
})

test('放开后的头半秒，鼠标点不动输入框那一块', async (t) => {
  const { page, input, primary, arrive, resize, covered } = await mounted(t, 'tool', sizes.最小)
  await arrive()
  await resize(sizes.默认)
  assert.equal(await covered(), false)
  await assert.rejects(primary.click({ trial: true, timeout: 200 }))
  await primary.click({ trial: true, timeout: 1500 })
  await input.click()
  await page.keyboard.insertText('写')
  assert.equal(await input.inputValue(), '写')
})

/**
 * Every way the request, the card or the view can change, by what the user touched last when it happens.
 * Each cell names what has the focus afterwards. Keys go to the box or the field of that name and otherwise nowhere at all.
 */
type Place = 'input' | 'secret' | 'frame' | 'none'
/** `在请求里` is a secret half typed before going on to a button, or only the text clicked or a button reached with Tab. */
const events: Record<string, { 在输入框: Place; 没碰过请求: Place; 在密码框: Place; 在请求里: Place }> = {
  换下一张: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  被收走: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  答完: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  断线: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  断线再接上: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  缩小: { 在输入框: 'frame', 没碰过请求: 'frame', 在密码框: 'secret', 在请求里: 'frame' },
  拉大: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'secret', 在请求里: 'frame' },
  放大再还原: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'secret', 在请求里: 'frame' },
  切走再切回: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  // Nobody touched the request and it is gone: turning to the card means turning to the conversation.
  切走时被收走再切回: { 在输入框: 'input', 没碰过请求: 'input', 在密码框: 'frame', 在请求里: 'frame' },
  切回以后被收走: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  停用再启用: { 在输入框: 'none', 没碰过请求: 'none', 在密码框: 'none', 在请求里: 'none' },
  停用再启用后切走切回: { 在输入框: 'input', 没碰过请求: 'frame', 在密码框: 'frame', 在请求里: 'frame' },
  重建后切走时被收走再切回: { 在输入框: 'input', 没碰过请求: 'input', 在密码框: 'frame', 在请求里: 'frame' },
}

/** What the user did before it happens. The input box is only in reach on a card of the default size. */
const users: { from: keyof (typeof events)[string]; size: keyof typeof sizes; last?: '密码框' | '提交' | '收起' | '只点正文' | '只按 Tab' }[] = [
  { from: '在输入框', size: '默认' }, { from: '没碰过请求', size: '最小' },
  ...(['默认', '最小'] as const).flatMap(size => [
    { from: '在密码框', size, last: '密码框' } as const,
    ...(['提交', '收起', '只点正文', '只按 Tab'] as const).map(last => ({ from: '在请求里', size, last }) as const),
  ]),
]

async function happen({ page, card }: Mounted, event: string, size: keyof typeof sizes, last?: string) {
  const call = (name: 'replace' | 'finish' | 'enlarge' | 'remount' | 'leave' | 'back' | 'disconnect' | 'reconnect') =>
    page.evaluate(name => window.currentCard[name](), name)
  const notice = page.locator('.notice', { hasText: '重新连接中 · 连接断了' })
  switch (event) {
    case '换下一张': return call('replace')
    case '被收走': return call('finish')
    case '答完':
      // Someone elsewhere, or with the question folded, has it answered from another window.
      return last === '密码框' || last === '提交' ? page.keyboard.press('Enter') : call('finish')
    case '断线':
    case '断线再接上':
      assert.equal(await notice.count(), 0)
      await call('disconnect')
      await notice.waitFor()
      if (last && last !== '收起') assert.ok(await card.locator('input[type=password]').isDisabled())
      if (event === '断线') return
      await call('reconnect')
      assert.equal(await notice.count(), 0)
      if (last === '密码框' || last === '提交') assert.equal(await card.locator('input[type=password]').inputValue(), 'half')
      return
    case '缩小': return page.evaluate(([w, h]) => window.currentCard.resize(w, h), sizes.最小)
    case '拉大': return page.evaluate(() => window.currentCard.resize(900, 700))
    case '放大再还原':
      await call('enlarge')
      return page.evaluate(([w, h]) => window.currentCard.resize(w, h), sizes[size])
    case '切走再切回':
      await call('leave')
      return call('back')
    case '切走时被收走再切回':
      await call('leave')
      await call('finish')
      return call('back')
    case '切回以后被收走':
      await call('leave')
      await call('back')
      return call('finish')
    case '停用再启用': return call('remount')
    case '停用再启用后切走切回':
      await call('remount')
      await call('leave')
      return call('back')
    case '重建后切走时被收走再切回':
      await call('remount')
      await call('leave')
      await call('finish')
      return call('back')
    default: throw new Error('No such event: ' + event)
  }
}

for (const [event, places] of Object.entries(events)) {
  test('请求到了以后 · ' + event + '：焦点在哪，字进哪儿', async (t) => {
    await Promise.all(users.map(async ({ from, size, last }) => {
      const place = places[from]
      const where = [event, size, from, last].join(' ')
      const m = await mounted(t, 'secret', sizes[size])
      const { page, card, input, arrive, read } = m
      await input.click()
      await page.keyboard.insertText('草稿')
      await arrive()
      assert.equal(await m.focus(), size === '默认' ? 'input' : 'approval', where + ' 请求刚到')
      const field = card.locator('input[type=password]')
      if (last === '密码框' || last === '提交' || last === '收起') {
        await field.click()
        await page.keyboard.type('half')
      }
      if (last === '提交') {
        await page.keyboard.press('Tab')
        assert.ok(await card.getByRole('button', { name: '提交' }).evaluate(node => node.matches(':focus')), where)
      } else if (last === '收起') await card.getByRole('button', { name: '收起' }).click()
      else if (last === '只点正文') await card.getByText('请输入密钥').click()
      else if (last === '只按 Tab') {
        // From the input box its own buttons come first.
        const reached = card.locator('button:focus')
        for (let presses = 0; presses < 8 && !await reached.count(); presses++) {
          await page.keyboard.press(size === '默认' ? 'Shift+Tab' : 'Tab')
        }
        assert.equal(await reached.count(), 1, where)
      }
      await happen(m, event, size, last)
      const focus = await m.focus()
      const secret = await field.evaluateAll(nodes => nodes.some(node => node.matches(':focus')))
      const reached = secret ? 'secret' : focus && focus !== 'input' ? 'frame' : focus ?? 'none'
      assert.equal(reached, place, where)
      // Past the half second as well, in case something moves the focus late.
      const typed = 'zq7' + crypto.randomUUID()
      const later = typed.slice(8)
      // A short UUID suffix can already be part of a saved agent or draft id.
      const dictated = '口述的最后一段文字'
      const marker = typed + dictated
      await page.keyboard.type(typed.slice(0, 8))
      await page.waitForTimeout(550)
      await page.keyboard.type(later)
      await page.keyboard.insertText(dictated)
      if (place !== 'secret') await page.keyboard.press('Enter')
      const state = await read()
      // Dictation can still reach the field the user came from, and its answer is where that belongs.
      const everything = JSON.stringify(from === '在请求里' ? { ...state, decisions: [] } : state)
      if (place === 'input') {
        // Paseo takes a message while a request waits, so Enter may already have sent the draft on purpose.
        assert.ok(everything.includes(marker), where)
      } else {
        for (const [part, text] of [['开始打字', 'zq7'], ['接着打字', later], ['口述', dictated]] as const) {
          assert.ok(!everything.includes(text), where + ' ' + part + '漏了出去')
        }
        assert.deepEqual([state.draft, state.sends.length], ['草稿', 0], where)
        if (place === 'secret') assert.equal(await field.inputValue(), 'half' + marker, where)
      }
    }))
  })
}

test('最小卡的提交按钮被收走，紧接着的回车不发草稿，也不点别的按钮', async (t) => {
  const { page, card, input, arrive, read } = await mounted(t, 'secret', sizes.最小)
  await input.fill('还没写完')
  await arrive()
  await card.locator('input[type=password]').fill('half')
  await page.keyboard.press('Tab')
  assert.ok(await card.getByRole('button', { name: '提交' }).evaluate(node => node.matches(':focus')))

  const trace = await card.evaluateHandle((node) => {
    const shadow = node.getRootNode() as ShadowRoot
    const events: string[] = []
    const observer = new MutationObserver(() => {
      if (node.isConnected) return
      observer.disconnect()
      events.push('收走 ' + shadow.activeElement?.className)
    })
    observer.observe(node.parentElement!, { childList: true })
    shadow.addEventListener('keydown', event => events.push('按键 ' + (event.target as Element).className), true)
    document.addEventListener('click', () => events.push('点击'), true)
    return events
  })
  // Issue the next key as soon as the request is gone, without waiting for the fixture's two frames.
  await page.evaluate(() => { void window.currentCard.finish() })
  await card.waitFor({ state: 'detached' })
  await page.keyboard.press('Enter')
  assert.deepEqual(await trace.jsonValue(), ['收走 feedback', '按键 feedback'])
  const state = await read()
  assert.deepEqual([state.draft, state.sends.length, state.decisions.length], ['还没写完', 0, 0])
  assert.equal(await input.inputValue(), '还没写完')
})

test('失败原因出现时，正在输入框里打的字一个不少，盖不盖也不变', async (t) => {
  const text = 'abcdefghijklmnopqrstuvwxyz'.repeat(2)
  for (const kind of ['short', 'claude'] as const) {
    for (const height of [255, 265, 275, 280, 290, 300, 322]) {
      const { page, card, input, arrive, covered } = await mounted(t, kind, [440, height], true)
      await arrive()
      if (await covered()) continue
      await page.evaluate(() => window.currentCard.holdAnswer())
      await card.locator('.allow').click()
      await input.click()
      const typing = page.keyboard.type(text, { delay: 5 })
      await page.waitForTimeout(100)
      await page.evaluate(() => window.currentCard.refuse())
      await typing
      await card.locator('.failure').waitFor()
      assert.deepEqual([await input.inputValue(), await covered()], [text, false], kind + ' ' + height)
      await usable({ card, covered } as Mounted, kind + ' ' + height + ' 失败以后').catch((error: Error) => {
        // Three lines were promised for the request as it arrived. The reason may take some of them, but not all.
        if (!/正文/.test(error.message)) throw error
      })
      assert.ok((await card.locator('.request-body').boundingBox())!.height >= 18)
      await page.evaluate(() => window.currentCard.leave())
      await page.evaluate(() => window.currentCard.back())
      assert.equal(await covered(), false, kind + ' ' + height + ' 切回来')
    }
  }
})

test('放大看着计划提交，收起后照样露出输入框', async (t) => {
  const { page, card, arrive, covered } = await mounted(t, 'claude', sizes.默认, true)
  await arrive()
  await page.evaluate(() => window.currentCard.holdAnswer())
  await card.getByRole('button', { name: '放大看' }).click()
  assert.equal(await covered(), true)
  await card.locator('.allow').click()
  assert.equal(await covered(), false)
  await page.evaluate(() => window.currentCard.refuse())
  await usable({ card, covered } as Mounted, '放大后提交失败')
})

test('卡藏着的时候换了请求，露出来时重新判', async (t) => {
  const { page, arrive, covered } = await mounted(t, 'short', [440, 265])
  await arrive()
  assert.equal(await covered(), false)
  await page.evaluate(() => window.currentCard.leave())
  await page.evaluate(() => window.currentCard.replace('claude'))
  await page.evaluate(() => window.currentCard.back())
  assert.equal(await covered(), true)
})

for (const size of ['默认', '最小'] as const) {
  for (const end of ['finish', 'enlarge'] as const) {
    test(`${size}：密码打到一半，请求${end === 'finish' ? '被别的窗口收走' : '随卡放大'}，后半截不进草稿、存档和发出去的话`, async (t) => {
      for (const enter of ['click', 'Tab'] as const) {
        const { page, card, input, arrive, read } = await mounted(t, 'secret', sizes[size])
        await input.click()
        await page.keyboard.insertText('原来的话')
        await arrive()
        const field = card.locator('input[type=password]')
        if (enter === 'click') await field.click()
        else while (!await field.evaluate(node => node.matches(':focus'))) await page.keyboard.press(size === '最小' ? 'Tab' : 'Shift+Tab')
        const [first, second] = [crypto.randomUUID(), crypto.randomUUID()]
        await page.keyboard.type(first)
        await page.evaluate(end => window.currentCard[end](), end)
        await page.keyboard.type(second)
        if (end === 'enlarge') assert.equal(await field.inputValue(), first + second)
        await page.waitForTimeout(550)
        if (end === 'finish') await page.keyboard.type(second)
        if (end === 'finish') await page.keyboard.press('Enter')
        const state = await read()
        assert.ok(!JSON.stringify(state).includes(second) && !JSON.stringify(state).includes(first), size + end + enter)
        assert.deepEqual([state.sends.length, state.draft], [0, '原来的话'])
        await input.click()
        await input.press('End')
        await page.keyboard.insertText('，接着')
        assert.equal((await read()).draft, '原来的话，接着')
      }
    })
  }
}

test('盖住时用键盘或鼠标答完，后面的键哪儿都不进，点一下输入框才接着写', async (t) => {
  for (const kind of ['tool', 'question', 'short'] as const) {
    for (const how of ['keyboard', 'pointer'] as const) {
      const { page, card, input, arrive, read, focus } = await mounted(t, kind, sizes.最小)
      await input.click()
      await page.keyboard.insertText('写了一半')
      await arrive()
      if (kind === 'question') await card.getByRole('radio').click()
      const allow = card.locator('.allow')
      if (how === 'pointer') await allow.click()
      else {
        while (!await allow.evaluate(node => node.matches(':focus'))) await page.keyboard.press('Tab')
        await page.keyboard.press('Enter')
      }
      await card.waitFor({ state: 'hidden' })
      await page.waitForTimeout(120)
      await page.keyboard.press('Enter')
      await page.keyboard.type('zq7')
      await page.waitForTimeout(500)
      await page.keyboard.press('Enter')
      const state = await read()
      assert.deepEqual([state.decisions.length, state.sends.length, state.draft], [1, 0, '写了一半'], kind + how)
      assert.equal(await focus(), 'feedback')
      await input.click()
      await input.press('End')
      await page.keyboard.insertText('，写完')
      assert.equal((await read()).draft, '写了一半，写完')
    }
  }
})

test('交失败的原因跟正文一起滚，正文、按钮和输入框都还在', async (t) => {
  const draft = '一行\n'.repeat(8)
  for (const kind of ['short', 'claude', 'tool', 'secret'] as const) {
    for (const size of [[561, 481], [440, 322], [260, 142]] as const) {
      const m = await mounted(t, kind, size, true)
      const { page, card, input } = m
      const where = kind + ' ' + size
      await input.fill(draft)
      await page.getByRole('button', { name: '展开输入框' }).click()
      await m.arrive()
      if (kind === 'secret') await card.locator('input').fill('x')
      await card.locator('.allow').click()
      const reason = card.locator('.request-body > .failure')
      await reason.waitFor()
      const seen = await card.evaluate((node) => {
        const reason = node.querySelector('.failure')!.getBoundingClientRect()
        const body = node.querySelector('.request-body')!
        const foot = node.querySelector('.answers,.question-foot')!.getBoundingClientRect()
        const head = Math.max(node.getBoundingClientRect().top, 0)
        return { reason: Math.min(foot.top, body.getBoundingClientRect().bottom) - Math.max(reason.top, head),
          line: parseFloat(getComputedStyle(node.querySelector('.failure')!).lineHeight) }
      })
      assert.ok(seen.reason >= seen.line - 1, where + ' 看不到原因 ' + JSON.stringify(seen))
      await usable(m, where)
      if (size[0] !== 260) await m.primary.click({ trial: true, timeout: 1500 })
      await card.locator('.allow').click()
      await reason.waitFor()
      assert.equal(await reason.count(), 1)
    }
  }
})

test('别的提示再长也给正文留一行', async (t) => {
  for (const kind of ['short', 'question', 'secret', 'tool'] as const) {
    const m = await mounted(t, kind, sizes.默认)
    await m.page.evaluate(() => window.currentCard.sending())
    await m.arrive()
    let isOpen = false
    for (let height = 225; height <= 325; height += 5) {
      await m.resize([440, height])
      if (await m.covered()) continue
      isOpen = true
      const [body, line] = await m.card.locator('.request-body').evaluate(node =>
        [(node as HTMLElement).offsetHeight, parseFloat(getComputedStyle(node).lineHeight)] as const)
      assert.ok(body >= line - 1, kind + ' 高 ' + height + ' 正文只剩 ' + body)
    }
    assert.ok(isOpen)
  }
})

test('盖住以后人去了别处，放开时不把焦点抢回来', async (t) => {
  // A click on the empty canvas, a click into another field, and a shortcut that opens one.
  for (const [leave, reached] of [['blank', ''], ['click', 'elsewhere'], ['shortcut', 'elsewhere']] as const) {
    const { page, input, arrive, finish, focus } = await mounted(t, 'tool', sizes.最小)
    await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { id: 'elsewhere' })) })
    await input.click()
    await arrive()
    if (leave === 'blank') await page.mouse.click(700, 600)
    if (leave === 'click') await page.locator('#elsewhere').click()
    if (leave === 'shortcut') await page.locator('#elsewhere').focus()
    await finish()
    assert.equal(await focus(), undefined, leave)
    assert.equal(await page.evaluate(() => document.activeElement?.id), reached, leave)
  }
})

test('请求在页签藏着时被收走，第一次回来停在外框，第二次回来能接着写草稿', async (t) => {
  const { page, input, card, arrive, finish, focus, read } = await mounted(t, 'secret', sizes.默认)
  await input.fill('草稿')
  await arrive()
  await card.locator('input[type=password]').fill('half')
  await page.evaluate(() => window.currentCard.leave())
  await finish()
  await page.evaluate(() => window.currentCard.back())
  assert.equal(await focus(), 'feedback')
  await page.keyboard.type('tail')
  await page.keyboard.press('Enter')
  assert.equal((await read()).sends.length, 0)
  assert.equal(await input.inputValue(), '草稿')
  await page.evaluate(() => window.currentCard.leave())
  await page.evaluate(() => window.currentCard.back())
  assert.equal(await focus(), 'input')
})
