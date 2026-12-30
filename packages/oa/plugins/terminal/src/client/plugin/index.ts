import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { terminalManifest, terminalPoints } from '../../manifest.ts'
import type { TerminalCommands } from '../model/index.ts'
import { mountTerminal } from '../views/index.ts'

export { terminalCore } from './core.ts'

/** The official view can be disabled or replaced independently. */
export const terminalPlugin: Builtin = {
  manifest: terminalManifest,
  activate(context) {
    context.view<TerminalCommands>(terminalPoints.view, ({ root, model, ui }) => {
      if (!model) throw new Error('Missing terminal model')
      return mountTerminal({ root, model, ui })
    })
  },
}
