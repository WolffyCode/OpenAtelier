/** The plugin inside the private daemon that gives an agent another connection's environment (`plugin/`). */
import { join } from 'node:path'

/** The plugin's id in the daemon. */
export const supplierPlugin = 'openatelier-suppliers'
/** Its one method: takes `{ supplierId, environment }` and keeps it in memory. */
export const supplyMethod = 'supply'
/** Agent metadata that names the connection a Session was created with. Absent for the agent's own account. */
export const supplierMetadataKey = 'oa.supplierId'
/** Shipped beside the built package as well as beside its source. */
export const pluginDirectory: string = join(import.meta.dirname, '..', 'plugin')
