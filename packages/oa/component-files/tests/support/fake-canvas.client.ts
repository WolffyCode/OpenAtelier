/** The canvas the file trees go on: the file plugin's stand-in, whose tabs also take a new state. */
import type { CardId, ComponentId } from '@openatelier/canvas/client/contract'
import { vi } from 'vitest'
import { FakeCanvas } from '../../../component-editor/tests/support/fakes.client.ts'
import { FILES_KIND, type FilesTabState } from '../../src/contract.ts'
import type { CanvasOfTrees } from '../../src/client/service.ts'

/** A canvas whose cards, tabs and focus a test arranges. */
export class TreeCanvas extends FakeCanvas implements CanvasOfTrees {
  readonly setState = vi.fn<CanvasOfTrees['setState']>(async (tabId, state) => {
    await Promise.resolve()
    this.components.set(this.components.getSnapshot().map(tab => tab.id === tabId ? { ...tab, state } : tab))
    return { status: 'written' }
  })

  /** Put a file tree in a card. @returns its tab. */
  addTree(cardId: CardId, state: FilesTabState = {}): ComponentId {
    return this.addTab(cardId, { kind: FILES_KIND, state })
  }
}
