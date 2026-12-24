/**
 * What a page needs to ask before it restarts the Host: what would stop, how that is drawn, and its copy.
 * @module @openatelier/settings-host/client/restart
 */
export { interruptedCopy } from './interrupted-copy.ts'
export type { InterruptedLocaleKey } from './interrupted-copy.ts'
export { InterruptedList } from './InterruptedList.tsx'
export { chatsAtWork, followInterruptions, isNothing, terminalName } from './interruptions.ts'
export type { ChatFacts, Interruptions } from './interruptions.ts'
