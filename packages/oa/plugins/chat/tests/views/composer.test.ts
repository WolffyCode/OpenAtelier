import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './composer.browser.ts'

const openPage = testPage('https://chat.test/', { entry: 'tests/views/composer.browser.ts', globalName: 'composerFixture' })
declare global {
  interface Window {
    composerFixture: typeof Fixture
    editor: Awaited<ReturnType<typeof Fixture.open>>
  }
}

test('忙时回车插话、⌃↩ 排队，只有显式 interrupt 才打断，等待批准也可排队', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.editor = await window.composerFixture.open() })
  const input = page.locator('textarea.input')
  for (const status of ['running', 'waiting', 'idle'] as const) {
    await page.evaluate(status => window.editor.status(status), status)
    for (const key of ['Enter', 'Control+Enter']) {
      await input.fill(status + key)
      await input.press(key)
    }
  }
  await page.evaluate(() => window.editor.status('running'))
  await input.fill('打断')
  await page.evaluate(() => window.editor.interrupt())
  const sent = await page.evaluate(() => window.editor.sent())
  assert.deepEqual(sent.map(([, text, options]) => [text, options?.activeTurnBehavior]), [
    ['runningEnter', 'steer'], ['runningControl+Enter', 'queue'],
    ['waitingEnter', 'steer'], ['waitingControl+Enter', 'queue'],
    ['idleEnter', 'steer'], ['idleControl+Enter', 'steer'], ['打断', 'interrupt'],
  ])
  assert.equal(new Set(sent.map(([, , options]) => options!.messageId)).size, 7)
  assert.ok(!(await page.evaluate(() => window.editor.calls())).some(call => call.startsWith('cancel/')))
  assert.deepEqual(errors, [])
})

test('已有对话的未确认原文可以和新稿交换，放回时不发送', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.editor = await window.composerFixture.open({ kept: [{ id: 'one', text: '原文', attachments: [], step: 'sent' }], text: '新稿' })
  })
  const input = page.locator('textarea.input')
  const restore = page.getByRole('button', { name: '放回输入框' })
  assert.equal(await restore.count(), 1)
  assert.equal(await page.getByRole('button', { name: '重试第一句' }).count(), 0)
  await restore.click()
  assert.equal(await input.inputValue(), '原文')
  assert.ok((await page.locator('.notice').innerText()).includes('新稿'))
  await restore.click()
  assert.equal(await input.inputValue(), '新稿')
  assert.deepEqual(await page.evaluate(() => window.editor.sent()), [])
  assert.deepEqual(errors, [])
})

test('先发送新句再取回未确认的旧句，不自动补发、不丢旧句', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.editor = await window.composerFixture.open({ kept: [{ id: 'one', text: '未确认', attachments: [], step: 'sent' }] }) })
  const input = page.locator('textarea.input')
  await input.fill('下一句')
  await input.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.editor.sent().map(args => args[1])), ['下一句'])
  const restore = page.getByRole('button', { name: '放回输入框' })
  assert.equal(await restore.count(), 1)
  await restore.click()
  assert.equal(await input.inputValue(), '未确认')
  assert.equal(await restore.count(), 0)
  await input.press('Enter')
  assert.deepEqual(await page.evaluate(() => window.editor.sent().map(args => args[1])), ['下一句', '未确认'])
  assert.deepEqual(errors, [])
})

test('输入法和已消费的 Esc 不停止，展开后第一次收起并保留选区，第二次只停一次', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.editor = await window.composerFixture.open()
    await window.editor.status('running')
  })
  const input = page.locator('textarea.input')
  await input.fill('保留选区和草稿')
  await input.evaluate(node => (node as HTMLTextAreaElement).setSelectionRange(2, 4, 'backward'))
  await page.getByRole('button', { name: '展开输入框' }).click()
  await input.evaluate((node) => {
    for (const options of [{ isComposing: true }, { keyCode: 229 }, { repeat: true }, {}]) {
      const event = new KeyboardEvent('keydown', { ...options, key: 'Escape', cancelable: true, bubbles: true })
      if (!Object.keys(options).length) event.preventDefault()
      node.dispatchEvent(event)
    }
  })
  assert.equal(await page.getByRole('button', { name: '收起输入框' }).count(), 1)
  await input.press('Escape')
  assert.equal(await page.getByRole('button', { name: '展开输入框' }).count(), 1)
  assert.deepEqual(await input.evaluate((node) => {
    const field = node as HTMLTextAreaElement
    return [field.matches(':focus'), field.selectionStart, field.selectionEnd, field.selectionDirection]
  }), [true, 2, 4, 'backward'])
  const cancels = () => page.evaluate(() => window.editor.calls().filter(call => call.startsWith('cancel/')))
  assert.deepEqual(await cancels(), [])
  await input.press('Escape')
  await input.press('Escape')
  assert.equal((await cancels()).length, 1)
  assert.equal(await input.inputValue(), '保留选区和草稿')
  assert.deepEqual(await page.evaluate(() => window.editor.sent()), [])
  assert.deepEqual(errors, [])
})

