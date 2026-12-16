/** Isolated sample: two component plugins that do not know each other share one program; their merges coexist. */
import type { ComponentKind } from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/component-chat/client/contract'
import type {} from '../../test-note/src/index.ts'

const kinds: readonly ComponentKind[] = ['openatelier.chat', 'openatelier.test-note', 'openatelier.test-sketch']
export const count = kinds.length
