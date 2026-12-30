import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './transcript.browser.ts'

declare global {
  interface Window {
    threads: typeof Fixture
    reader: ReturnType<typeof Fixture.reader>
    wentUp(): number
    enlarged: Awaited<ReturnType<typeof Fixture.openedWhileWriting>>
  }
}
const open = testPage('https://transcript.test/', { entry: 'tests/views/transcript.browser.ts', globalName: 'threads' })

test('whatever order a conversation arrives in, the rows on screen are those of a view that starts from there', async () => {
  const { page, errors } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.random(60)), [])
  assert.deepEqual(errors, [])
})

test('an arriving reply touches no other row and measures at most the one it changes, however long the conversation', async () => {
  const { page, errors } = await open()
  for (const turns of [50, 500]) {
    for (const where of ['middle', 'end'] as const) {
      const { most, moved, disturbed, toEnd } = await page.evaluate(args => window.threads.arrive(...args), [turns, where, 'reply'] as const)
      assert.ok(most <= 1, turns + ' ' + where + ' ' + most)
      assert.equal(disturbed, 0)
      if (where === 'middle') assert.equal(moved, 0)
      else assert.ok(toEnd < 1, String(toEnd))
    }
  }
  assert.deepEqual(errors, [])
})

test('older messages do not move the row being read or rebuild any other', async () => {
  const { page, errors } = await open()
  for (const turns of [50, 500]) {
    // The browser keeps the place by itself, except at the very top, which is where older messages are asked for.
    for (const where of ['top', 'middle'] as const) {
      const { moved, disturbed } = await page.evaluate(args => window.threads.arrive(...args), [turns, where, 'older'] as const)
      assert.ok(Math.abs(moved) < 1, turns + ' ' + where + ' ' + moved)
      assert.equal(disturbed, 0)
    }
  }
  assert.deepEqual(errors, [])
})

test('a sent message shows at once below everything, and its real one takes its place without a jump or a double', async () => {
  const { page, errors } = await open()
  const { before, sent, order, both, waiting, real, after, left } = await page.evaluate(() => window.threads.sending())
  assert.ok(before.every(text => text!.includes('问')))
  assert.deepEqual(sent, ['在路上', '图.png'])
  assert.equal(order, 'activity')
  assert.match(both[0]!, /^在路上/)
  assert.equal(both[1], '图.png')
  assert.deepEqual(real, waiting)
  assert.match(after!, /^在路上/)
  assert.equal(left, 0)
  assert.deepEqual(errors, [])
})

test('turns read from history say how they ended and how long they took, as far as that was recorded', async () => {
  const { page, errors } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.reopened()), [
    '2 上 已完成，用时 1m 15s', '4 上 已完成，用时 2.5s', '6 上 失败，用时 3.0s', '8 上 已停止，用时 4.0s',
    // Nothing tells whether this one was cut short.
    '11 上 用时 5.0s',
    '13 下 已停止，用时 6.0s',
    // The agent itself wrote the words that Paseo begins a failure with.
    '17 上 已完成，用时 7.0s', '19 上 用时 8.0s',
    '21 上 用时 <0.1s', '23 上 用时 1m 0s',
  ])
  assert.deepEqual(errors, [])
})

test('each turn keeps its own end as the next one runs, also if it is told late, and a running turn has none', async () => {
  const { page, errors } = await open()
  const [first, second] = ['1 上 用时 3.0s', '3 上 已完成，用时 4.0s']
  assert.deepEqual(await page.evaluate(() => window.threads.ending()), [
    [first], [first, second], [first, second], ['1 上 已停止，用时 3.0s', second], ['1 上 失败，用时 3.0s', '3 上 用时 4.0s'],
  ])
  assert.deepEqual(errors, [])
})

test('a turn gets its line as the question after it arrives, before anything says that the next one began', async () => {
  const { page, errors } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.following()), [[], ['1 上 用时 3.0s']])
  assert.deepEqual(errors, [])
})

test('a piece of text in a turn with thousands of tools looks at none but the last, and the turn still gets its end', async () => {
  const { page, errors } = await open()
  const { counts, lines } = await page.evaluate(() => window.threads.longTurn(3000))
  assert.ok(counts.every(count => count <= 2), JSON.stringify(counts))
  assert.deepEqual(lines, ['上 已完成'])
  assert.deepEqual(errors, [])
})

