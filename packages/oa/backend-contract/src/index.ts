/**
 * What the backend service offers, for the interface, plugins and the `oa` command.
 * @module @openatelier/backend-contract
 */
export type * from './calls.ts'
export type * from './errors.ts'
export type * from './hooks.ts'
export type * from './ids.ts'
export type * from './kernel-status.ts'
export type * from './oa-command.ts'
export type * from './paseo.ts'
export type * from './table.ts'
export type * from './wire.ts'
export { type AgentAddress, getOpenAgentTabLabel, getParentAddressFromLabels } from './agent-labels.ts'
export { type BackendErrorFields, createBackendError, errorOf, failureOf } from './backend-error.ts'
export { type CallCarrier, hostCalls, isCallName, isWatchName } from './host-calls.ts'
export { MASKED_ENV } from './masked-env.ts'
export { type Omission, omittedMethods } from './omitted.ts'
export { backendRows } from './rows.ts'
export { masked, proseWithoutKeys, withoutKeys } from './without-keys.ts'
export { classify, owners, type Invocation } from './oa-ownership.ts'
