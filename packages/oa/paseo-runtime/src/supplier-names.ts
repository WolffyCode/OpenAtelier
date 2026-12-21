/** Names shared by the plugin inside the private daemon and the Host that hands it environments. */

/** The plugin's id in the daemon. */
export const supplierPlugin = 'openatelier-suppliers'
/** Its one method: takes `{ supplierId, environment }` and keeps it in memory. */
export const supplyMethod = 'supply'
/** Agent metadata that names the connection a Session was created with. Absent for the agent's own account. */
export const supplierMetadataKey = 'oa.supplierId'
