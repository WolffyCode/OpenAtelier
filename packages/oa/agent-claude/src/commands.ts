/** Claude Code's commands that OpenAtelier carries out itself, and those of no use here. */
import type { Command, CommandAction } from '@openatelier/agent-contracts/public'
import type { AppCommand } from '@openatelier/agent-directory-paseo'

/** @param name Name after `/`.
 * @param action What OpenAtelier does for it.
 * @param description What it does, as the user reads it.
 * @param more Its other names, and what may follow it.
 * @returns The command.
 */
function action(name: string, action: CommandAction, description: string, more: Partial<Pick<Command, 'aliases' | 'input'>> = {}): AppCommand {
  return { name, aliases: [], description, ...more, kind: 'command', runner: 'app', action }
}

/** Most of these only exist in Claude Code's own terminal interface. It would take the others as text, but the
 * conversation here would not show what they changed.
 */
export const appCommands: readonly AppCommand[] = [
  action('add-dir', 'add-directory', 'Give this conversation another directory', { input: { hint: '<path>' } }),
  action('branch', 'fork', 'Continue from here in a new conversation', { aliases: ['fork'] }),
  action('clear', 'new-session', 'Start a new conversation', { aliases: ['reset', 'new'] }),
  action('diff', 'diff', 'Show the uncommitted changes'),
  action('effort', 'effort', 'Set how much the model thinks', { input: { hint: '<level>' } }),
  action('exit', 'close', 'Close this conversation', { aliases: ['quit'] }),
  action('export', 'export', 'Export this conversation', { input: { hint: '[file name]' } }),
  action('fast', 'speed', 'Turn fast mode on or off'),
  action('memory', 'memory', 'Edit the CLAUDE.md files'),
  action('model', 'model', 'Choose the model', { input: { hint: '<model>' } }),
  action('permissions', 'mode', 'Choose what needs your approval', { aliases: ['allowed-tools'] }),
  action('plan', 'plan', 'Plan first, and change nothing until you approve', { input: { hint: '[what to plan]' } }),
  action('plugin', 'plugins', 'Manage plugins', { aliases: ['plugins', 'marketplace'] }),
  action('rename', 'rename', 'Rename this conversation', { aliases: ['name'], input: { hint: '[name]' } }),
  action('resume', 'resume', 'Open an earlier conversation', { aliases: ['continue'] }),
  action('rewind', 'rewind', 'Go back to an earlier message', { aliases: ['checkpoint', 'undo'] }),
  action('skills', 'skills', 'List the skills'),
  action('tasks', 'tasks', 'Show the subagents and background commands', { aliases: ['bashes'] }),
]

/** The look of Claude Code's own terminal, hosted sessions, and what it lists only to say it is gone (2.1.353). */
export const hiddenCommands: readonly string[] = [
  'agents', 'color', 'focus', 'workflow-launch-exec',
]
