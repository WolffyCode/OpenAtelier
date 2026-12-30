import assert from 'node:assert/strict'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { archive, editBoard, saved } from './actions.ts'
import { banner, board, pair, until } from './pair.ts'

for (const damage of ['不见', '坏了'] as const) {
  test('08 画布文件' + damage + '时改动留在页面上，放回来点重新连接就存上', async t => {
    const { a, b, dataRoot } = await pair(t)
    const file = archive(dataRoot)
    const backup = dataRoot + '/backup'
    const original = readFileSync(file)
    renameSync(file, backup)
    if (damage === '坏了') writeFileSync(file, '{broken', { mode: 0o600 })
    await editBoard(a, '没存上的名字')
    await a.keyboard.press('Enter')
    const notice = a.locator(banner)
    await notice.waitFor()
    assert.match(await notice.innerText(), /layout\/canvas\.json.*请放回.*改动还在，终端还在跑/su)
    assert.equal(await a.locator(board).innerText(), '没存上的名字')
    const name = (await a.locator(board).boundingBox())!
    assert.ok((await notice.boundingBox())!.x >= name.x + name.width, '横幅盖住了画布名')
    // Trying again before the file is back changes nothing.
    await a.locator('.oa-retry').click()
    // The notice stays on during the attempt. Let that one end before the file returns.
    await delay(1000)
    assert.ok(await notice.isVisible())
    assert.equal(await a.locator(board).innerText(), '没存上的名字')
    if (damage === '不见') assert.equal(existsSync(file), false)
    else assert.equal(readFileSync(file, 'utf8'), '{broken')

    renameSync(backup, file)
    assert.deepEqual(readFileSync(file), original)
    await a.locator('.oa-retry').click()
    await notice.waitFor({ state: 'hidden' })
    await until('放回来以后没有存上', () => saved(dataRoot).includes('没存上的名字'), 3000)
    if (await b.locator(banner).isVisible()) await b.locator('.oa-retry').click()
    await until('另一边没有接上', async () => await b.locator(board).innerText() === '没存上的名字' &&
      await b.locator(banner).isHidden(), 3000)
  })
}
