import { lifecycleApis, terminalApis, updateApis, type Source, type UpdateState } from '@openatelier/contracts-backend'
import type { LocalApi, Json } from '@openatelier/contracts-plugin'
import { channel, getLoginEnvironment, readHostId } from '@openatelier/backend-core-configuration'
import { guardClient } from '@openatelier/backend-core-guard'
import { readDraftImage, type PaseoBridge } from '@openatelier/backend-core-paseo-bridge'
import type { Binding, CoreHandlers, Files } from '@openatelier/backend-service-gateway'
import { openCanvas } from '@openatelier/backend-core-layout'
import { openPreferences } from '@openatelier/backend-core-preferences'
import { openTerminal } from '@openatelier/backend-core-terminal'
import { replacement } from './replace.ts'
import { current, versionError } from './version.ts'

interface Application {
  hostId: string
  dataRoot: string
  bridge: Pick<PaseoBridge, 'interrupted' | 'programs'>
  layout: Pick<ReturnType<typeof openCanvas>, 'openTabs'>
  preferences: Pick<ReturnType<typeof openPreferences>, 'directories' | 'openedTerminal'>
  /** Address of the process that keeps this one running. Absent when the application was started without it. */
  guard?: string | undefined
}
type Domain = (application: Application) => { bindings: Binding[]; close?(): void }

/** The gateway checks arguments against the declaration before they get here. */
function own<Input, Output>(api: LocalApi & { type: 'call' }, handle: (input: Input) => Output): Binding {
  return { api, kind: 'own', handle: handle as unknown as (input: Json) => Json }
}

function terminals({ dataRoot, bridge, layout, preferences, guard }: Application): ReturnType<Domain> {
  if (!guard) return { bindings: [] }
  const client = guardClient(guard)
  const terminal = openTerminal({
    opened: preferences.openedTerminal,
    root: dataRoot, packaged: current.source === 'package', guard: client, layout,
    environment: async () => getLoginEnvironment(await bridge.programs?.().then(files => files?.node, () => null)),
    report: error => console.error('OpenAtelier: 终端', (error as Error).message),
  })
  return {
    close: terminal.close,
    bindings: [
      { api: terminalApis.directories, kind: 'feed', handle: () => preferences.directories },
      own(terminalApis.create, terminal.create),
      { api: terminalApis.changes, kind: 'feed', handle: () => terminal.changes as unknown as Source<Json> },
      { api: terminalApis.attach, kind: 'duplex', handle: terminal.attach as unknown as (Binding & { kind: 'duplex' })['handle'] },
      own(terminalApis.rename, terminal.rename),
      { api: lifecycleApis.update, kind: 'feed', handle: replacement.source },
      own(lifecycleApis.saved, replacement.saved),
      own(lifecycleApis.interrupted, async () => {
        // A listed conversation carries its pending requests. The page only has to name it.
        const conversations = (await bridge.interrupted())?.map(({ agent: { id, title } }) => ({ id, title })) ?? null
        return { terminals: terminal.interrupted(), conversations }
      }),
      own(lifecycleApis.quit, async () => {
        await client.quit()
        return {}
      }),
    ],
  }
}

function softwareUpdate({ hostId }: Application): ReturnType<Domain> {
  if (versionError) console.error('OpenAtelier 读不到版本号：' + versionError)
  const state: UpdateState = { hostId, channel, current, revision: 0, phase: 'unsupported', reason: 'noFeed', canUpdate: false }
  return { bindings: [{
    api: updateApis.state, kind: 'feed',
    handle: () => ({ getSnapshot: () => state, subscribe: () => () => {} }),
  }] }
}

const domains: Domain[] = [terminals, softwareUpdate]

export function capabilities(bridge: PaseoBridge, guard?: string, providers = domains) {
  const hostId = readHostId(bridge.dataRoot)
  const layout = openCanvas(bridge.dataRoot, hostId)
  try { layout.load() } catch {
    // The page reports an unreadable canvas. Until the file is readable its tabs count as unknown, not as closed.
  }
  const preferences = openPreferences(bridge.dataRoot)
  const backend = (owner: AbortSignal): CoreHandlers =>
    ({ ...bridge.backend(owner), ...layout.backend, ...preferences.backend })
  const files = (owner: AbortSignal): Files => ({
    ...bridge.files(owner),
    // The images of a draft do not depend on Paseo, so they stay visible while it is down.
    async readDraft(tabId, attachmentId) {
      const tab = layout.tab(tabId)
      const isOwn = tab?.kind === 'oa:chat' && tab.hostId === hostId
      return readDraftImage(isOwn ? tab.state : undefined, attachmentId, bridge.dataRoot)
    },
  })
  const opened = providers.map(open => open({ hostId, dataRoot: bridge.dataRoot, bridge, layout, preferences, guard }))
  return {
    backend, files, capabilities: opened.flatMap(domain => domain.bindings),
    close() { for (const domain of opened) domain.close?.() },
  }
}
