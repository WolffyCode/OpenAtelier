/** Claude Code's commands that OpenAtelier carries out itself, and those of no use here. */
import type { CommandAction } from '@openatelier/agent-contracts/public'
import type { AppCommand } from '@openatelier/agent-directory-paseo'

/** @param name Name after `/`.
 * @param action What OpenAtelier does for it.
 * @param aliases Its other names.
 * @returns The command.
 */
function action(name: string, action: CommandAction, aliases: readonly string[] = []): AppCommand {
  return { name, aliases, kind: 'command', runner: 'app', action }
}

/** Most of these only exist in Claude Code's own terminal interface. It would take the others as text, but the
 * conversation here would not show what they changed.
 */
export const appCommands: readonly AppCommand[] = [
  action('add-dir', 'add-directory'),
  action('branch', 'fork', ['fork']),
  action('diff', 'diff'),
  action('effort', 'effort'),
  action('export', 'export'),
  action('fast', 'speed'),
  action('memory', 'memory'),
  action('model', 'model'),
  action('permissions', 'mode', ['allowed-tools']),
  action('plan', 'plan'),
  action('plugin', 'plugins', ['plugins', 'marketplace']),
  action('rename', 'rename', ['name']),
  action('resume', 'resume', ['continue']),
  action('rewind', 'rewind', ['checkpoint', 'undo']),
  action('skills', 'skills'),
  action('tasks', 'tasks', ['bashes']),
]

/** The look of Claude Code's own terminal, hosted sessions, and what it lists only to say it is gone (2.1.353). */
export const hiddenCommands: readonly string[] = [
  'agents', 'color', 'focus', 'workflow-launch-exec',
]
