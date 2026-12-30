import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'

const open = testPage('https://choices.test/', { entry: 'tests/choices.browser.ts', globalName: 'fixture' })

test('live choices retain search and focus by value and release when hidden', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  const publish = (paths: string[]) => page.evaluate(values => Reflect.get(window, 'fixture').publish(values), paths)
  const button = page.getByRole('button', { name: '最近使用的目录' })
  const rows = page.getByRole('menuitem')
  const search = page.getByPlaceholder('搜目录')
  assert.equal(await button.count(), 0)
  await publish(['/one/app', '/two/app', '/two/web'])
  await button.click()
  assert.deepEqual(await rows.allTextContents(), ['app', 'app', 'web'])
  await search.fill('APP')
  assert.equal(await rows.count(), 2)
  await search.press('ArrowDown')
  await publish(['/two/app', '/one/app', '/two/web'])
  assert.equal(await search.inputValue(), 'APP')
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('title')), '/one/app')
  await page.keyboard.press('Enter')
  assert.deepEqual(await page.evaluate(() => Reflect.get(window, 'fixture').selected), ['/one/app'])
  await button.click()
  await search.press('Escape')
  assert.equal(await rows.count(), 0)
  await button.click()
  await publish([])
  assert.equal(await button.count(), 0)
  assert.equal(await rows.count(), 0)
  await publish(['/two/web'])
  await button.click()
  await page.evaluate(() => Reflect.get(window, 'fixture').hide())
  assert.equal(await rows.count(), 0)
  assert.deepEqual(errors, [])
})

test('the picker hugs its trigger below, only flipping above when it runs out of space', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const button = page.getByRole('button', { name: '最近使用的目录' })
  await page.evaluate(() => Reflect.get(window, 'fixture').publish(['/one/app', '/two/web']))
  for (const top of [440, 730]) {
    await button.evaluate((node, y) => { node.style.cssText = 'position:fixed;left:400px;top:' + y + 'px' }, top)
    await button.click()
    const trigger = await button.boundingBox()
    const popup = await page.getByRole('menu').boundingBox()
    assert.ok(trigger && popup)
    assert.equal(popup.x, trigger.x)
    const gap = top === 440 ? popup.y - trigger.y - trigger.height : trigger.y - popup.y - popup.height
    assert.ok(Math.abs(gap - 4) < 1, 'gap = ' + gap)
    await page.keyboard.press('Escape')
  }
  assert.deepEqual(errors, [])
})
