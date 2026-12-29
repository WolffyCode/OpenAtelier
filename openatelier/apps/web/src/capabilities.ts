import type { Backend } from '@openatelier/contracts-backend'
import type { PaseoBridge } from '@openatelier/backend-core-paseo-bridge'
import { openLayout } from '@openatelier/backend-core-layout'

export function capabilities(bridge: PaseoBridge): Backend {
  return {
    ...bridge.backend,
    ...openLayout(bridge.dataRoot).backend,
  }
}
