/**
 * A backend for tests, and for work on the interface before the real one is there.
 * @module @openatelier/backend-client/testing
 */
export { createBackendError, type BackendErrorFields } from '../backend-error.ts'
export { createFakeBackend, type FakeBackend, type FakeRequest } from './fake-backend.ts'
export type { FakeWatch, SnapshotOf, UpdateOf } from './fake-watch.ts'
export { agentSnapshot, timelinePage, timelineRow } from './fixtures.ts'
