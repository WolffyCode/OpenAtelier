/**
 * What is dragged from a tree over the other cards (目录树能力表 L6): a card of files opens it, a conversation takes it into
 * its input, a terminal gets its path. The card under the pointer lights and says so at its foot. Trees see to
 * themselves, and what other programs drag is the canvas's.
 * @module
 */
import type { ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import type { CanvasService, CardId, ComponentSummary } from '@openatelier/canvas/client/contract'
import { CHAT_KIND } from '@openatelier/component-chat/contract'
import { EDITOR_KIND } from '@openatelier/component-editor/client/contract'
import { TERMINAL_KIND, type TerminalService, type TerminalState } from '@openatelier/component-terminal/client/contract'
import { nameOfAll, referencesTo } from './chat.ts'
import type { TreeItem } from './clipboard.ts'
import { DRAG_TYPE, droppedFiles, type TreeDrag } from './dragging.ts'
import type { FilesLocaleKey } from './locales.ts'
import type { FilesTranslate } from './menu.ts'
import type { FileTrees } from './trees.ts'

/** What the drops go by. */
export interface CardDropPorts {
  readonly canvas: Pick<CanvasService, 'cards' | 'components' | 'lightDrop' | 'reveal'>
  readonly drag: TreeDrag
  readonly trees: Pick<FileTrees, 'openIn'>
  readonly chooser: () => ReferenceChatChooser | undefined
  readonly terminals: () => Pick<TerminalService, 'insertPaths'> | undefined
  /** Say why something did not go where it was let go. */
  readonly refuse: (words: string) => void
  readonly t: FilesTranslate
}

/** The tab a card shows, and what it does with files. */
interface Receiver {
  readonly tab: ComponentSummary
  readonly labelKey: Extract<FilesLocaleKey, `drop.${string}`>
  /** Take the files, let go at a point. */
  readonly take: (items: readonly TreeItem[], at: DOMRect) => Promise<void>
}

/** Follows a tree's drag over the other cards. */
export class CardDrops {
  private lit: CardId | undefined

  /** @param ports - what they go by. */
  constructor(private readonly ports: CardDropPorts) {}

  /**
   * Follow the drags in a window; before the canvas and the cards hear of them, which know these files only as a system's.
   * @param window - the window.
   * @returns the release.
   */
  follow(window: Window): () => void {
    const stopping = new AbortController()
    const hearing = { capture: true, signal: stopping.signal }
    window.addEventListener('dragenter', (event) => { this.over(event) }, hearing)
    window.addEventListener('dragover', (event) => { this.over(event) }, hearing)
    window.addEventListener('dragleave', (event) => { if (event.relatedTarget === null) this.light(undefined) }, hearing)
    window.addEventListener('dragend', () => { this.light(undefined) }, hearing)
    window.addEventListener('drop', (event) => { this.drop(event) }, hearing)
    return () => {
      stopping.abort()
      this.light(undefined)
    }
  }

  private over(event: DragEvent): void {
    const receiver = this.receiverOf(event)
    this.light(receiver)
    if (receiver === undefined) return
    event.preventDefault()
    event.stopPropagation()
    if (event.dataTransfer !== null) event.dataTransfer.dropEffect = 'copy'
  }

  private drop(event: DragEvent): void {
    const receiver = this.receiverOf(event)
    this.light(undefined)
    if (receiver === undefined) return
    event.preventDefault()
    event.stopPropagation()
    const items = this.ports.drag.entries
    this.ports.drag.end()
    receiver.take(items, new DOMRect(event.clientX, event.clientY)).catch((error: unknown) => {
      console.warn('files: what was let go was not taken', error)
      this.ports.refuse(this.ports.t('drop.notTaken'))
    })
  }

  private light(receiver: Receiver | undefined): void {
    const cardId = receiver?.tab.cardId
    if (this.lit === cardId) return
    this.lit = cardId
    const { canvas, drag, t } = this.ports
    canvas.lightDrop(receiver === undefined
      ? undefined
      : { cardId: receiver.tab.cardId, label: t(receiver.labelKey, { what: nameOfAll(drag.entries, t) }) })
  }

  /** The card under the pointer, when it takes what is dragged. */
  private receiverOf({ type, target, dataTransfer }: DragEvent): Receiver | undefined {
    const { canvas, drag, chooser, terminals } = this.ports
    if (drag.current === undefined || !(target instanceof Element)) return undefined
    if (!drag.isSure && dataTransfer?.types.includes(DRAG_TYPE) !== true) {
      // Native transfers disclose paths only at drop. Leave unrelated files to the canvas.
      if (type !== 'drop' || dataTransfer === null || !dataTransfer.types.includes('Files')) return undefined
      if (droppedFiles(dataTransfer, drag) !== drag.current) return undefined
    }
    const cardId = target.closest<HTMLElement>('[data-oa-card]')?.dataset.oaCard
    const card = canvas.cards.getSnapshot().find(each => each.id === cardId && each.status === 'open')
    const tab = canvas.components.getSnapshot().find(each => each.id === card?.selected)
    if (tab === undefined) return undefined
    if (tab.kind === EDITOR_KIND && !drag.entries.some(item => item.isFolder)) {
      return { tab, labelKey: 'drop.openHere', take: (items, at) => this.ports.trees.openIn(tab.cardId, items.map(item => item.path), at) }
    }
    if (tab.kind === CHAT_KIND && chooser() !== undefined) {
      return { tab, labelKey: 'drop.toChat', take: items => this.toChat(tab, items) }
    }
    if (tab.kind === TERMINAL_KIND && terminals() !== undefined) {
      return { tab, labelKey: 'drop.toTerminal', take: items => this.toTerminal(tab, items) }
    }
    return undefined
  }

  private async toChat(tab: ComponentSummary, items: readonly TreeItem[]): Promise<void> {
    const { chooser, refuse, t } = this.ports
    const references = referencesTo(items)
    if (references === undefined) {
      refuse(t('menu.unwritablePath'))
      return
    }
    const choices = await chooser()?.choices(undefined, new AbortController().signal, { label: nameOfAll(items, t) }, tab.id)
    const choice = choices?.find(each => each.id === tab.id)
    if (choice === undefined || choice.disabled === true) refuse(choice?.disabledReason ?? t('drop.notTaken'))
    else await choice.add(references)
  }

  private async toTerminal(tab: ComponentSummary, items: readonly TreeItem[]): Promise<void> {
    const { canvas, refuse, t } = this.ports
    const { terminalId } = tab.state as TerminalState
    const outcome = await this.ports.terminals()?.insertPaths(terminalId, items.map(item => item.path))
    if (outcome === 'inserted') await canvas.reveal(tab.id, { userInitiated: true, focus: true })
    else refuse(t(outcome === 'unwritable-path' ? 'drop.unwritable' : 'drop.terminalBusy'))
  }
}
