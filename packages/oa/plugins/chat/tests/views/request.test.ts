import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './request.browser.ts'

const open = testPage('https://request.test/', { entry: 'tests/views/request.browser.ts', globalName: 'requests' })
declare global {
  interface Window {
    requests: typeof Fixture
    currentCard: Awaited<ReturnType<typeof Fixture.open>>
    escapedKeys: string[]
  }
}

async function mounted(t: TestContext, kind: Fixture.Scenario, width: number, height: number, failed = false) {
  const { page, errors } = await open()
  t.after(async () => { await page.close(); assert.deepEqual(errors, []) })
  await page.evaluate(async (args) => {
    window.currentCard = await window.requests.open(...args)
    window.escapedKeys = []
    window.addEventListener('keydown', (event) => { if (event.code.startsWith('Key')) window.escapedKeys.push(event.code) })
  }, [kind, width, height, failed] as const)
  return { page, input: page.locator('textarea.input'), card: page.locator('.approval') }
}

for (const kind of ['secret', 'codex'] as const) {
  for (const entry of ['arrive', 'shrink', 'revisit', 'unfold'] as const) {
    if (entry === 'unfold' && kind === 'codex') continue
    test(kind + ' 盖住已聚焦的输入框，阻止误写草稿和误发消息 ' + entry, async (t) => {
      const big = entry === 'shrink'
      const { page, input, card } = await mounted(t, kind, big ? 800 : 260, big ? 660 : 142)
      await input.click()
      await page.keyboard.insertText('原草稿保持不变')
      await page.evaluate(() => window.currentCard.arrive())
      if (big) {
        assert.equal(await input.evaluate(node => node.matches(':focus')), true)
        await page.evaluate(() => window.currentCard.resize(260, 142))
      }
      if (entry === 'revisit') await page.evaluate(() => window.currentCard.revisit())
      if (entry === 'unfold') {
        await card.getByRole('button', { name: '收起' }).click()
        await input.click()
        await card.getByRole('button', { name: '展开' }).click()
      }
      const marker = crypto.randomUUID()
      await page.keyboard.type(marker)
      await card.evaluate((node, text) => {
        const data = new DataTransfer()
        data.setData('text/plain', text)
        const target = (node.getRootNode() as ShadowRoot).activeElement!
        target.dispatchEvent(new ClipboardEvent('paste', { bubbles: true, composed: true, clipboardData: data }))
      }, marker)
      await page.keyboard.insertText(marker)
      const ime = await page.context().newCDPSession(page)
      await ime.send('Input.imeSetComposition', { text: marker, selectionStart: 0, selectionEnd: marker.length })
      await ime.send('Input.insertText', { text: marker })
      await ime.detach()
      await page.keyboard.press('Enter')
      const state = await page.evaluate(() => window.currentCard.read())
      assert.ok(!JSON.stringify(state).includes(marker), '误输入出现在页签存档、普通消息、回答或错误中')
      assert.deepEqual(state.sends, [])
      assert.deepEqual(state.decisions, [])
      assert.equal(state.draft, '原草稿保持不变')
      assert.equal(await page.locator('.composer').evaluate(node => node.hasAttribute('inert')), true)
      // Unfolding leaves the focus where it was clicked for. Everything else ends up on the frame of the card.
      assert.equal(await card.evaluate((node, inside) => node.matches(inside ? ':focus-within' : ':focus'), entry === 'unfold'), true)
      assert.equal(await card.locator('input:focus').count(), 0)
      if (kind === 'secret') assert.equal(await card.locator('input[type=password]').inputValue(), '')
      await page.evaluate(() => { window.escapedKeys = [] })
      await page.keyboard.press('Shift+Meta+KeyD')
      assert.deepEqual(await page.evaluate(() => window.escapedKeys), ['KeyD'])
      await page.evaluate(() => window.currentCard.finish())
      await input.click()
      await input.press('End')
      await page.keyboard.insertText('继续')
      assert.equal(await input.inputValue(), '原草稿保持不变继续')
    })
  }
}

test('八行展开草稿给三按钮计划和提交失败说明让地方，卡大了再长回来', async (t) => {
  const { page, input, card } = await mounted(t, 'claude', 561, 481, true)
  const draft = Array.from({ length: 8 }, (_, i) => '草稿 ' + i).join('\n')
  await input.fill(draft)
  await page.getByRole('button', { name: '展开输入框' }).click()
  await page.evaluate(() => window.currentCard.arrive())
  const controls = card.locator('.answers button')
  for (const [width, height] of [[561, 481], [559, 479], [562, 482], [560, 480]] as const) {
    await page.evaluate(([w, h]) => window.currentCard.resize(w, h), [width, height] as const)
    assert.equal(await page.locator('.composer').evaluate(node => node.hasAttribute('inert')), false)
    assert.equal(await controls.count(), 3)
    assert.ok(await card.evaluate((node) => {
      const head = node.querySelector('.plan-heading')!.getBoundingClientRect()
      const buttons = node.querySelector('.answers')!.getBoundingClientRect()
      const text = node.querySelector('.plan-text')!
      return buttons.top - Math.max(text.getBoundingClientRect().top, head.bottom) >= 3 * parseFloat(getComputedStyle(text).lineHeight) - 1
    }))
    for (const button of await controls.all()) await button.click({ trial: true })
    assert.equal(await input.inputValue(), draft)
  }
  await controls.first().click()
  await page.getByText(/等待回执超时/).waitFor()
  for (const button of await controls.all()) await button.click({ trial: true })
  assert.ok((await card.locator('.plan-text').boundingBox())!.height >= 24)
  const shortened = (await input.boundingBox())!.height
  await page.evaluate(() => window.currentCard.resize(950, 760))
  assert.ok((await input.boundingBox())!.height > shortened)
  assert.equal(await page.locator('.composer').evaluate(node => node.hasAttribute('inert')), false)
  assert.equal(await input.inputValue(), draft)
})

