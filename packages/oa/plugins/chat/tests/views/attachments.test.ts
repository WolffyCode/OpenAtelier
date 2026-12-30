import assert from 'node:assert/strict'
import { test } from 'node:test'
import { testPage } from '@openatelier/frontend-browser-test'
import type * as Fixture from './attachments.browser.ts'

const open = testPage('https://chat.test/', { entry: 'tests/views/attachments.browser.ts', globalName: 'uploads' })
declare global {
  interface Window {
    uploads: typeof Fixture
    strip: ReturnType<typeof Fixture.mount>
  }
}

test('旧稿只读，当前稿只重传失败项，移除只作用于当前附件', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.strip = window.uploads.mount(260)
    await window.strip.add('商品清单', '报价单', '分类表')
  })
  assert.deepEqual(await page.locator('.saved-attachments .attachment-name').allTextContents(), ['旧稿附件', '旧稿图片'])
  assert.equal(await page.locator('.saved-attachments button').count(), 0)
  const labels = page.locator('.attachment-list .attachment-name')
  assert.deepEqual(await labels.allTextContents(), ['商品清单', '报价单', '分类表'])
  assert.match(await page.locator('.attachment-errors').innerText(), /报价单.*上传超时.*重传或移除/)
  assert.ok(await page.locator('.attachment-strip').evaluate((strip) => {
    const error = strip.querySelector('.attachment-errors')!
    return error.getBoundingClientRect().bottom <= strip.getBoundingClientRect().bottom
  }), '窄卡上两排文件的失败提示应完整可见')
  const failed = await page.evaluate(() => window.strip.rows()[1])
  assert.ok(failed?.upload === 'failed')
  assert.deepEqual(failed.error, { name: 'Error', message: '上传超时', code: 'timeout', requestId: 'slow' })
  await page.getByRole('button', { name: '重传' }).click()
  assert.deepEqual(await page.evaluate(() => window.strip.calls), ['商品清单', '报价单', '分类表', '报价单'])
  assert.equal(await page.locator('.attachment-errors').textContent(), '')
  await page.getByRole('button', { name: '移除 报价单' }).click()
  assert.deepEqual(await labels.allTextContents(), ['商品清单', '分类表'])
  assert.deepEqual(errors, [])
})

test('读图只交附件号，缩略图、放大和 Esc，拒读保留原文件', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.strip = window.uploads.mount()
    await window.strip.add('商品.png', '无权.png')
  })
  const thumb = page.locator('.attachment-image canvas')
  await thumb.waitFor()
  assert.deepEqual(await thumb.evaluate((node) => {
    const canvas = node as HTMLCanvasElement
    return [canvas.clientWidth, canvas.clientHeight, ...canvas.getContext('2d')!.getImageData(0, 0, 1, 1).data]
  }), [56, 56, 255, 0, 0, 255])
  await page.evaluate(() => window.strip.add('清单'))
  assert.deepEqual(await page.evaluate(() => window.strip.reads), [{ attachmentId: '商品.png' }, { attachmentId: '无权.png' }])
  assert.equal(await page.getByText('无权.png').isVisible(), true)
  await page.getByRole('button', { name: '预览 商品.png' }).click()
  await page.locator('dialog canvas').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '移除 商品.png' }).click()
  assert.equal(await page.locator('canvas').count(), 0)
  assert.deepEqual(errors, [])
})

test('上传中移除与销毁视图均可取消，迟到的缩略图不会回来', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(() => {
    window.strip = window.uploads.mount()
    void window.strip.add('上传中', '慢.png')
  })
  await page.getByRole('progressbar').waitFor()
  await page.getByRole('button', { name: '移除 上传中' }).click()
  await page.evaluate(() => { window.strip.dispose(); window.strip.release() })
  assert.deepEqual(await page.evaluate(() => window.strip.aborted()), [true])
  assert.deepEqual(await page.evaluate(() => window.strip.rows().map(row => row.attachment?.id)), ['慢.png'])
  assert.equal(await page.locator('.attachment-strip').count(), 0)
  assert.deepEqual(errors, [])
})

test('图片文件不在了就写明，名字还在，能移除，也能接着加别的', async (t) => {
  const { page, errors } = await open()
  t.after(() => page.close())
  await page.evaluate(async () => {
    window.strip = window.uploads.mount(260)
    await window.strip.add('没了.png', '无权.png')
  })
  await page.getByText('图片不在了', { exact: true }).waitFor()
  assert.deepEqual(await page.locator('.attachment-list .attachment-slot').allTextContents(), ['没了.png图片不在了', '无权.png'])
  await page.getByRole('button', { name: '移除 没了.png' }).click()
  await page.evaluate(() => window.strip.add('清单'))
  assert.deepEqual(await page.locator('.attachment-list .attachment-slot').allTextContents(), ['无权.png', '清单'])
  assert.deepEqual(errors, [])
})
