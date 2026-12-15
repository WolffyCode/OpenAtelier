/**
 * Identifiers of the OpenAtelier agent protocol. Types only, so Host and browser programs can both import them.
 * @module @openatelier/agent-contracts/ids
 */
import type { Branded } from '@deepseek-ai/dsh-brand'

/**
 * An OpenAtelier Session id, issued by the protocol layer. While the canvas hosts built-in Sessions its value equals
 * the DSH Session id, but the brands differ: crossing between them goes through an explicit conversion.
 */
export type OaSessionId = Branded<'openatelier.sessionId'>