test('两句都未处理时禁发，编辑不丢字，先放回一份才恢复发送', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.editor = await window.composerFixture.open({ kept: [
      { id: 'one', text: '未发出的', attachments: [], step: 'unsent' }, { id: 'two', text: '待确认的', attachments: [], step: 'sent' }] })
  })
  const input = page.locator('textarea.input')
  const send = page.getByRole('button', { name: '发送', exact: true })
  const hint = page.getByText('上面还有两句没处理，先放回或去掉', { exact: false })
  await input.fill('还在写')
  assert.ok(await send.isDisabled())
  assert.equal(await hint.count(), 1)
  await input.press('Enter')
  await input.press('Control+Enter')
  await page.evaluate(() => window.editor.interrupt())
  assert.deepEqual(await page.evaluate(() => window.editor.sent()), [])
  assert.equal(await input.inputValue(), '还在写')
  await page.getByRole('button', { name: '放回输入框' }).click()
  assert.equal(await input.inputValue(), '还在写\n待确认的')
  assert.ok((await page.locator('.notice').innerText()).includes('未发出的'))
  assert.equal(await hint.count(), 0)
  assert.ok(await send.isEnabled())
  assert.deepEqual(await page.evaluate(() => window.editor.sent()), [])
  assert.deepEqual(errors, [])
})

test('有两份旧稿时去掉一份即解锁，保留另一份和当前输入，不提交', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.editor = await window.composerFixture.open({ text: '第三句', kept: [
      { id: 'one', text: '未发出的', attachments: [], step: 'unsent' }, { id: 'two', text: '待确认的', attachments: [], step: 'sent' }] })
  })
  const send = page.getByRole('button', { name: '发送', exact: true })
  const remove = page.getByRole('button', { name: '去掉', exact: true })
  assert.ok(await send.isDisabled())
  await remove.click()
  assert.ok(await send.isEnabled())
  assert.equal(await page.locator('textarea.input').inputValue(), '第三句')
  assert.equal(await page.locator('.notice span').innerText(), '未发出的')
  await remove.click()
  assert.equal(await remove.count(), 0)
  assert.equal(await page.locator('textarea.input').inputValue(), '第三句')
  assert.deepEqual(await page.evaluate(() => window.editor.sent()), [])
  assert.deepEqual(errors, [])
})

test('切权限被拒、出了提示以后，打字、粘贴、输入法组字都不丢', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  await page.evaluate(async () => { window.editor = await window.composerFixture.open({ text: '旧稿' }) })
  const input = page.locator('textarea.input')
  const problem = page.getByText('不能切换权限', { exact: false })
  const keyboard = await page.context().newCDPSession(page)
  await input.focus()
  await input.press('End')
  const ways = {
    x: () => page.keyboard.press('x'),
    粘贴的一段: () => page.evaluate(() => document.execCommand('insertText', false, '粘贴的一段')),
    你好: async () => {
      await keyboard.send('Input.imeSetComposition', { text: 'nihao', selectionStart: 5, selectionEnd: 5 })
      await keyboard.send('Input.insertText', { text: '你好' })
    },
  }
  let expected = '旧稿'
  for (const [added, type] of Object.entries(ways)) {
    await page.evaluate(() => window.editor.refuse())
    await problem.waitFor()
    await type()
    expected += added
    assert.equal(await input.inputValue(), expected)
    assert.equal(await page.evaluate(() => window.editor.text()), expected)
    assert.equal(await problem.count(), 0)
  }
  assert.deepEqual(errors, [])
})

test('提供方还没查完时不能点重试，查完点一次就建', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const card = await page.evaluateHandle(() => window.composerFixture.reopened())
  const retry = page.getByRole('button', { name: '重试第一句' })
  await retry.waitFor()
  assert.ok(await retry.isDisabled())
  await card.evaluate(c => c.checked())
  await retry.click()
  assert.deepEqual(await card.evaluate(c => c.created()), ['第一句'])
  assert.deepEqual(errors, [])
})

