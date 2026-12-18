/**
 * Browser half of the notices (E6, S11 二): `ctx.notices` for whoever has something to say, `ctx.noticeCenter` for the
 * bell, the notice center and the canvas list, and the dots at the canvas edges for cards off screen.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/canvas/client/canvases-contract'
import type {} from '@openatelier/shell/client/contract'
import type {} from '../contract.ts'

/** Browser services the notices use; `noticeCenter` is this plugin's own, so it is not injected. */
export const inject = ['slots', 'locale', 'barButtons', 'canvas', 'canvases']

/**
 * Provide `ctx.notices` and `ctx.noticeCenter`, and draw them.
 * @param _ctx - the browser plugin context.
 */
export function apply(_ctx: Context): void {}