test('a tool that turns out to be a command is drawn as one, and then stays open as its output grows', async () => {
  const { page, errors } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.turning()), { count: 1, isKept: true, text: true })
  assert.deepEqual(errors, [])
})

test('收到其他对话发来的话，本机的名字打开来源对话，别的主机只显示名字', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  const opened = await page.evaluateHandle(() => window.threads.senderLinks())
  const sources = page.locator('.message-source')
  await sources.nth(1).waitFor()
  assert.deepEqual(await sources.allTextContents(), ['由「查配置」发来', '由「查目录」发来'])
  const local = sources.getByRole('button', { name: '「查配置」', exact: true })
  assert.equal(await local.count(), 1)
  await local.click()
  assert.deepEqual(await opened.jsonValue(), ['local-sender'])
  assert.equal(await sources.nth(1).getByRole('button').count(), 0)
  await sources.getByText('「查目录」', { exact: true }).click()
  assert.deepEqual(await opened.jsonValue(), ['local-sender'])
  assert.deepEqual(errors, [])
})

test('pieces within one frame are drawn once and leave a selection and a pressed copy button alone', async () => {
  const { page, errors } = await open(async (page) => {
    await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  })
  const result = await page.evaluate(() => window.threads.burst())
  assert.deepEqual(result, { draws: 1, text: '后面' + '一片'.repeat(12), kept: '这几', copied: true })
  assert.deepEqual(errors, [])
})

test('any place holds within 24 frames, also among rows that were never drawn, and the user can leave on the way', async () => {
  const { page, errors } = await open()
  for (const share of [0.1, 0.5, 0.9]) {
    const reading = { row: 'one/' + Math.round(2000 * share), offset: -7 }
    const frames = await page.evaluate(async (reading) => {
      window.reader = window.threads.reader(500, { reading })
      const frames = await window.reader.frames()
      await window.reader.settled()
      return frames
    }, reading)
    const place = await page.evaluate(row => window.reader.place(row), reading.row)
    assert.ok(frames <= 24 && Math.abs(place + 7) <= 1, JSON.stringify([share, frames, place]))
    // Reading from there on is not the user's doing.
    assert.deepEqual(await page.evaluate(() => window.reader.reads), [])
  }
  await page.mouse.move(200, 200)
  await page.evaluate(() => { window.reader = window.threads.reader(500, { reading: { row: 'one/1000', offset: 0 } }) })
  await page.mouse.wheel(0, -300)
  await page.waitForTimeout(300)
  const place = await page.evaluate(() => window.reader.place('one/1000'))
  assert.ok(Math.abs(place - 300) <= 1, String(place))
  assert.deepEqual(errors, [])
})

test('a reply that keeps arriving does not draw back a user who slowly scrolls up, and going to the end follows it again', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
    setInterval(() => window.reader.say(), 8)
  })
  await page.mouse.move(200, 200)
  for (let i = 0; i < 15; i++) {
    await page.mouse.wheel(0, -3)
    await page.waitForTimeout(16)
  }
  await page.waitForTimeout(300)
  const [left, reads] = await page.evaluate(() => [window.reader.toEnd(), window.reader.reads] as const)
  assert.ok(left > 40, String(left))
  assert.ok(reads.length >= 1 && reads.at(-1)?.row, JSON.stringify(reads))
  await page.evaluate(() => window.reader.toEndNow())
  await page.waitForTimeout(100)
  const [end, last] = await page.evaluate(() => [window.reader.toEnd(), window.reader.reads.at(-1) ?? null] as const)
  assert.ok(end <= 1, String(end))
  assert.equal(last, null)
  assert.deepEqual(errors, [])
})

