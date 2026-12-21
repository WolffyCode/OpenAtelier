/** Names shared by the plugin inside the private daemon and the Host that hands it environments. */

/** The plugin's id in the daemon. */
export const supplierPlugin = 'openatelier-suppliers'
/** Takes a connection's `{ supplierId, environment }` and keeps it in memory. */
export const supplyMethod = 'supply'
/** Takes what one Session's agent starts with, `{ sessionId, arguments, mcpServers, instructions }`, and keeps it in memory. */
export const prepareMethod = 'prepare'
/** Takes `{ sessionId }` and forgets what was handed over for it, once the request that needed it is over. */
export const releaseMethod = 'release'
/** Agent metadata that names the connection a Session was created with. Absent for the agent's own account. */
export const supplierMetadataKey = 'oa.supplierId'
/** Agent metadata that ties a daemon agent to the Session id reserved by the directory. */
export const sessionMetadataKey = 'oa.sessionId'
/** Agent metadata that names what the Session brings to its agent. Absent when it brings nothing. */
export const launchMetadataKey = 'oa.launch'