for (const kind of ['codex', 'claude', 'auto'] as const) {
  test(kind + ' 最小卡放大后滚到末句和说明，按钮排在说明之后，Esc 还原', async (t) => {
    const { page, input, card } = await mounted(t, kind, 260, 142)
    await input.click()
    await page.evaluate(() => window.currentCard.arrive())
    await card.getByRole('button', { name: '放大看' }).click()
    const body = card.locator('.plan-text')
    const end = body.getByText('最后一步，确认所有检查完成。')
    await body.focus()
    await page.keyboard.press('PageDown')
    await page.waitForFunction(() => document.querySelector('.oa-chat')!.shadowRoot!.querySelector('.approval')!.scrollTop > 0,
      undefined, { timeout: 1500 })
    await end.scrollIntoViewIfNeeded()
    await end.click({ trial: true })
    const scrolled = await card.evaluate(node => node.scrollTop)
    await page.mouse.wheel(0, -300)
    await page.waitForFunction(top => document.querySelector('.oa-chat')!.shadowRoot!.querySelector('.approval')!.scrollTop < top,
      scrolled, { timeout: 1500 })
    await page.mouse.wheel(0, 1500)
    const warning = card.locator('.plan-detail').filter({ hasText: kind === 'auto' ? /要不要问你/ : /一般什么都不再问你/ })
    if (kind !== 'codex') {
      await warning.click({ trial: true })
      const hint = await warning.boundingBox()
      const controls = await card.locator('.answers').boundingBox()
      assert.ok(hint!.y + hint!.height <= controls!.y)
    }
    for (const button of await card.locator('.answers button').all()) await button.click({ trial: true })
    await page.keyboard.press('Escape')
    await card.getByRole('button', { name: '放大看' }).waitFor()
  })
}

for (const kind of ['tool', 'question', 'short'] as const) {
  test(kind + ' 小卡连点两下不触发下方的停止或发送，半秒后解除鼠标保护', async (t) => {
    const { page, input, card } = await mounted(t, kind, 440, 240)
    await input.fill('写到一半的草稿')
    await page.evaluate(() => window.currentCard.arrive())
    if (kind === 'question') await card.getByRole('radio').click()
    const primary = page.locator('.composer .send')
    assert.equal(await primary.getAttribute('aria-label'), kind === 'short' ? '发送' : '停止')
    const approve = card.locator('.allow')
    const first = (await approve.boundingBox())!
    const behind = (await primary.boundingBox())!
    const height = Math.round(240 + first.y + first.height / 2 - behind.y - behind.height / 2)
    await page.evaluate(h => window.currentCard.resize(440, h), height)
    assert.ok(await page.locator('.composer').evaluate(node => node.hasAttribute('inert')))
    const top = (await approve.boundingBox())!
    const under = (await primary.boundingBox())!
    const x = (Math.max(top.x, under.x) + Math.min(top.x + top.width, under.x + under.width)) / 2
    const y = under.y + under.height / 2
    assert.ok(x > top.x && x < top.x + top.width && x > under.x && x < under.x + under.width)
    assert.ok(y > top.y && y < top.y + top.height)
    await page.mouse.click(x, y)
    await card.waitFor({ state: 'hidden' })
    await page.waitForTimeout(150)
    await page.mouse.click(x, y)
    const state = await page.evaluate(() => window.currentCard.read())
    assert.equal(state.decisions.length, 1)
    assert.deepEqual(state.stopped, [])
    assert.deepEqual(state.sends, [])
    assert.equal(state.draft, '写到一半的草稿')
    await primary.click({ trial: true, timeout: 1500 })
  })
}

test('另一窗口回答后，普通输入框半秒内仍可以继续打字', async (t) => {
  const { page, input } = await mounted(t, 'question', 800, 660)
  await input.fill('已有')
  await page.evaluate(() => window.currentCard.arrive())
  await page.evaluate(() => window.currentCard.finish())
  assert.equal(await input.evaluate(node => node.matches(':focus')), true)
  await page.keyboard.insertText('草稿')
  assert.equal(await input.inputValue(), '已有草稿')
})

test('提交失败后再放大，错误说明也跟着正文滚动', async (t) => {
  const { page, card } = await mounted(t, 'claude', 260, 142, true)
  await page.evaluate(() => window.currentCard.arrive())
  await card.locator('.answers button').first().click()
  const failure = card.locator('.failure')
  await failure.waitFor()
  await card.getByRole('button', { name: '放大看' }).click()
  await failure.scrollIntoViewIfNeeded()
  await failure.click({ trial: true })
  const scrolls = await page.locator('.feedback').evaluate(node => [...node.querySelectorAll('*')]
    .filter(item => getComputedStyle(item).overflowY === 'auto' && item.scrollHeight > item.clientHeight)
    .map(item => item.className))
  assert.deepEqual(scrolls, ['approval'])
  await page.keyboard.press('Escape')
  await card.getByRole('button', { name: '放大看' }).waitFor()
})
