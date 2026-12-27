/** The window side of a transcript in its tests. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { SessionRequestId } from '@deepseek-ai/dsh-api-session-controller/types'
import type { TranscriptContext } from '../../src/client/transcript/transcript.ts'

/** The request that sent the message `sent-here`. */
export const request = brandString<SessionRequestId>('request')

/** What a transcript asks of its window, in words that are easy to tell apart. */
export const transcriptContext: TranscriptContext = {
  model: { provider: 'supplier', model: 'model' }, now: () => 1000,
  words: { truncated: 'cut', denied: 'refused', stopped: 'stopped' },
  failures: {
    'login-required': 'Sign in', 'key-refused': 'Check the key', 'rate-limited': 'Wait', 'usage-limit': 'Used up', 'service-error': 'Service', timeout: 'Slow',
    disconnected: 'Lost', 'context-full': 'Full', 'not-installed': 'Gone', 'turn-failed': '',
  },
  unexplained: { afterWords: 'See above', alone: 'No reason came' },
  rejectedPlan: 'Rejected plan',
  retried: 'tried again',
  compaction: { running: 'compacting', done: 'compacted', stopped: 'left', failed: 'failed', sizes: (before, after) => `${String(before)}>${String(after)}` },
  requestOf: message => message === 'sent-here' ? request : undefined,
  changesAfter: () => [],
  moved: ({ to }) => ({ title: `now ${String(to?.agentId)}` }),
  moving: () => ({ title: 'on its way' }),
  iconOf: agent => `${agent}-icon`,
  childUpdate: (event, title, child) => ({ title: `${title} ${event}`, ...child === undefined ? {} : { opens: brandString<SessionId>(child.id) } }),
}
