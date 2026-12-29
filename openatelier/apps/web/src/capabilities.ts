import type { Backend, OpenTabs, Source } from '@openatelier/contracts-backend'
import type { PaseoBridge } from '@openatelier/backend-core-paseo-bridge'
import type { Binding } from '@openatelier/backend-service-gateway'
import { openLayout } from '@openatelier/backend-core-layout'

type Domain = (tabs: Source<OpenTabs | null>) => Binding[]
const domains: Domain[] = []

export function capabilities(bridge: PaseoBridge, providers = domains) {
  const layout = openLayout(bridge.dataRoot)
  const backend: Backend = { ...bridge.backend, ...layout.backend }
  const tabs = layout.openTabs()
  return { backend, capabilities: providers.flatMap(bind => bind(tabs)) }
}
