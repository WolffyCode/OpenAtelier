/** Names shared by the plugin inside the private daemon and the Host that hands it environments. */

/** The plugin's id in the daemon. */
export const supplierPlugin = 'openatelier-suppliers'
/**
 * Takes a connection's `{ provider, supplierId, environment, command }` and keeps it in memory for that agent. `command` is
 * started in place of the agent's.
 */
export const supplyMethod = 'supply'
/**
 * Takes what one Session's agent starts with, `{ sessionId, requestId, holdId, forMs, arguments, mcpServers, instructions }`,
 * and keeps it in memory for one request of the Host.
 */
export const prepareMethod = 'prepare'
/** Takes `{ sessionId, requestId }` and forgets what was handed over for that request, once it is over. */
export const releaseMethod = 'release'
/** Takes `{ sessionId, requestId, forMs }`: the request still runs, so what it handed over holds that much longer. */
export const renewMethod = 'renew'
/** A subscription `{ holdId }` of one connection of the Host. What it handed over is forgotten when it ends. */
export const holdMethod = 'hold'
/** Agent metadata that names the connection a Session was created with. Absent for the agent's own account. */
export const supplierMetadataKey = 'oa.supplierId'
/** Agent metadata that ties a daemon agent to the Session id reserved by the directory. */
export const sessionMetadataKey = 'oa.sessionId'
/** Agent metadata that names what the Session brings to its agent. Absent when it brings nothing. */
export const launchMetadataKey = 'oa.launch'
/** Agent metadata with the variables that say where its connection keeps Sessions. Absent for the agent's usual place. */
export const placesMetadataKey = 'oa.places'
