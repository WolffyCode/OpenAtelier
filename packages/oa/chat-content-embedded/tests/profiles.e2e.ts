/** Profile management and selection in two real windows with the private daemon and stand-in commands. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { chooseByPath } from '../../file-picker/tests/support/pick.ts'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const standIn = join(import.meta.dirname, '../../agent-directory-paseo/tests/support/stand-in-cli.mjs')
const viewport = { width: 1440, height: 1100 }
const look = { locale: 'zh-CN', deviceScaleFactor: 2 }

it('distinguishes equal models, retains profiles on restart and repairs a missing provider instead of applying it', async () => {
  const plugins: { id: string; config: object }[] = []
  const window = await openCanvas('own', 'dark', plugins, ({ home, env }) => {
    const bin = join(home, 'bin')
    mkdirSync(bin)
    const log = join(home, 'stand-in-log')
    writeFileSync(log, '')
    for (const name of ['claude', 'codex', 'reclaude']) {
      const command = `STAND_IN_LOG='${log}' exec '${process.execPath}' '${standIn}' ${name} "$@"`
      writeFileSync(join(bin, name), `#!/bin/sh\n${command}\n`, { mode: 0o700 })
    }
    env.PATH = [bin, env.PATH].join(delimiter)
    const account = (code: string, label: string) => {
      const configDirectory = join(home, '.rec', 'claude', 'accounts', `org-${code}`, 'config')
      mkdirSync(configDirectory, { recursive: true })
      const launch = { command: join(bin, 'reclaude'), arguments: ['--org', code, 'cli'], configDirectory }
      return { id: `team-${code}`, label, launch, models: [{ id: 'claude-opus-5-6', label: 'Opus 5.6', strengths: [{ id: 'high', label: '高' }] }] }
    }
    const suppliers = [account('kun', '工作账号'), account('rent', '个人账号')]
    plugins.push({ id: 'oa-agent-claude', config: { suppliers, official: { enabled: true } } })
    return []
  })
  const page = await openAnotherWindow(window.page, viewport, look)
  const shots = process.env.OA_PROFILE_SHOTS
  const shot = async (file: string) => {
    if (!shots) return
    await page.mouse.move(5, 5)
    await page.waitForTimeout(400)
    await page.screenshot({ path: join(shots, `${file}.png`) })
  }
  await newChat(page)
  await resizeCard(page, page.locator(cards).first(), { width: 760, height: 640 })
  const directory = join(window.sandbox.home, 'profiles-project')
  mkdirSync(directory)
  const project = page.locator('[data-oa-composer] button[aria-label="选择项目"]')
  await project.click()
  await page.getByRole('menuitem', { name: '选别的文件夹…' }).click()
  await chooseByPath(page, directory)
  await expect.poll(() => project.textContent()).toContain('profiles-project')
  const menu = async () => {
    await page.locator('[data-model-picker]').click()
    await page.locator('[data-agent-profiles]').click()
  }
  const button = (name: string) => page.getByRole('button', { name, exact: true })
  const pick = async (name: string, label: string) => {
    await page.getByRole('button', { name: new RegExp(`^${name}:`, 'u') }).click()
    await page.getByText(label, { exact: true }).last().click()
  }
  await page.locator('[data-model-picker]').click()
  await page.getByRole('menuitemradio', { name: 'Claude', exact: true }).click({ timeout: 60_000 })
  await page.getByText('工作账号', { exact: true }).first().waitFor()
  await page.keyboard.press('Escape')
  const model = await page.locator('[data-model-picker] [data-column=model]').innerText()
  await menu()
  await button('新建').click()
  const name = page.locator('[data-profile-form] input')
  expect(await name.inputValue()).toBe(model)
  await button('提供方: Claude · 官方').waitFor()
  const bottomOfForm = async () => {
    const panel = page.locator('[data-oa-settings-page="agent-presets"]')
    await panel.evaluate((element) => { element.scrollTop = element.scrollHeight })
    await expect.poll(() => panel.evaluate((element) => {
      const footer = element.querySelector('footer')
      return footer && element.getBoundingClientRect().bottom - footer.getBoundingClientRect().bottom
    })).toBeGreaterThanOrEqual(39)
  }
  const group = page.locator('[data-profile-form]')
  await expect.poll(() => group.evaluate((element) => {
    const footer = element.nextElementSibling
    return footer && footer.getBoundingClientRect().top - element.getBoundingClientRect().bottom
  })).toBeGreaterThanOrEqual(14)
  await name.fill('代码审查')
  await pick('提供方', 'Claude · 工作账号')
  await pick('模型', 'Opus 5.6')
  await pick('思考强度', '高')
  await pick('权限', '每次都问')
  const quick = page.getByRole('switch', { name: '快速模式' })
  await quick.click()
  await page.getByLabel('适用场景', { exact: true }).fill('合并前检查代码改动，重点查看权限和异常处理。')
  await button('保存').click()
  await button('编辑').click()
  expect(await quick.getAttribute('aria-checked')).toBe('true')
  expect(await page.getByLabel('适用场景', { exact: true }).inputValue()).toContain('合并前检查代码改动')
  await bottomOfForm()
  await shot('02-编辑')
  await button('取消').click()
  await button('复制').click()
  await name.fill('日常开发')
  await button('code').click()
  await button('green').click()
  await pick('提供方', 'Claude · 个人账号')
  await pick('模型', 'Opus 5.6')
  await button('保存副本').click()
  const list = page.locator('[data-profile-row]')
  await list.nth(1).waitFor()
  await button('复制').first().click()
  await button('保存副本').click()
  await list.nth(2).waitFor()
  expect(await list.nth(1).innerText()).toContain('代码审查 副本')
  await shot('03-复制后')
  if (shots) {
    for (const title of ['项目排查', '接口设计', '补充单测', '文档校对', '重构检查', '版本发布', '发布复盘', '日志分析']) {
      const count = await list.count()
      await button('复制').last().click()
      await name.fill(title)
      await button('保存副本').click()
      await list.nth(count).waitFor()
    }
    await page.locator('[data-oa-settings-page="agent-presets"]').evaluate((el) => { el.scrollTop = 252 })
    await shot('04-列表中段')
  }
  await page.keyboard.press('Escape')
  await menu()
  const picks = page.locator('[data-profile-pick]')
  await picks.first().click()
  await page.locator('[data-model-picker]').filter({ hasText: 'Opus 5.6' }).waitFor()
  await page.locator(editor).first().click()
  await page.keyboard.insertText('检查这个项目')
  await page.keyboard.press('Enter')
  const received = () => readFileSync(join(window.sandbox.home, 'stand-in-log'), 'utf8')
  await expect.poll(received, { timeout: 20_000 }).toContain('检查这个项目')
  await page.locator('[data-phase=idle]').first().waitFor()
  const records = received().trim().split('\n').map(line => JSON.parse(line) as {
    kind: string
    session: string
    text?: string
    args?: string[]
  })
  const message = records.find(record => record.kind === 'message' && record.text?.includes('检查这个项目'))
  expect(message).toMatchObject({ model: 'claude-opus-5-6', mode: 'default' })
  const args = records.find(record => record.kind === 'start' && record.session === message?.session)?.args ?? []
  expect(args).toContain('--effort=high')
  expect(args).toContain('--settings')
  expect(JSON.parse(args[args.indexOf('--settings') + 1] ?? '{}')).toMatchObject({ fastMode: true })
  await menu()
  await picks.first().waitFor()
  await shot('01-会话菜单')
  await button('用当前配置新建预设').click()
  await button('提供方: Claude · 工作账号').waitFor()
  await button('模型: Opus 5.6').waitFor()
  await button('权限: 每次都问').waitFor()
  await button('思考强度: 高').waitFor()
  expect(await quick.getAttribute('aria-checked')).toBe('true')
  await bottomOfForm()
  await shot('05-当前配置')
  await button('取消').click()
  await page.keyboard.press('Escape')
  await menu()
  await picks.first().click()
  await picks.first().waitFor({ state: 'hidden' })
  await menu()
  await picks.nth(2).click()
  await page.locator('[data-oa-handover]').waitFor()
  await page.close()
  await window.restart(() => {
    const probe = join(window.sandbox.home, 'probe', 'probe.yml')
    const rows = JSON.parse(readFileSync(probe, 'utf8')) as { id: string; config: { suppliers: object[] } }[]
    rows.find(row => row.id === 'oa-agent-claude')?.config.suppliers.pop()
    writeFileSync(probe, JSON.stringify(rows))
  })
  const second = await openAnotherWindow(window.page, viewport, look)
  await second.keyboard.press('Meta+Alt+Comma')
  await second.locator('[data-oa-settings-row="page/agent-presets"]').click()
  const rows = second.locator('[data-profile-row]')
  await rows.nth(2).waitFor()
  const before = await rows.count()
  expect(await rows.nth(2).innerText()).toContain('提供方已移除')
  await rows.nth(2).getByRole('button', { name: '删除' }).click()
  await second.getByRole('alertdialog').getByRole('button', { name: '删除' }).click()
  await expect.poll(() => rows.count()).toBe(before - 1)
}, 150_000)
