/** Codex's commands that OpenAtelier carries out itself. */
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

/** The commands of Codex's own terminal interface (0.177.4) that have an action here. The daemon reports only
 * `compact`, `goal` where goals are on, skills and the user's prompts (paseo 0.22.4 listCommands), and takes no other
 * command as text. The rest of the terminal's commands, such as `/review` and `/init`, have no way through the daemon.
 */
export const appCommands: readonly AppCommand[] = [
  action('diff', 'diff', 'Show the uncommitted changes, untracked files included'),
  action('exit', 'close', 'Close this conversation', { aliases: ['quit'] }),
  action('export', 'export', 'Export this conversation', { input: { hint: '[file name]' } }),
  action('fork', 'fork', 'Continue from here in a new conversation'),
  action('model', 'model', 'Choose the model and how much it thinks', { input: { hint: '<model>' } }),
  action('new', 'new-session', 'Start a new conversation'),
  action('permissions', 'mode', 'Choose what Codex may do without asking'),
  action('plan', 'plan', 'Plan first, and change nothing until you approve', { input: { hint: '[what to plan]' } }),
  action('ps', 'tasks', 'Show the background commands'),
  action('rename', 'rename', 'Rename this conversation', { input: { hint: '[name]' } }),
  action('resume', 'resume', 'Open an earlier conversation'),
  action('skills', 'skills', 'List the skills'),
]
