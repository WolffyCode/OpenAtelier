// @vitest-environment jsdom
/** What is said above the draft of a conversation that goes to somebody else, or could not. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ComposerModel, Handover } from '@openatelier/chat-composer-model'
import { HandoverStrip } from '../src/client/composer/Handover.tsx'
import { ComposerLanguage, zh, type ComposerWords } from '../src/client/composer/locales.ts'

afterEach(cleanup)

const words: ComposerWords = (key: keyof typeof zh, params = {}) =>
  Object.entries(params).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, String(value)), zh[key])

function show(more: Partial<Handover> = {}) {
  const model = { cancelSwitch: vi.fn(), retrySwitch: vi.fn() }
  const handover: Handover = { name: 'Codex', isOfficial: false, icon: 'codex', tasks: 0, phase: 'chosen', from: 'Claude', ...more }
  const { container } = render(<ComposerLanguage.Provider value={words}>
    <HandoverStrip handover={handover} model={model as Partial<ComposerModel> as ComposerModel} />
  </ComposerLanguage.Provider>)
  return { model, lines: () => [...container.querySelectorAll('p > *')].map(({ textContent }) => textContent) }
}
const press = (name: string) => { fireEvent.click(screen.getByRole('button', { name })) }

it.each([
  [{}, ['下一条起由 Codex 接手', '只带最近的对话，图片和思考不带']],
  [{ tasks: 2 }, ['下一条起由 Codex 接手', '只带最近的对话，后台那 2 件不再管']],
  [{ stricterMode: '每次都问' }, ['下一条起由 Codex 接手', '只带最近的对话，权限先用“每次都问”']],
  [{ tasks: 1, stricterMode: '每次都问' }, ['下一条起由 Codex 接手', '只带最近的对话，后台那 1 件不再管，权限先用“每次都问”']],
  [{ name: 'Anthropic', isOfficial: true }, ['下一条起由官方接手', '只带最近的对话，图片和思考不带']],
])('says who goes on and what is lost', (more, said) => {
  expect(show(more).lines()).toEqual(said)
})

it('says why it did not move, with the one thing to do about it', () => {
  const { model, lines } = show({ phase: 'failed' })
  expect(lines()).toEqual(['没换成，Codex 打不开', '还是 Claude 在聊'])
  press('再试')
  expect(model.retrySwitch).toHaveBeenCalledOnce()
})
