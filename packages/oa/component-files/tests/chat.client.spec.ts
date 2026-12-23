/** Files of a tree going into a conversation: which references, and when the conversation is asked for. */
import type { ReferenceChatChoice, ReferenceChatChooser } from '@deepseek-ai/dsh-client-ui-reference/client'
import { expect, it, vi } from 'vitest'
import { chatRow, referencesTo } from '../src/client/chat.ts'
import { dictionaries, type FilesLocaleKey } from '../src/client/locales.ts'

const { zh } = dictionaries
const t = (key: FilesLocaleKey, params: Readonly<Record<string, string>> = {}): string => (
  zh[key].replace(/\{(\w+)\}/gu, (_all, name: string) => params[name] ?? '')
)
const FILE = { path: '/work/工作 目录/a b.ts', name: 'a b.ts', isFolder: false }
const FOLDER = { path: '/work/src', name: 'src', isFolder: true }

function chooserOf(...conversations: Partial<ReferenceChatChoice>[]) {
  const add = vi.fn<ReferenceChatChoice['add']>(() => Promise.resolve())
  const fresh: ReferenceChatChoice = { id: 'new', label: '新开一个对话', isNew: true, separatorBefore: true, add }
  const listed = conversations.map((choice, index): ReferenceChatChoice => ({ id: `c${index}`, label: `对话 ${index}`, add, ...choice }))
  const choices = vi.fn<ReferenceChatChooser['choices']>(() => Promise.resolve([...listed, fresh]))
  return { add, choices, chooser: { choices } satisfies ReferenceChatChooser }
}

const rowOf = async (items: Parameters<typeof chatRow>[0], chooser: ReferenceChatChooser | undefined) => (
  (await chatRow(items, chooser, t, new AbortController().signal))[0]
)

it('names files and folders by their whole paths, and no path a message cannot hold', () => {
  expect(referencesTo([FILE, FOLDER])).toEqual([
    { source: 'reference', ref: '@"/work/工作 目录/a b.ts"', label: 'a b.ts', appearance: 'file', clipboardText: '@"/work/工作 目录/a b.ts"' },
    { source: 'reference', ref: '@/work/src/', label: 'src/', appearance: 'folder', clipboardText: '@/work/src/' },
  ])
  expect(referencesTo([FOLDER, { ...FILE, path: '/work/a\nb' }])).toBeUndefined()
})

it('adds to the only conversation at once, and asks which of several, or of none', async () => {
  const one = chooserOf({})
  const row = await rowOf([FILE, FOLDER], one.chooser)
  expect([row?.label, row?.children]).toEqual([zh['menu.addToChat'], undefined])
  expect(one.choices).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), { label: '2 项' })
  await row?.run?.()
  expect(one.add).toHaveBeenCalledExactlyOnceWith(referencesTo([FILE, FOLDER]))
  const two = await rowOf([FILE], chooserOf({}, { disabled: true, disabledReason: '不在线' }).chooser)
  expect([two?.label, two?.children?.map(child => [child.label, child.disabled])]).toEqual([
    zh['menu.addToChatChoose'], [['对话 0', undefined], ['对话 1', true], ['新开一个对话', undefined]],
  ])
  // One that takes nothing now is no reason to say nothing of a new one.
  expect((await rowOf([FILE], chooserOf({ disabled: true }).chooser))?.children).toHaveLength(2)
  expect((await rowOf([FILE], chooserOf().chooser))?.children).toHaveLength(1)
})

it('is not there without conversations or for the directory itself, and greyed for a path no message holds', async () => {
  expect(await rowOf([FILE], undefined)).toBeUndefined()
  expect(await rowOf([], chooserOf({}).chooser)).toBeUndefined()
  expect(await rowOf([{ ...FILE, path: '/work/a\nb' }], chooserOf({}).chooser)).toMatchObject({ disabled: true, disabledReason: zh['menu.unwritablePath'] })
})