test('the row being read stays when the card changes size, and is where the view opens again', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(500)
    await window.reader.settled()
  })
  await page.mouse.move(200, 200)
  await page.mouse.wheel(0, -4000)
  await page.waitForTimeout(400)
  const reading = await page.evaluate(() => window.reader.reads.at(-1)!)
  const place = () => page.evaluate(row => window.reader.place(row), reading.row)
  assert.ok(Math.abs(await place() - reading.offset) <= 1)
  for (const [width, height] of [[280, 300], [900, 700], [440, 400]] as const) {
    await page.evaluate(async ([width, height]) => {
      window.reader.size(width, height)
      await window.reader.settled()
    }, [width, height] as const)
    assert.ok(Math.abs(await place() - reading.offset) <= 1, width + ' ' + await place())
  }
  await page.evaluate(async (reading) => {
    window.reader.dispose()
    window.reader = window.threads.reader(500, { reading })
    await window.reader.settled()
    await window.reader.settled()
  }, reading)
  assert.ok(Math.abs(await place() - reading.offset) <= 1)
  assert.deepEqual(errors, [])
})

test('a tab left while a long reply is being written comes back to the same lines of it, or goes on at the end', async () => {
  const { page, errors } = await open()
  const middle = await page.evaluate(() => window.threads.leftWhileWriting('middle'))
  assert.ok(Math.abs(middle.moved) <= 1, JSON.stringify(middle))
  assert.ok(middle.toEnd > 900, JSON.stringify(middle))
  const end = await page.evaluate(() => window.threads.leftWhileWriting('end'))
  assert.ok(end.toEnd <= 1, JSON.stringify(end))
  assert.deepEqual(errors, [])
})

test('scrolling up in a conversation at rest keeps the place, however many messages came before', async () => {
  const { page, errors } = await open()
  for (const questions of [0, 1, 2, 3, 4, 10, 24, 48]) {
    const seen = await page.evaluate(questions => window.threads.readWhileIdle(questions), questions)
    assert.deepEqual(seen, { isNoted: true, moved: 0 }, String(questions))
  }
  assert.deepEqual(errors, [])
})

test('a card that becomes wider or narrower keeps the words being read in place, in every kind of text', async () => {
  const { page, errors } = await open()
  for (const kind of ['paragraphs', 'list', 'table', 'code', 'question'] as const) {
    for (const isWriting of kind === 'paragraphs' ? [false, true] : [true]) {
      const { moved, isRead } = await page.evaluate(args => window.threads.readWhileResized(...args), [kind, isWriting] as const)
      assert.ok(isRead && moved.every(by => Math.abs(by) <= 1), [kind, isWriting, moved].join(' '))
    }
  }
  assert.deepEqual(errors, [])
})

test('a tab that comes back as its reply goes on shows the words that were read, not the beginning', async () => {
  const { page, errors } = await open()
  for (const how of ['written', 'quiet', 'outOfView', 'neverTold'] as const) {
    const { index, moved, later, scrolled } = await page.evaluate(how => window.threads.backWhileWriting(how), how)
    assert.ok(index > 10)
    assert.ok(Math.abs(moved) <= 1 && Math.abs(later) <= 1, [how, moved, later].join(' '))
    // Put in place once, it does not go back against the user.
    assert.ok(Math.abs(scrolled - 300) <= 1, how + ' ' + scrolled)
  }
  assert.deepEqual(errors, [])
})

test('a tab that comes back while its history is still being drawn shows the rows that were read', async () => {
  const { page, errors } = await open()
  const { isFilling, moved } = await page.evaluate(() => window.threads.backWhileFilling())
  assert.ok(isFilling)
  assert.ok(Math.abs(moved) <= 1, String(moved))
  assert.deepEqual(errors, [])
})

test('the line put above a reply as it is finished does not move the words being read, also in a tab that was left', async () => {
  const { page, errors } = await open()
  for (const how of ['left', 'scrolled', 'placed'] as const) {
    const { moved, added } = await page.evaluate(how => window.threads.finishedWhileRead(how), how)
    assert.equal(added, 1, how)
    assert.ok(Math.abs(moved) <= 1, how + ' ' + moved)
  }
  assert.deepEqual(errors, [])
})

test('a tab left at a row that is gone meanwhile comes back to the beginning of the next', async () => {
  const { page, errors } = await open()
  const { before, count, next } = await page.evaluate(() => window.threads.goneWhileLeft())
  assert.ok(Math.abs(before + 500) <= 1, String(before))
  assert.equal(count, 160)
  assert.ok(Math.abs(next) <= 1, String(next))
  assert.deepEqual(errors, [])
})

