/** A stage's hold on the shell for closing, recording what it asks and shows (卡片实现规格 8.1, 8.2). */
import type { ConfirmRequest, ToastRequest } from '@openatelier/shell/client/contract'
import type { CardClosingServices } from '../../src/client/card-closing.ts'

/** What a test reads back: the questions asked, the bars shown. */
export interface RecordedClosing {
  readonly services: CardClosingServices
  readonly asked: ConfirmRequest[]
  readonly shown: ToastRequest[]
}

/**
 * Closing services that answer every question the same way and close at once, as with reduced motion.
 * @param answer - what every question is answered.
 * @returns the services and what they recorded.
 */
export function recordingClosing(answer = true): RecordedClosing {
  const asked: ConfirmRequest[] = []
  const shown: ToastRequest[] = []
  const services: CardClosingServices = {
    confirm: {
      ask: (question) => {
        asked.push(question)
        return Promise.resolve(answer)
      },
    },
    toasts: {
      show: (toast) => {
        shown.push(toast)
        return { dismiss: () => {}, nudge: () => {} }
      },
    },
    copy: {
      cardQuestion: name => `close card ${name}?`,
      tabQuestion: name => `close tab ${name}?`,
      goingWith: () => 'going with it:',
      unsaved: () => 'not saved',
      running: () => 'running',
      close: () => 'close',
      otherTabsQuestion: () => 'close the other tabs?',
      closeOthers: () => 'close others',
      closed: name => `closed ${name}`,
      undoTip: () => 'undo for 6 seconds',
    },
    closeAnchorOf: () => undefined,
    isMotionReduced: () => true,
  }
  return { services, asked, shown }
}