test('归档卡不显示输入框，恢复失败后留在原处重试，恢复后保留草稿', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const archive = await page.evaluateHandle(() => window.composerFixture.archived())
  const input = page.locator('textarea.input')
  const restore = page.getByRole('button', { name: '恢复', exact: true })
  assert.equal(await input.count(), 0)
  await restore.click()
  assert.ok(await restore.isDisabled())
  assert.deepEqual(await archive.evaluate(a => a.status()), { attempts: 1, sent: 0, ready: false })
  await archive.evaluate(a => a.reject())
  await page.getByText('没能恢复', { exact: true }).waitFor()
  assert.equal(await input.count(), 0)
  await restore.click()
  assert.equal(await input.count(), 0)
  assert.ok(await restore.isDisabled())
  assert.deepEqual(await archive.evaluate(a => a.status()), { attempts: 2, sent: 0, ready: false })
  await archive.evaluate(a => a.finish())
  await input.waitFor()
  assert.equal(await input.inputValue(), '保留原文')
  assert.deepEqual(await archive.evaluate(a => a.status()), { attempts: 2, sent: 0, ready: true })
  assert.deepEqual(errors, [])
})

for (const success of [true, false]) {
  test('首句在创建前就可见，输入框留出底边，' + (success ? '落定后只留一句' : '失败时留在对话里，错误和按钮在回答的位置'), async (t) => {
    const { page, errors } = await openPage()
    t.after(() => page.close())
    const editor = await page.evaluateHandle(ok => window.composerFixture.delivery(true, ok ? [] : ['附件.txt']), success)
    const input = page.locator('textarea.input')
    await input.fill('第一句')
    await input.press('Enter')
    const sending = await editor.evaluate(e => e.inspect())
    assert.equal(sending.hidden, false)
    assert.equal(sending.hello, false)
    assert.equal(sending.pending, 1)
    assert.equal(sending.text, '第一句')
    assert.equal(sending.draft, '')
    assert.ok(sending.gap >= 12)
    assert.equal(sending.placeholder, '接着聊')
    assert.equal(sending.status, '工作中 ···')
    assert.equal(sending.stop, true)
    assert.equal(sending.folder, 'workspace')
    assert.equal(sending.notice, '')
    await editor.evaluate((e, success) => e.create(success), success)
    if (success) await editor.evaluate(e => e.arrive('第一句'))
    const after = await editor.evaluate(e => e.inspect())
    assert.equal(after.pending, success ? 0 : 1)
    assert.equal(after.rows, 1)
    assert.equal(after.text, '第一句')
    assert.equal(after.hello, false)
    assert.equal(after.hidden, false)
    assert.equal(after.draft, '')
    assert.equal(after.notice, '')
    assert.equal(after.placeholder, '接着聊')
    assert.deepEqual(after.editor, sending.editor)
    assert.equal(after.status, success ? '工作中 ···' : '')
    assert.deepEqual(after.failure, success ? [] : ['失败', '建对话失败', '重试第一句', '放回输入框', '去掉'])
    if (!success) {
      assert.deepEqual(after.names, ['附件.txt'])
      await page.getByRole('button', { name: '放回输入框' }).click()
      const returned = await editor.evaluate(e => e.inspect())
      assert.deepEqual([returned.hello, returned.hidden, returned.rows, returned.draft, returned.files, returned.placeholder],
        [true, true, 0, '第一句', 1, '说说要做什么'])
      assert.deepEqual([returned.failure, returned.notice], [[], ''])
    }
    assert.deepEqual(errors, [])
  })
}

test('发到后普通文件仍在，和时间线的图片同名只显示一次', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const editor = await page.evaluateHandle(() => window.composerFixture.delivery(false, ['说明.txt', '另一个.txt', '说明.txt', '图.png']))
  const input = page.locator('textarea.input')
  await input.fill('看文件')
  await input.press('Enter')
  assert.deepEqual((await editor.evaluate(e => e.inspect())).names, ['说明.txt', '另一个.txt', '说明.txt', '图.png'])
  await editor.evaluate(e => e.arrive('看文件', '图.png'))
  const after = await editor.evaluate(e => e.inspect())
  assert.equal(after.pending, 0)
  assert.equal(after.rows, 1)
  assert.deepEqual(after.names, ['说明.txt', '另一个.txt', '说明.txt', '图.png'])
  assert.equal(after.text, '看文件')
  assert.deepEqual(errors, [])
})