test('a place that is not among the first rows read opens at the end and is not forgotten by looking', async () => {
  const { page, errors } = await open()
  const [end, reads] = await page.evaluate(async () => {
    window.reader = window.threads.reader(100, { reading: { row: 'one/5', offset: 0 }, from: 200, serve: 'nothing' })
    await window.reader.settled()
    window.reader.dispose()
    return [window.reader.toEnd(), window.reader.reads] as const
  })
  assert.ok(end <= 1, String(end))
  assert.deepEqual(reads, [])
  assert.deepEqual(errors, [])
})

test('a view opens with what fits on screen and draws the rest later, without moving what is read', async () => {
  const { page, errors } = await open()
  for (const reading of [undefined, { row: 'one/2000', offset: 0 }]) {
    const { opening, steps } = await page.evaluate((reading) => {
      window.reader = window.threads.reader(1000, reading && { reading })
      return window.reader.filling()
    }, reading)
    assert.equal(opening, 60)
    assert.ok(steps.length > 3, String(steps.length))
    // The first two frames find the place.
    const tops = steps.slice(3).map(({ top }) => top)
    assert.ok(Math.max(...tops) - Math.min(...tops) <= 1, JSON.stringify(tops))
    assert.equal(await page.evaluate(() => new Set(window.reader.texts()).size > 1000 && window.reader.count()), 4000)
  }
  // Nor does it hold on to a user who turns the wheel at once.
  await page.mouse.move(200, 200)
  await page.evaluate(() => { window.reader = window.threads.reader(1000) })
  await page.mouse.wheel(0, -600)
  await page.evaluate(() => window.reader.settled())
  const left = await page.evaluate(() => window.reader.toEnd())
  assert.ok(Math.abs(left - 600) < 60, String(left))
  // A view that is taken away while it fills stays as it was.
  const [before, after] = await page.evaluate(async () => {
    window.reader = window.threads.reader(1000)
    window.reader.dispose()
    const before = window.reader.count()
    await new Promise(resolve => setTimeout(resolve, 100))
    return [before, window.reader.count()]
  })
  assert.deepEqual([before, after], [60, 60])
  assert.deepEqual(errors, [])
})

test('a card filled off the screen is in its place when it comes into view', async () => {
  const { page, errors } = await open()
  for (const reading of [undefined, { row: 'one/2000', offset: -20 }]) {
    const [end, place] = await page.evaluate(async (reading) => {
      window.reader = window.threads.reader(1000, reading && { reading })
      window.reader.move(-6000)
      await window.reader.settled()
      window.reader.move(0)
      await window.reader.settled()
      return [window.reader.toEnd(), window.reader.place('one/2000')] as const
    }, reading)
    if (reading) assert.ok(Math.abs(place + 20) <= 1, String(place))
    else assert.ok(end <= 1, String(end))
  }
  assert.deepEqual(errors, [])
})

test('a place near the end that cannot be reached while the card is off the screen is reached as it comes into view', async () => {
  const { page, errors } = await open()
  const [hidden, shown, end] = await page.evaluate(async () => {
    window.reader = window.threads.reader(100, { reading: { row: 'one/395', offset: 0 } })
    window.reader.move(-6000)
    await window.reader.settled()
    const hidden = window.reader.place('one/395')
    window.reader.move(0)
    await window.reader.settled()
    return [hidden, window.reader.place('one/395'), window.reader.toEnd()] as const
  })
  assert.ok(hidden > 5, 'the heights expected must leave the place out of reach: ' + hidden)
  assert.ok(Math.abs(shown) <= 1 && end > 8, JSON.stringify([shown, end]))
  assert.deepEqual(errors, [])
})

test('a jump from a place nobody has scrolled from is not taken back, near or far, and is where the view opens next', async () => {
  const { page, errors } = await open()
  for (const [turns, row] of [[100, 40], [100, 197], [100, 390], [1000, 40]] as const) {
    const [place, reads] = await page.evaluate(async ([turns, row]) => {
      window.reader = window.threads.reader(turns, { reading: { row: 'one/200', offset: 0 } })
      await window.reader.settled()
      // Finding text in the page scrolls like this, and tells the page nothing else.
      window.reader.show('one/' + row)
      await window.reader.settled()
      return [window.reader.place('one/' + row), window.reader.reads] as const
    }, [turns, row] as const)
    assert.ok(place >= -1 && place < 400, JSON.stringify([turns, row, place]))
    assert.equal(reads.length, 1)
    assert.notEqual(reads[0]?.row, 'one/200')
  }
  assert.deepEqual(errors, [])
})

