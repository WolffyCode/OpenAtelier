/** Isolated sample: two component plugins that do not know each other share one program; their merges coexist. */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import type { CanvasModel } from '../../../../src/client/canvas-model.js'
import type { ComponentKind } from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/component-chat/client/service'
import type {} from '../../test-note/src/index.ts'

const kinds: readonly ComponentKind[] = ['openatelier.chat', 'openatelier.test-note', 'openatelier.test-sketch']
export const count = kinds.length

declare const model: CanvasModel
const address = { address: '/example.ts' }
void model.open({ scene: CHAT_SCENES.code, target: address }, { userInitiated: true })
const mismatch = { scene: CHAT_SCENES.conversation, target: address } as const
// @ts-expect-error A conversation needs a conversation target, even on a direct model call.
void model.open(mismatch, { userInitiated: true })
// @ts-expect-error Queries must accept the same requests as open.
model.canOpen(mismatch)
// @ts-expect-error A code address cannot identify a conversation's locations.
model.placesOf(mismatch)
