/** The settings page for what every new conversation brings along, in the whole canvas window with the Host's own store. */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openCanvas } from '../../canvas/tests/support/composition-window.ts'

const shots = process.env.OA_AGENT_SHOTS
const directory = { id: 'oa-agent-directory', config: { agents: [
  { id: 'builtin:deepseek', label: 'Own' }, { id: 'fixture-agent', label: 'Fixture' },
] } }

/** A package in the standard layout with a skill, a hook and an MCP server. */
function pluginPackage(): string {
  const root = mkdtempSync(join(tmpdir(), 'agent-plugin-'))
  const write = (path: string, text: string): void => {
    mkdirSync(join(root, path, '..'), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  write('.claude-plugin/plugin.json', JSON.stringify({ name: 'notes-helper', version: '1.2.0', description: 'Keeps notes tidy' }))
  write('skills/tidy/SKILL.md', '---\nname: tidy\ndescription: Tidy the notes\nallowed-tools: Bash(git add:*)\n---\nTidy them.\n')
  write('commands/sort.md', '---\ndescription: Sort the notes\n---\nSort them.\n')
  write('hooks/hooks.json', JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: './check.sh' }] }] } }))
  write('.mcp.json', JSON.stringify({ mcpServers: { notes: { command: 'npx', args: ['notes-server'], env: { NOTES_KEY: '${ANTHROPIC_API_KEY}', NOTES_HOME: '/notes' } } } }))
  return root
}

async function extensionsPage() {
  const window = await openCanvas('script', 'dark', [
    directory, { id: 'fixture-scripted-agent', name: join(import.meta.dirname, 'support/scripted-agent.mjs'), config: {} },
  ])
  const { page } = window
  const open = async () => {
    // The panel is mounted again while the plugins of a page just loaded settle, which closes it.
    await page.waitForLoadState('networkidle')
    await page.getByRole('button', { name: 'Settings' }).first().click()
    await page.getByRole('button', { name: 'Agent extensions' }).click()
    await page.locator('[data-oa-extensions]').waitFor()
  }
  await open()
  const shoot = async (name: string) => {
    if (shots === undefined) return
    mkdirSync(shots, { recursive: true })
    await page.screenshot({ path: join(shots, `${name}.png`) })
  }
  return { ...window, section: page.locator('[data-oa-extensions]'), open, shoot }
}

