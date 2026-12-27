/** Profile management and selection in two real windows with the private daemon and stand-in commands. */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { expect, it } from 'vitest'
import { chooseByPath } from '../../file-picker/tests/support/pick.ts'
import { resizeCard } from '../../canvas/tests/support/card-size.ts'
import { cards, editor, newChat, openAnotherWindow, openCanvas } from '../../canvas/tests/support/composition-window.ts'

const standIn = join(import.meta.dirname, '../../agent-directory-paseo/tests/support/stand-in-cli.mjs')
const viewport = { width: 1440, height: 900 }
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
      return { id: `team-${code}`, label, launch, models: [{ id: 'sonnet', label: 'Sonnet', strengths: [{ id: 'high', label: '高' }] }] }
    }
    const suppliers = [account('kun', '工作账号'), account('rent', '个人账号')]
    plugins.push({ id: 'oa-agent-claude', config: { suppliers, official: { enabled: true } } })
    return []
  })
  const page = await openAnotherWindow(window.page, viewport, look)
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
  const group = page.locator('[data-profile-form]')
  await expect.poll(() => group.evaluate((element) => {
    const footer = element.nextElementSibling
    return footer && footer.getBoundingClientRect().top - element.getBoundingClientRect().bottom
  })).toBeGreaterThanOrEqual(14)
  await name.fill('审查')
  await pick('提供方', 'Claude · 工作账号')
  await pick('模型', 'Sonnet')
  await pick('思考强度', '高')
  await pick('权限', '每次都问')
  await button('保存').click()
  await button('复制').click()
  await name.fill('开发')
  await pick('提供方', 'Claude · 个人账号')
  await pick('模型', 'Sonnet')
  await button('保存副本').click()
  await page.locator('[data-profile-row]').nth(1).waitFor()
  await page.keyboard.press('Escape')
  await menu()
  const picks = page.locator('[data-profile-pick]')
  await picks.first().click()
  await page.locator('[data-model-picker]').filter({ hasText: 'Sonnet' }).waitFor()
  await page.locator(editor).first().click()
  await page.keyboard.insertText('检查这个项目')
  await page.keyboard.press('Enter')
  await page.locator('[data-phase=idle]').first().waitFor()
  await menu()
  await picks.first().click()
  await picks.first().waitFor({ state: 'hidden' })
  await menu()
  await picks.nth(1).click()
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
  await rows.nth(1).waitFor()
  expect(await rows.nth(1).innerText()).toContain('提供方已移除')
  await rows.nth(1).getByRole('button', { name: '删除' }).click()
  await second.getByRole('alertdialog').getByRole('button', { name: '删除' }).click()
  await expect.poll(() => rows.count()).toBe(1)
}, 150_000)
