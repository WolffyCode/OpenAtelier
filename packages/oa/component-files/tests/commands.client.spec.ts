// @vitest-environment jsdom
/** The keys of a file tree tab beside the shortcuts service's own rules: a key it refuses would keep the plugin from starting. */
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import { primaryKey } from '@openatelier/shell/client/command-keys'
import { expect, it } from 'vitest'
import { ShortcutRegistry } from '../../../client/shortcuts/src/client/registry.ts'
import { initialShortcutConfig } from '../../../client/shortcuts/src/persistence.ts'
import { FILES_COMMANDS, filesCommands } from '../src/client/commands.ts'

/** A tab is read again with ⌘R, and with ⌥⌘R on the web. */
const RELOAD: ShortcutCommand = {
  id: 'page.reload' as ShortcutCommandId, label: () => 'Reload', aliases: [], defaults: primaryKey('KeyR'), regions: ['page'], modals: [],
  resolve: () => ({ status: 'pass' }),
}

// On the web ⌥⌘N makes a file, and a folder is made from the menu.
it.each([['desktop', []], ['web', [FILES_COMMANDS.newFolder]]] as const)('gives the commands keys on %s that nothing else has', (runtime, keyless) => {
  const registry = new ShortcutRegistry(runtime, 'macos', initialShortcutConfig())
  registry.register(RELOAD)
  const commands = filesCommands({ rows: () => undefined, failed: () => {}, t: key => key })
  for (const command of commands) registry.register(command)
  const rows = registry.catalog.getSnapshot()
  expect(rows).toHaveLength(commands.length + 1)
  expect(rows.filter(row => row.binding === null).map(row => row.id)).toEqual(keyless)
  expect(rows.filter(row => row.conflicts.length > 0 || row.issue !== null)).toEqual([])
})
