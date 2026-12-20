// Specs that mount InputBar with a stub renderSlot draw its markup the way the composed default does.
import type { ReactNode } from 'react'
import type { ComposerBarViewProps } from '../src/client/contract/slots.ts'
import type { InputBarProps } from '../src/client/skeleton/InputBar.tsx'
import { InputBarView } from '../src/client/skeleton/InputBarView.tsx'

const VIEW_SLOT = 'conversation.composer.bar.view'

/**
 * Give a stub renderSlot the bar's default view.
 * @param stub - the spec's renderer for every other child slot.
 * @returns a renderer drawing InputBarView for the view slot and delegating the rest, without recording the view call.
 */
export function withDefaultBarView(stub: (key: string, owner: object) => ReactNode): InputBarProps['renderSlot'] {
  return ((key: string, owner: object) => key === VIEW_SLOT
    ? <InputBarView {...owner as ComposerBarViewProps} />
    : stub(key, owner)) as InputBarProps['renderSlot']
}