test('a jump from the end or the middle stays, also if the part it brings into view says so before the view has scrolled', async () => {
  const { page, errors } = await open()
  for (const reading of [undefined, { row: 'one/200', offset: 0 }]) {
    for (const row of ['one/40', 'one/390', 'one/205']) {
      const [place, reads] = await page.evaluate(async ([reading, row]) => {
        window.reader = window.threads.reader(100, reading && { reading })
        await window.reader.settled()
        window.reader.jump(row!)
        await window.reader.settled()
        return [window.reader.place(row!), window.reader.reads] as const
      }, [reading, row] as const)
      assert.ok(place >= -1 && place < 400, JSON.stringify([reading, row, place]))
      assert.equal(reads.length, 1, JSON.stringify([reading, row, reads]))
    }
  }
  assert.deepEqual(errors, [])
})

test('a jump is not taken back by what is told in the same frame', async () => {
  const { page, errors } = await open()
  for (const row of ['one/1', 'one/205']) {
    const [place, reads] = await page.evaluate(async (row) => {
      window.reader = window.threads.reader(100)
      await window.reader.settled()
      await window.reader.jumpWithinFrame(row)
      await window.reader.settled()
      return [window.reader.place(row), window.reader.reads] as const
    }, row)
    assert.ok(place >= -1 && place < 400, JSON.stringify([row, place]))
    assert.equal(reads.length, 1, JSON.stringify([row, reads]))
  }
  assert.deepEqual(errors, [])
})

test('a jump is not taken back by a reply that arrives before anything tells of it', async () => {
  const { page, errors } = await open()
  const [place, reads] = await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
    window.reader.show('one/205')
    window.reader.say()
    await window.reader.settled()
    return [window.reader.place('one/205'), window.reader.reads] as const
  })
  assert.ok(place >= -1 && place < 400, String(place))
  assert.equal(reads.length, 1, JSON.stringify(reads))
  assert.deepEqual(errors, [])
})

test('what becomes shorter below takes the view back without the place being forgotten', async () => {
  const { page, errors } = await open()
  const [before, after, reads] = await page.evaluate(async () => {
    window.reader = window.threads.reader(100, { reading: { row: 'one/399', offset: 0 } })
    await window.reader.settled()
    const root = document.querySelector('div')!.shadowRoot!.querySelector('.transcript')!
    const before = root.scrollTop
    const last = [...root.querySelectorAll<HTMLElement>('.markdown')].at(-1)!
    Object.assign(last.style, { height: '4px', overflow: 'hidden' })
    await window.reader.settled()
    window.reader.dispose()
    return [before, root.scrollTop, window.reader.reads] as const
  })
  assert.ok(after < before, before + ' ' + after)
  assert.deepEqual(reads, [])
  assert.deepEqual(errors, [])
})

test('a jump away from a reply that keeps arriving stays, and going to the end follows it again', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
    setInterval(() => window.reader.say(), 8)
  })
  for (const row of ['one/40', 'one/205', 'one/370']) {
    await page.waitForTimeout(200)
    const following = await page.evaluate(() => window.reader.toEnd())
    assert.ok(following < 100, row + ' ' + following)
    await page.evaluate(row => window.reader.show(row), row)
    await page.waitForTimeout(300)
    const [place, reads] = await page.evaluate(row => [window.reader.place(row), window.reader.reads] as const, row)
    assert.ok(place >= -1 && place < 400, JSON.stringify([row, place]))
    assert.ok(reads.at(-1)?.row, JSON.stringify([row, reads]))
    await page.evaluate(() => window.reader.toEndNow())
  }
  assert.deepEqual(errors, [])
})