it('shows what a plugin brings and runs before it is added, then turns it off, takes over a change and removes it', async () => {
  const { page, section, open, shoot } = await extensionsPage()
  // The page is drawn as the others are: its title in the middle, each group a titled card.
  const middleOf = (part: ReturnType<typeof section.locator>) => part.evaluate((element) => {
    const { left, right } = element.getBoundingClientRect()
    return Math.round((left + right) / 2)
  })
  expect(await middleOf(section.getByRole('heading', { level: 2 }))).toBe(await middleOf(section))
  for (const name of ['Plugins', 'MCP servers', 'Shared instructions']) await section.getByRole('region', { name }).waitFor()
  await shoot('59-extensions')
  const path = section.getByRole('textbox', { name: /Full path/u })
  await path.fill('/no/such/plugin')
  await section.getByRole('button', { name: 'Look inside' }).click()
  await section.getByRole('alert').getByText('no usable plugin package').waitFor()
  await shoot('60-plugin-missing')
  const root = pluginPackage()
  await path.fill(root)
  await section.getByRole('button', { name: 'Look inside' }).click()
  const preview = section.locator('[data-oa-plugin-preview]')
  await preview.getByText('notes-helper').waitFor()
  const runs = preview.locator('[data-oa-plugin-runs]')
  await runs.getByText('./check.sh').waitFor()
  await runs.getByText('npx notes-server', { exact: true }).waitFor()
  await runs.getByText('NOTES_HOME=/notes').waitFor()
  await runs.getByText('Hands ANTHROPIC_API_KEY to npx notes-server').waitFor()
  await preview.locator('[data-oa-plugin-allows]').getByText('Bash(git add:*)').waitFor()
  await preview.getByText('Whatever a plugin runs can read the agent’s environment').waitFor()
  expect(await preview.innerText()).toMatch(/Own\s+None of it works/u)
  await preview.getByText('Hooks: not available — This agent runs no hooks').waitFor()
  await preview.getByRole('button', { name: 'Add', exact: true }).scrollIntoViewIfNeeded()
  await shoot('61-plugin-preview')
  expect(await section.locator('[data-oa-plugin]').count()).toBe(0)
  await preview.getByRole('button', { name: 'Add', exact: true }).click()
  const plugin = section.locator('[data-oa-plugin=notes-helper]')
  await plugin.waitFor()
  await preview.waitFor({ state: 'hidden' })
  const isOn = plugin.getByRole('switch', { name: 'Enable notes-helper' })
  await expect.poll(() => isOn.getAttribute('aria-checked')).toBe('true')
  await isOn.click()
  await expect.poll(() => isOn.getAttribute('aria-checked')).toBe('false')
  await plugin.getByText('Off. A conversation that runs keeps it').waitFor()
  await shoot('62-plugin-added')

  // Its directory holds something else now, which the user has not agreed to: the copy stays as it was.
  writeFileSync(join(root, 'hooks/hooks.json'), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: './other.sh' }] }] } }))
  await page.reload()
  await open()
  await plugin.getByText('Its directory has new contents').waitFor()
  await shoot('63-plugin-update')
  await plugin.getByRole('button', { name: 'Update…' }).click()
  await runs.getByText('./other.sh').waitFor()
  await preview.getByRole('button', { name: 'Add', exact: true }).click()
  await plugin.getByRole('button', { name: 'Update…' }).waitFor({ state: 'hidden' })

  await plugin.getByText('Details').click()
  await plugin.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('dialog', { name: 'Remove “notes-helper”?' }).getByRole('button', { name: 'Remove' }).click()
  await plugin.waitFor({ state: 'hidden' })
  await section.getByText('No plugins yet').waitFor()
})

it('keeps an MCP server without showing its secret again, and the shared instructions', async () => {
  const { page, section, open, shoot } = await extensionsPage()
  await section.getByRole('button', { name: 'Add an MCP server' }).click()
  const form = section.locator('[data-oa-mcp-form]')
  await form.getByRole('textbox', { name: 'Name' }).fill('tickets')
  await form.getByRole('textbox', { name: 'Command' }).fill('npx')
  await form.getByRole('textbox', { name: /Arguments/u }).fill('tickets-server\n--root\n/my work')
  await form.getByRole('button', { name: 'Add one' }).click()
  const variable = form.locator('[data-oa-mcp-variable]')
  await variable.getByLabel('Name').fill('TICKETS_KEY')
  await variable.getByLabel('Value').fill('not-shown-again')
  await shoot('64-mcp-form')
  await form.getByRole('button', { name: 'Save' }).click()
  const server = section.locator('[data-oa-mcp-server=tickets]')
  await server.getByText('npx tickets-server --root /my work').waitFor()
  await form.waitFor({ state: 'hidden' })
  const instructions = section.getByRole('textbox', { name: 'Shared instructions' })
  await instructions.fill('Answer in French.')
  await section.getByRole('button', { name: 'Save' }).last().click()

  await page.reload()
  await open()
  await expect.poll(() => instructions.inputValue()).toBe('Answer in French.')
  await server.getByRole('button', { name: 'Edit' }).click()
  await expect.poll(() => variable.getByLabel('Name').inputValue()).toBe('TICKETS_KEY')
  expect(await variable.getByLabel('Value').inputValue()).toBe('')
  expect(await page.content()).not.toContain('not-shown-again')
  await shoot('65-mcp-saved')
  await form.getByRole('button', { name: 'Save' }).click()
  await form.waitFor({ state: 'hidden' })
  await server.getByRole('button', { name: 'Remove' }).click()
  await page.getByRole('dialog', { name: 'Remove “tickets”?' }).getByRole('button', { name: 'Remove' }).click()
  await section.getByText('No MCP servers yet').waitFor()
})
