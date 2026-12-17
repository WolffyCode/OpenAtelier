/** File references contributed to the shared file menu. */
import type { Context } from '@deepseek-ai/cordis'
import { sessionDirectory } from '@deepseek-ai/dsh-api-session-controller/client/directories'
import type { ContextMenuTargetMap, MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import { resolveWorkspacePath, workspaceTitleOf } from '@deepseek-ai/dsh-util-workspace-path'
import type { ReferenceChatChoice, ReferenceChatTargets } from './chat-targets.ts'
import type { ReferenceKey } from './locales.ts'
import { HarnessError } from '@deepseek-ai/dsh-error'
import { REFERENCE_INSERTION_UNAVAILABLE } from './error-codes.ts'

/**
 * Add the captured file to a Session draft without submitting or replacing selected text: its own Session's, or, when
 * a chooser decides where references go, the conversation the user picks from its choices.
 * @param ctx - reference plugin's menu and conversation dependencies.
 * @param t - localized labels and failure feedback.
 * @param chatTargets - the chooser holder; empty, the file goes to its own Session.
 */
export function registerReferenceMenu(ctx: Context, t: (key: ReferenceKey) => string, chatTargets: ReferenceChatTargets): void {
  ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
    name: 'contextMenu.icon', key: 'reference.addToChat',
  }, IconPlusOutlineRegular))
  const targetInput = ({ sessionId }: ContextMenuTargetMap['file']) => {
    const binding = ctx.sessions.binding(sessionId)
    if (binding === undefined) return undefined
    const input = ctx.conversation.input.for(binding.ctx)
    // A released or replaced binding must not receive the reference captured for its predecessor.
    const editable = (): boolean => ctx.sessions.binding(sessionId) === binding && input.canInsertReferences()
    return { input, editable }
  }
  ctx.effect(() => ctx.contextMenus.register({
    id: 'reference.file', target: 'file', order: 300,
    // Draft editability is read when the menu opens; run rechecks it before inserting.
    observe: () => [ctx.locale],
    resolve: (target, signal) => {
      const path = resolveWorkspacePath(sessionDirectory(ctx.sessions, target.sessionId), target.path)
      const mention = formatFileMention({ path, kind: 'file' }, false)
      const reference = mention === undefined ? undefined : {
        source: 'reference', ref: mention, label: workspaceTitleOf(path), appearance: 'file', clipboardText: mention,
      } as const
      const item = { id: 'addToChat', icon: { key: 'reference.addToChat' }, separatorBefore: true, failureLabel: t('menu.addToChatFailed') }
      const intoOwnSession = (): MenuAction[] => {
        const current = targetInput(target)
        return [{
          ...item, label: t('menu.addToChat'),
          disabled: reference === undefined || current === undefined || !current.editable(),
          run: () => {
            if (reference === undefined || current === undefined || !current.editable()
              || !current.input.addReferences([reference])) throw new Error('File reference insertion unavailable')
            current.input.focus()
          },
        }]
      }
      const intoChoice = (choice: ReferenceChatChoice): MenuAction => ({
        id: `addToChat:${choice.id}`, label: choice.label, failureLabel: item.failureLabel,
        ...choice.icon === undefined ? {} : { icon: choice.icon },
        ...choice.separatorBefore === true ? { separatorBefore: true } : {},
        ...choice.headingBefore === undefined ? {} : { headingBefore: choice.headingBefore },
        ...choice.disabled === true ? { disabled: true } : {},
        ...choice.disabledReason === undefined ? {} : { disabledReason: choice.disabledReason },
        ...choice.note === undefined ? {} : { note: choice.note },
        ...choice.noteStyle === undefined ? {} : { noteStyle: choice.noteStyle },
        run: () => {
          if (reference === undefined) throw new HarnessError('File reference insertion unavailable', REFERENCE_INSERTION_UNAVAILABLE)
          return choice.add([reference])
        },
      })
      const chooser = chatTargets.current
      if (chooser === undefined) return intoOwnSession()
      return chooser.choices(target.sessionId, signal, { label: workspaceTitleOf(path) }).then((choices) => {
        if (choices === undefined) return intoOwnSession()
        const icon = chooser.icon ?? item.icon
        return [{ ...item, icon, label: t('menu.addToChatChoose'), disabled: reference === undefined, children: choices.map(intoChoice) }]
      })
    },
  }), 'ui-reference: file context menu')
}