test('the button that Tab reaches from a place nobody has scrolled from stays in view', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100, { reading: { row: 'one/200', offset: 0 } })
    await window.reader.settled()
  })
  await page.keyboard.press('Tab')
  await page.waitForTimeout(400)
  const [top, bottom] = await page.evaluate(() => {
    const button = document.querySelector('div')!.shadowRoot!.activeElement!
    const root = button.closest('.transcript')!.getBoundingClientRect()
    const box = button.getBoundingClientRect()
    return [box.top - root.top, box.bottom - root.bottom]
  })
  assert.ok(top! >= -1 && bottom! <= 1, JSON.stringify([top, bottom]))
  assert.deepEqual(errors, [])
})

test('reaching the top reads page after page to the very first message, each once and in order', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100, { from: 280 })
    await window.reader.settled()
  })
  assert.equal(await page.evaluate(() => window.reader.asked()), 0)
  await page.mouse.move(200, 200)
  for (let i = 0; i < 80 && await page.evaluate(() => window.reader.count()) < 400; i++) {
    await page.mouse.wheel(0, -900)
    await page.waitForTimeout(60)
  }
  assert.equal(await page.evaluate(() => window.reader.asked()), 7)
  const texts = await page.evaluate(() => window.reader.texts())
  const questions = texts.flatMap(text => /第 (\d+) 问/.exec(text!)?.[1] ?? [])
  assert.deepEqual(questions.map(Number), Array.from({ length: 100 }, (_, n) => n))
  assert.equal(await page.locator('.older').isVisible(), false)
  assert.equal(await page.getByRole('button', { name: '回到底部' }).isVisible(), true)
  assert.deepEqual(errors, [])
})

test('what is read at the very top stays put as a page arrives above it, and as the button for more goes away', async () => {
  const { page, errors } = await open()
  const drifts = await page.evaluate(async () => {
    window.reader = window.threads.reader(30, { from: 60 })
    await window.reader.settled()
    const drifts: number[] = []
    for (const count of [100, 120]) {
      window.reader.scrollTo(0)
      drifts.push(await window.reader.drift(() => window.reader.count() === count))
    }
    return drifts
  })
  assert.ok(drifts.every(drift => drift <= 1), JSON.stringify(drifts))
  assert.equal(await page.getByRole('button', { name: '回到底部' }).isVisible(), true)
  assert.deepEqual(errors, [])
})

test('older messages that could not be read say why and wait for a click, and reading nothing new does not go on forever', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    // Too short to scroll, so it asks by itself.
    window.reader = window.threads.reader(11, { from: 40, serve: 'error' })
    await window.reader.settled()
  })
  const older = page.locator('.older')
  assert.equal(await older.textContent(), '没读出来 · 读历史失败 · 点一下重试')
  assert.equal(await page.evaluate(() => window.reader.asked()), 1)
  // Scrolling about does not ask again either.
  await page.evaluate(() => window.reader.size(440, 60))
  await page.mouse.move(200, 30)
  await page.mouse.wheel(0, -40)
  await page.waitForTimeout(200)
  assert.equal(await page.evaluate(() => window.reader.asked()), 1)
  await page.evaluate(() => { window.reader.serve('page') })
  await older.click()
  await page.waitForTimeout(150)
  assert.deepEqual(await page.evaluate(() => [window.reader.asked(), window.reader.count()]), [2, 44])
  assert.equal(await older.isVisible(), false)
  await page.evaluate(async () => {
    window.reader = window.threads.reader(11, { from: 40, serve: 'nothing' })
    await window.reader.settled()
  })
  assert.equal(await page.evaluate(() => window.reader.asked()), 1)
  assert.deepEqual(errors, [])
})

test('the button to the end shows only away from it, takes no room, and brings the view back to follow', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
  })
  const down = page.getByRole('button', { name: '回到底部' })
  assert.equal(await down.isVisible(), false)
  const height = () => page.evaluate(() => document.querySelector('body > div')!.shadowRoot!.querySelector('.transcript')!.scrollHeight)
  await page.mouse.move(200, 200)
  await page.mouse.wheel(0, -500)
  await down.waitFor()
  const before = await height()
  await down.click()
  await page.waitForTimeout(100)
  assert.equal(await down.isVisible(), false)
  assert.equal(await height(), before)
  await page.evaluate(async () => { window.reader.say(); await window.reader.settled() })
  assert.ok(await page.evaluate(() => window.reader.toEnd()) <= 1)
  assert.deepEqual(errors, [])
})

