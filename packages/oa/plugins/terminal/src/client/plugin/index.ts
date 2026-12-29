import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { terminalManifest, terminalPoints, terminalTile } from '../../manifest.ts'
import { Terminals, type TerminalCommands } from '../model/index.ts'
import { mountTerminal } from '../views/index.ts'

/** Official terminal component. The window owns the models independently of whichever view is selected. */
export const terminalPlugin: Builtin = {
  manifest: terminalManifest,
  activate(context) {
    context.model(terminalPoints.model, (_, events) => new Terminals(context.api, events))
    context.tile(terminalTile, { color: 'graphite' })
    context.action(terminalPoints.open, ({ open }) => open({ kind: 'oa:terminal' }))
    context.view<TerminalCommands>(terminalPoints.view, ({ root, model, ui }) => {
      if (!model) throw new Error('Missing terminal model')
      return mountTerminal({ root, model, ui })
    })
  },
}
