/**
 * The keys of a file tree tab (目录树规格 3.2), taken while it is the focused tab: what they do is what the rows of its
 * menus do, for the selected entries, or for the directory while none is. ⌘F is the search plugin's, which asks the
 * tab. The keys that move in the tree and open from it are the tree's own.
 * @module
 */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { ShortcutCommand, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import { altPrimaryKey, primaryKey } from '@openatelier/shell/client/command-keys'
import type { FilesTranslate } from './menu.ts'

/** The commands of a file tree tab. */
export const FILES_COMMANDS = {
  copyPath: brandString<ShortcutCommandId>('openatelier.files.copyPath'),
  copyRelativePath: brandString<ShortcutCommandId>('openatelier.files.copyRelativePath'),
  reveal: brandString<ShortcutCommandId>('openatelier.files.reveal'),
  chooseFolder: brandString<ShortcutCommandId>('openatelier.files.chooseFolder'),
  newFile: brandString<ShortcutCommandId>('openatelier.files.newFile'),
  newFolder: brandString<ShortcutCommandId>('openatelier.files.newFolder'),
}

/** ⌥⌘R; the web's ⌥⌘R reads a tab again, so ⇧ is added there. */
const { 'web:macos': revealOnWeb } = altPrimaryKey('KeyR', true)
const REVEAL_KEYS: ShortcutCommand['defaults'] = {
  ...altPrimaryKey('KeyR'), ...revealOnWeb === undefined ? {} : { 'web:macos': revealOnWeb, 'web:windows': revealOnWeb },
}

/** ⌥⌘N; on the web that makes a file, as ⌘N opens a window there, and a folder has no key (目录树规格 3.2). */
const { 'web:macos': _newFileOnMac, 'web:windows': _newFileOnWindows, ...NEW_FOLDER_KEYS } = altPrimaryKey('KeyN')

/** What the commands ask of the application. */
export interface CommandPorts {
  /** The rows of the menu that stands for what is selected in the focused tree; undefined while no tree is focused. */
  readonly rows: () => readonly MenuAction[] | undefined
  /** Say why a row that was run did nothing. */
  readonly failed: (words: string) => void
  readonly t: FilesTranslate
}

/** A command that runs the row of the same command. */
function rowCommand(
  id: ShortcutCommandId, order: number, label: () => string, aliases: readonly string[], defaults: ShortcutCommand['defaults'],
  ports: CommandPorts,
): ShortcutCommand {
  return {
    id, label, aliases, defaults, place: { group: 'files', order }, regions: ['page', 'editable', 'terminal'], modals: [],
    resolve: () => {
      const rows = ports.rows()
      if (rows === undefined) return { status: 'pass' }
      const row = rows.find(each => each.commandId === id)
      if (row === undefined) return { status: 'blocked', reason: ports.t('menu.nothingPicked') }
      if (row.disabled === true) return { status: 'blocked', reason: row.disabledReason ?? row.label }
      return {
        status: 'handled',
        run: () => {
          Promise.resolve(row.run?.()).catch((error: unknown) => {
            console.warn('files: a command failed', id, error)
            ports.failed(row.failureLabel ?? row.label)
          })
        },
      }
    },
  }
}

/**
 * Make the commands.
 * @param ports - what they ask of the application.
 * @returns the commands, to be registered with the shortcuts.
 */
export function filesCommands(ports: CommandPorts): readonly ShortcutCommand[] {
  const { t } = ports
  return [
    rowCommand(FILES_COMMANDS.newFile, 10, () => t('menu.newFile'), ['new file'], primaryKey('KeyN'), ports),
    rowCommand(FILES_COMMANDS.newFolder, 20, () => t('menu.newFolder'), ['new folder'], NEW_FOLDER_KEYS, ports),
    rowCommand(FILES_COMMANDS.copyPath, 30, () => t('menu.copyPath'), ['copy path'], altPrimaryKey('KeyC'), ports),
    rowCommand(FILES_COMMANDS.copyRelativePath, 40, () => t('menu.copyRelativePath'), ['copy relative path'], altPrimaryKey('KeyC', true), ports),
    rowCommand(FILES_COMMANDS.reveal, 50, () => t('menu.reveal'), ['reveal in finder'], REVEAL_KEYS, ports),
    rowCommand(FILES_COMMANDS.chooseFolder, 60, () => t('menu.change'), ['choose folder'], primaryKey('KeyO'), ports),
  ]
}
