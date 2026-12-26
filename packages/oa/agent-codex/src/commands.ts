/** Codex's commands that OpenAtelier carries out itself. */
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

/** The commands of Codex's own terminal interface (0.177.4) that have an action here. The daemon reports only
 * `compact`, `goal` where goals are on, skills and the user's prompts (paseo 0.22.4 listCommands), and takes no other
 * command as text. The rest of the terminal's commands, such as `/review` and `/init`, have no way through the daemon.
 */
export const appCommands: readonly AppCommand[] = [
  action('diff', 'diff'),
  action('export', 'export'),
  action('fork', 'fork'),
  action('model', 'model'),
  action('permissions', 'mode'),
  action('plan', 'plan'),
  action('ps', 'tasks'),
  action('rename', 'rename'),
  action('resume', 'resume'),
  action('skills', 'skills'),
]
