/** A stage's hold on the shell, recording what it asks and shows (卡片实现规格 8.1, 8.2; S10 三). */
import type { ConfirmRequest, ToastRequest } from '@openatelier/shell/client/contract'
import type { StageShellServices } from '../../src/client/stage-services.ts'

/** What a test reads back: the questions asked, the bars shown. */
export interface RecordedShell {
  readonly services: StageShellServices
  readonly asked: ConfirmRequest[]
  readonly shown: ToastRequest[]
}

/**
 * Shell services that answer every question the same way, with reduced motion so cards close and slide at once.
 * @param answer - what every question is answered.
 * @returns the services and what they recorded.
 */
export function recordingShell(answer = true): RecordedShell {
  const asked: ConfirmRequest[] = []
  const shown: ToastRequest[] = []
  const services: StageShellServices = {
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
    closingCopy: {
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
      linkedBody: count => `linked with ${String(count)}:`,
      linkOut: (scenes, card) => `${scenes.join('+')} → ${card}`,
      linkIn: (card, scenes) => `${card} → ${scenes.join('+')}`,
    },
    stackingCopy: {
      unstack: () => 'unstack',
      unstacked: count => `unstacked ${String(count)}`,
      restoreFirst: () => 'restore first',
      nothingStacked: () => 'nothing stacked',
      undoTip: () => 'works for 6 seconds',
    },
    outOfReachDrop: () => 'backend offline, add once it is back',
    zoomChip: () => undefined,
    closeAnchorOf: () => undefined,
    isMotionReduced: () => true,
  }
  return { services, asked, shown }
}