test('a record that cannot be drawn is shown as it came, and the messages around and after it as ever', async () => {
  const { page, errors } = await open()
  const results = await page.evaluate(() => window.threads.unreadable())
  assert.equal(results.length, 4)
  for (const result of results) {
    assert.deepEqual(result, {
      opening: ['前面', 'tool_call', '后面'], isWhole: true,
      arrived: ['前面', 'tool_call', '后面', '新来的'], isOpen: true,
      repaired: ['前面', '读取 · 执行中 · a.ts', '后面', '新来的'],
    })
  }
  // Each is reported once, not again with every update.
  assert.equal(errors.length, 4)
})

test('a selection dragged up and Shift with Space leave the end while a reply keeps arriving', async () => {
  const { page, errors } = await open()
  const start = () => page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
  })
  const arrive = () => page.evaluate(() => {
    const { reader } = window
    setInterval(() => reader.say(), 8)
  })
  // The view goes on down with the reply until it is left, so how far it went up counts from the lowest place it reached.
  const watch = () => page.locator('.transcript').evaluate((node) => {
    let lowest = node.scrollTop
    node.addEventListener('scroll', () => { lowest = Math.max(lowest, node.scrollTop) })
    window.wentUp = () => lowest - node.scrollTop
  })
  const wentUp = () => page.evaluate(() => window.wentUp())
  const leaves = () => page.waitForFunction(() => window.wentUp() > 200)
  await start()
  await watch()
  const box = (await page.locator('.markdown p').last().boundingBox())!
  await page.mouse.move(box.x + 60, box.y + 8)
  await page.mouse.down()
  await arrive()
  await page.mouse.move(200, 100)
  await page.mouse.move(200, -40)
  await leaves()
  assert.ok(await page.evaluate(() => getSelection()!.toString().length) > 0)
  await page.mouse.up()
  const left = await wentUp()
  await page.waitForTimeout(300)
  assert.ok(await wentUp() >= left)

  await start()
  await page.locator('.transcript').evaluate((node) => { node.tabIndex = -1; node.focus() })
  await arrive()
  await page.waitForTimeout(100)
  await watch()
  await page.keyboard.press('Shift+Space')
  await leaves()
  await page.waitForTimeout(300)
  assert.ok(await wentUp() > 200)
  assert.deepEqual(errors, [])
})

test('a press without leaving goes on following, also if its release was never told', async () => {
  const { page, errors } = await open()
  await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
  })
  await page.mouse.move(200, 200)
  for (const isTold of [true, false]) {
    // The first listener on the window keeps the release from all others.
    if (!isTold) await page.evaluate(() => window.addEventListener('pointerup', event => event.stopImmediatePropagation(), { capture: true, once: true }))
    await page.mouse.down()
    await page.evaluate(() => { for (let i = 0; i < 5; i++) window.reader.say() })
    assert.ok(await page.evaluate(() => window.reader.toEnd()) > 8)
    await page.mouse.up()
    await page.mouse.move(isTold ? 210 : 220, 210)
    // Nothing else arrives that could bring the view back.
    await page.waitForFunction(() => window.reader.toEnd() <= 1)
  }
  assert.deepEqual(errors, [])
})

test('a press just after the view moved by itself is not taken for the user scrolling away', async () => {
  const { page, errors } = await open()
  const reads = await page.evaluate(async () => {
    window.reader = window.threads.reader(100)
    await window.reader.settled()
    const root = document.querySelector('div')!.shadowRoot!.querySelector('.transcript')!
    window.reader.say()
    // The scroll event for that move is still to come.
    root.dispatchEvent(new PointerEvent('pointerdown'))
    window.reader.say()
    await new Promise<void>(resolve => root.addEventListener('scroll', () => resolve(), { once: true }))
    window.dispatchEvent(new PointerEvent('pointerup'))
    await window.reader.settled()
    return window.reader.reads
  })
  assert.deepEqual(reads, [])
  assert.ok(await page.evaluate(() => window.reader.toEnd()) <= 1)
  assert.deepEqual(errors, [])
})

test('a reply without its text leaves the messages around it in place', async () => {
  const { page } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.wordless()), ['前面', 'assistant_message', '后面'])
})

