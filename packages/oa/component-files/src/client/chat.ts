/**
 * Files of a tree going into a conversation (目录树能力表 L3): as references in its input, unsent. Which conversations there
 * are is the chooser's to say.
 * @module
 */
import type { MenuAction } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { ReferenceInsert } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { ReferenceChatChoice, ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import { formatFileMention } from '@deepseek-ai/dsh-file-reference/grammar'
import type { TreeItem } from './clipboard.ts'
import type { FilesTranslate } from './menu.ts'

/**
 * Files and folders as a conversation's input takes them. Their paths stay absolute, so that they are the same wherever
 * the conversation works.
 * @param items - the files and folders.
 * @returns the references; undefined when one of the paths cannot be written in a message, as one with a line break.
 */
export function referencesTo(items: readonly TreeItem[]): readonly ReferenceInsert[] | undefined {
  const references: ReferenceInsert[] = []
  for (const { path, name, isFolder } of items) {
    const mention = formatFileMention({ path: isFolder ? `${path}/` : path, kind: 'file' }, false)
    if (mention === undefined) return undefined
    references.push({
      source: 'reference', ref: mention, label: isFolder ? `${name}/` : name, appearance: isFolder ? 'folder' : 'file', clipboardText: mention,
    })
  }
  return references
}

/**
 * What files are called together.
 * @param items - the files.
 * @param t - the dictionary.
 * @returns the name of the only one, or how many.
 */
export function nameOfAll(items: readonly TreeItem[], t: FilesTranslate): string {
  const [first] = items
  return items.length === 1 && first !== undefined ? first.name : t('drop.count', { count: String(items.length) })
}

/**
 * The row that puts files into a conversation: at once when there is only one, else after choosing which.
 * @param items - the files.
 * @param chooser - who knows the conversations; undefined while the application has none.
 * @param t - the dictionary.
 * @param signal - aborted when the menu goes away.
 * @returns the row; none without conversations.
 */
export async function chatRow(
  items: readonly TreeItem[], chooser: ReferenceChatChooser | undefined, t: FilesTranslate, signal: AbortSignal,
): Promise<MenuAction[]> {
  const choices = items.length === 0 ? undefined : await chooser?.choices(undefined, signal, { label: nameOfAll(items, t) })
  if (choices === undefined) return []
  const references = referencesTo(items)
  const row = {
    id: 'add-to-chat', separatorBefore: true, failureLabel: t('menu.addToChatFailed'), ...chooser?.icon === undefined ? {} : { icon: chooser.icon },
  }
  if (references === undefined) return [{ ...row, label: t('menu.addToChat'), disabled: true, disabledReason: t('menu.unwritablePath') }]
  const [only, ...others] = choices.filter(choice => choice.isNew !== true)
  if (only !== undefined && others.length === 0 && only.disabled !== true) {
    return [{ ...row, label: t('menu.addToChat'), run: () => only.add(references) }]
  }
  const childOf = (choice: ReferenceChatChoice): MenuAction => ({
    id: `add-to-chat:${choice.id}`, label: choice.label, failureLabel: row.failureLabel,
    ...choice.icon === undefined ? {} : { icon: choice.icon },
    ...choice.separatorBefore === true ? { separatorBefore: true } : {},
    ...choice.headingBefore === undefined ? {} : { headingBefore: choice.headingBefore },
    ...choice.disabled === true ? { disabled: true } : {},
    ...choice.disabledReason === undefined ? {} : { disabledReason: choice.disabledReason },
    ...choice.note === undefined ? {} : { note: choice.note },
    ...choice.noteStyle === undefined ? {} : { noteStyle: choice.noteStyle },
    run: () => choice.add(references),
  })
  return [{ ...row, label: t('menu.addToChatChoose'), children: choices.map(childOf) }]
}