test('只发普通文件，同一帧落定也有文件名，重开后说明只发了附件', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const editor = await page.evaluateHandle(() => window.composerFixture.delivery(false, ['说明.txt']))
  await editor.evaluate(e => e.fast(''))
  const after = await editor.evaluate(e => e.inspect())
  assert.equal(after.pending, 0)
  assert.equal(after.rows, 1)
  assert.deepEqual(after.names, ['说明.txt'])
  await editor.evaluate(e => e.remount())
  assert.deepEqual((await editor.evaluate(e => e.inspect())).names, ['说明.txt'])
  await editor.evaluate(e => e.reopen())
  const reopened = await editor.evaluate(e => e.inspect())
  assert.deepEqual(reopened.names, [])
  assert.equal(reopened.text, '只发了附件')
  assert.deepEqual(errors, [])
})

test('忙时明确排队，回执前后都不闪气泡，派出后才显示一次', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const editor = await page.evaluateHandle(() => window.composerFixture.delivery(false, ['排队.txt']))
  const input = page.locator('textarea.input')
  await input.fill('等一下')
  await input.press('Control+Enter')
  const waiting = await editor.evaluate(e => e.inspect())
  assert.equal(waiting.draft, '')
  assert.equal(waiting.rows, 0)
  await editor.evaluate(e => e.queued())
  assert.equal((await editor.evaluate(e => e.inspect())).rows, 0)
  await editor.evaluate(e => e.arrive('等一下'))
  const after = await editor.evaluate(e => e.inspect())
  assert.equal(after.rows, 1)
  assert.equal(after.text, '等一下')
  assert.deepEqual(after.names, ['排队.txt'])
  await editor.evaluate(e => e.remount())
  assert.deepEqual((await editor.evaluate(e => e.inspect())).names, ['排队.txt'])
  assert.deepEqual(errors, [])
})

test('建好前可以点停止，收到编号后立即停一次', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const editor = await page.evaluateHandle(() => window.composerFixture.delivery(true))
  const input = page.locator('textarea.input')
  await input.fill('第一句')
  await input.press('Enter')
  const stop = page.getByRole('button', { name: '停止', exact: true })
  await stop.click()
  const waiting = await editor.evaluate(e => e.inspect())
  assert.equal(waiting.status, '正在停止…')
  assert.equal(waiting.cancel, 0)
  assert.ok(await stop.isDisabled())
  await editor.evaluate(e => e.create(true))
  assert.equal((await editor.evaluate(e => e.inspect())).cancel, 1)
  assert.deepEqual(errors, [])
})

test('创建压慢三秒，首句从按下到回答每帧都在，工作提示和输入框位置不变', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const editor = await page.evaluateHandle(() => window.composerFixture.delivery(true))
  const input = page.locator('textarea.input')
  await input.fill('第一句')
  const recording = await page.evaluateHandle(() => {
    const root = document.querySelector('.oa-chat')!.shadowRoot!
    const field = root.querySelector('textarea')!
    const samples: string[] = []
    let frame = 0
    function tick() {
      const position = (selector: string) => {
        const { top, height } = root.querySelector(selector)!.getBoundingClientRect()
        return [top, height]
      }
      const rows = root.querySelectorAll('.userRow')
      const state = [rows.length, rows[0]?.querySelector('.bubble')?.textContent, field.placeholder,
        root.querySelector('.activity')?.textContent, root.querySelector('.notice')?.textContent,
        root.querySelector('.send')?.getAttribute('aria-label'), position('.surface'), position('.below')]
      samples.push(JSON.stringify(state))
      frame = requestAnimationFrame(tick)
    }
    field.addEventListener('keydown', () => { frame = requestAnimationFrame(tick) }, { once: true })
    return () => { cancelAnimationFrame(frame); return [...new Set(samples)] }
  })
  await input.press('Enter')
  // Simulate a delayed creation receipt while the page continues to paint.
  await new Promise(resolve => setTimeout(resolve, 3000))
  await editor.evaluate(async (e) => { await e.create(true); await e.arrive('第一句'); await e.follow() })
  await page.getByText('正在回答', { exact: true }).waitFor()
  const samples = await recording.evaluate(finish => finish())
  assert.equal(samples.length, 1, samples.join('\n'))
  assert.deepEqual(JSON.parse(samples[0]!).slice(0, 6), [1, '第一句', '接着聊', '工作中 ···', '', '停止'])
  assert.deepEqual(errors, [])
})

