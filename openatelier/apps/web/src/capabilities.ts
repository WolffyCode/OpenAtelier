import { lifecycleApis, terminalApis, type Backend, type OpenTabs, type Source } from '@openatelier/contracts-backend'
import type { ApiDeclaration, Json } from '@openatelier/contracts-plugin'
import { getLoginEnvironment } from '@openatelier/backend-core-configuration'
import { guardClient } from '@openatelier/backend-core-guard'
import type { PaseoBridge } from '@openatelier/backend-core-paseo-bridge'
import type { Binding } from '@openatelier/backend-service-gateway'
import { openLayout } from '@openatelier/backend-core-layout'
import { openTerminal } from '@openatelier/backend-core-terminal'
import { version } from './version.ts'

interface Application {
  dataRoot: string
  layout: { openTabs(): Source<OpenTabs | null> }
  /** Address of the process that keeps this one running. Absent when the application was started without it. */
  guard?: string | undefined
}
type Domain = (application: Application) => { bindings: Binding[]; close?(): void }

/** The gateway checks arguments against the declaration before they get here. */
function own<Input, Output>(api: ApiDeclaration & { type: 'call' }, call: (input: Input) => Output): Binding {
  return { api, kind: 'own', call: call as unknown as (input: Json) => Json }
}

function terminals({ dataRoot, layout, guard }: Application): ReturnType<Domain> {
  if (!guard) return { bindings: [] }
  const client = guardClient(guard)
  const terminal = openTerminal({
    root: dataRoot, version, guard: client, layout, environment: getLoginEnvironment,
    report: error => console.error('OpenAtelier: 终端', (error as Error).message),
  })
  return {
    close: terminal.close,
    bindings: [
      own(terminalApis.create, terminal.create),
      { api: terminalApis.changes, kind: 'feed', source: () => terminal.changes as unknown as Source<Json> },
      { api: terminalApis.attach, kind: 'duplex', open: terminal.attach as unknown as (Binding & { kind: 'duplex' })['open'] },
      own(terminalApis.rename, terminal.rename),
      own(terminalApis.shells, terminal.shells),
      own(terminalApis.fonts, terminal.fonts),
      own(lifecycleApis.interrupted, () => ({ terminals: terminal.interrupted() })),
      own(lifecycleApis.quit, async () => {
        await client.quit()
        return {}
      }),
    ],
  }
}

const domains: Domain[] = [terminals]

export function capabilities(bridge: PaseoBridge, guard?: string, providers = domains) {
  const layout = openLayout(bridge.dataRoot)
  try { layout.load() } catch {
    // The page reports an unreadable canvas. Until it is saved again its tabs count as unknown, not as closed.
  }
  const backend: Backend = { ...bridge.backend, ...layout.backend }
  const opened = providers.map(open => open({ dataRoot: bridge.dataRoot, layout, guard }))
  return {
    backend, capabilities: opened.flatMap(domain => domain.bindings),
    close() { for (const domain of opened) domain.close?.() },
  }
}