test('pictures of a reply and of sent messages are read as they come into view, by their row, and leave the view in its place', async () => {
  const { page, errors } = await open()
  const row = 'one/123'
  assert.deepEqual(await page.evaluate(() => window.threads.pictures()), {
    seen: [{ row: 'one/122', attachmentId: 'last' }, { row, src: 'file:///tmp/a%20b.png' }, { row, src: 'gone.png' }, { row, src: 'odd.png' }].map(ref => JSON.stringify(ref)),
    toEnd: 0, text: '画好了没了图片不在了 怪 网上的 连着', size: [408, 306],
    // The text goes on in the paragraph of the last pictures.
    isKept: true, again: [],
    above: [{ row: 'one/1', attachmentId: 'gone' }, { row: 'one/1', attachmentId: 'sent' }].map(ref => JSON.stringify(ref)), sent: 'gone.png图片不在了', count: 1,
  })
  assert.deepEqual(errors, [])
})

test('a picture whose reading broke off is read again once connected or back in view, and one that is gone is not', async () => {
  const { page, errors } = await open()
  assert.deepEqual(await page.evaluate(() => window.threads.brokenPictures()), { drawn: 0, counts: {
    打开: 1, 断了: 1, 连上了: 2, 读着时又连上一次: 2, 那次读断了: 3, 滚远了才连上: 3, 再滚回来: 4, 真没了: 4,
  } })
  assert.deepEqual(errors, [])
})

test('a large image opened while the small one is read again stays open, and the small one keeps the focus', async () => {
  const { page, errors } = await open()
  const seen = await page.evaluate(() => window.threads.openedWhileRead())
  assert.deepEqual(seen, { isOpen: true, isLargeSeen: true, isFocused: true, isSmallSeen: true })
  assert.deepEqual(errors, [])
})

test('a large image stays above the page while the reply goes on beside the small one or takes it out of view', async () => {
  const { page, errors } = await open()
  const look = () => page.evaluate(() => window.enlarged.look())
  const write = (text: string) => page.evaluate(text => window.enlarged.write(text), text)
  for (const [text, isSmallHeld] of [[' 后面还有字', true], [' 后面还有字' + '\n\n又一段。'.repeat(60), false]] as const) {
    await page.evaluate(async () => { window.enlarged = await window.threads.openedWhileWriting() })
    await write(text)
    assert.deepEqual(await look(), { isAbove: true, isLargeSeen: true, isSmallHeld, isFocused: false })
    await page.keyboard.press('Escape')
    await page.locator('dialog').waitFor({ state: 'detached' })
    assert.equal((await look()).isFocused, true)
  }
  assert.deepEqual(errors, [])
})

test('a large image closes as its tab or card is hidden, and opens above the page again', async () => {
  const { page, errors } = await open()
  for (const isTaken of [true, false]) {
    const seen = await page.evaluate(isTaken => window.threads.hiddenWhileEnlarged(isTaken), isTaken)
    // Taken out of the page nothing keeps the focus. The canvas gives it to the tab that is selected.
    assert.deepEqual(seen, { before: [true], hidden: [], shown: [], isFocused: !isTaken, again: [true] })
  }
  assert.deepEqual(errors, [])
})

test('pictures that take their room late leave the view at the end or the row being read in place', async () => {
  const { page, errors } = await open()
  const { toEnd, top, drawn } = await page.evaluate(() => window.threads.latePictures())
  assert.ok(Math.abs(toEnd) <= 1, String(toEnd))
  assert.ok(Math.abs(top - 100) <= 1, String(top))
  assert.ok(drawn > 0)
  assert.deepEqual(errors, [])
})

test('of very many pictures only those near the view keep their pixels, the others keep their room and are read again', async () => {
  const { page, errors } = await open()
  const { looks, heights, isReadAgain } = await page.evaluate(() => window.threads.manyPictures(200))
  for (const { held, isSeenHeld } of looks) {
    assert.ok(held >= 1 && held <= 8, JSON.stringify(looks))
    assert.ok(isSeenHeld, JSON.stringify(looks))
  }
  assert.ok(looks.at(-1)!.drawn > 16, 'more were drawn on the way than are held: ' + looks.at(-1)!.drawn)
  assert.deepEqual(heights, [306])
  assert.ok(isReadAgain)
  assert.deepEqual(errors, [])
})
