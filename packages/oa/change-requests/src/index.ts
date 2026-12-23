/**
 * Change requests of conversations: how they stand, their merge and the rerun of their failed checks.
 * @module @openatelier/change-requests
 */
import type { Context } from '@deepseek-ai/cordis'
import { ChangeRequests } from './remote.ts'

export type * from './types.ts'

/** Cordis plugin name. */
export const name = 'oaChangeRequests'
/** The code hosts. */
export const inject = ['forge']

/**
 * Provide the remote service.
 * @param ctx - deployment context.
 */
export function apply(ctx: Context): void {
  new ChangeRequests(ctx)
}
