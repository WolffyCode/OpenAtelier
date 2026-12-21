/** The state of a terminal tab, checked before the canvas hands a record to the kind. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WebTerminalId } from '@deepseek-ai/dsh-api-terminal-controller/types'
import { z } from 'zod'
import type { TerminalState } from './contract.ts'

/** A terminal identity as the Host accepts one: word characters, at most 128. This package's own are UUIDs. */
const TERMINAL_ID_PATTERN = /^[\w-]{1,128}$/u
/** The key the Host keeps a directory-owned terminal under, as `directoryPlace` makes it. */
const PLACE_PATTERN = /^directory:.+/su

const terminalId = z.string().regex(TERMINAL_ID_PATTERN).transform(value => brandString<WebTerminalId>(value))
const place = z.string().regex(PLACE_PATTERN).transform(value => brandString<SessionId>(value))

/** A record with another key, or another shape, is broken state; the canvas then shows the tab as one it cannot open. */
export const terminalStateSchema: z.ZodType<TerminalState> = z.strictObject({
  terminalId,
  place,
})