test('核对出错时不显示重试第一句，没确认送到的原文可放回也可去掉', async (t) => {
  for (const action of ['放回输入框', '去掉']) {
    const { page, errors } = await openPage()
    t.after(() => page.close())
    const card = await page.evaluateHandle(() => window.composerFixture.unchecked())
    await page.getByText('没确认送到', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: '重试第一句' }).count(), 0)
    await page.getByRole('button', { name: action, exact: true }).click()
    assert.equal(await page.locator('textarea.input').inputValue(), action === '去掉' ? '' : '待核对')
    assert.equal(await card.evaluate(c => c.created()), 0)
    await page.getByText('没确认送到', { exact: false }).waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
  }
})

/** The smallest card leaves any conversation 24 pixels, so there the decision has to be scrolled to. */
const smallest = [260, 142] as const
const cardSizes = [[440, 322], [300, 207], [260, 192], [260, 232], [440, 322]] as const

test('第一句没确认送到，除最小的以外各种大小的卡都停在错误和按钮上，往上滚看得到那句话和按先后排的图', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const root = await page.evaluateHandle(() => window.composerFixture.interrupted())
  await page.getByText('对话服务已断开，没确认送到', { exact: true }).waitFor()
  assert.deepEqual(await page.locator('.userRow .sent-files > span').allInnerTexts(), ['一.png', '二.png', '三.png'])
  assert.equal(await page.locator('.notice').innerText(), '')
  for (const [width, height] of cardSizes) {
    const layout = await root.evaluate(async (card, [w, h]) => {
      const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      card.style.width = w + 'px'
      card.style.height = h + 'px'
      await frames()
      const shadow = card.querySelector('.oa-chat')!.shadowRoot!
      const thread = shadow.querySelector('.transcript')!
      const isSeen = (selector: string) => {
        const [box, view] = [shadow.querySelector(selector)!.getBoundingClientRect(), thread.getBoundingClientRect()]
        return box.height > 0 && box.top >= view.top - 1 && box.bottom <= view.bottom + 1
      }
      const isDecisionSeen = isSeen('.outgoing .actions button:not([hidden])')
      const [question, reply, column] = ['.bubble', '.outgoing .markdown', '.column'].map(name => shadow.querySelector(name)!.getBoundingClientRect())
      const isReplyPlace = reply!.top >= question!.bottom && Math.abs(reply!.left - column!.left) < 1
      thread.scrollTop = 0
      await frames()
      const isStartSeen = isSeen('.sent-files > span')
      thread.scrollTop = thread.scrollHeight
      await frames()
      return { isDecisionSeen, isReplyPlace, isStartSeen }
    }, [width, height] as const)
    assert.deepEqual(layout, { isDecisionSeen: true, isReplyPlace: true, isStartSeen: true }, width + '×' + height)
  }
  assert.deepEqual(errors, [])
})

test('带图的第一句在最小的卡里点得到放回，放回后图、输入框和发送按钮都还看得见', async (t) => {
  const { page, errors } = await openPage()
  t.after(() => page.close())
  const root = await page.evaluateHandle(() => window.composerFixture.interrupted())
  await root.evaluate((card, [width, height]) => {
    card.style.width = width + 'px'
    card.style.height = height + 'px'
  }, smallest)
  await page.getByRole('button', { name: '放回输入框' }).click()
  assert.equal(await page.locator('textarea.input').inputValue(), '带图首发')
  await page.getByRole('button', { name: '移除 一.png' }).waitFor()
  for (const size of [smallest, ...cardSizes, smallest]) {
    const hidden = await root.evaluate(async (card, [width, height]) => {
      card.style.width = width + 'px'
      card.style.height = height + 'px'
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      const host = card.querySelector('.oa-chat')!
      const frame = host.getBoundingClientRect()
      return ['.attachment-item', '.input', '.send'].filter((selector) => {
        const box = host.shadowRoot!.querySelector(selector)!.getBoundingClientRect()
        return !box.height || box.top < frame.top || box.bottom > frame.bottom + 1
      })
    }, size)
    assert.deepEqual(hidden, [], size.join('×'))
  }
  assert.deepEqual(errors, [])
})
