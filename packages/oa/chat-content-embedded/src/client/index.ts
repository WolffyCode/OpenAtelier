/** Browser half of the embedded conversation content plugin; it registers nothing yet. */
import type {} from '@openatelier/component-chat/client/contract'

/** Browser services the plugin uses. */
export const inject = ['chatComponent', 'sessions', 'uiWorkspace', 'conversation', 'slots']

/** Mount the browser half. */
export function apply(): void {}
