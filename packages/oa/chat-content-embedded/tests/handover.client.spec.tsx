// @vitest-environment jsdom
/** What is said above the draft of a conversation that goes to somebody else, or could not. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { CliStep, ComposerModel, Handover } from '@openatelier/chat-composer-model'
import { HandoverStrip } from '../src/client/composer/Handover.tsx'
import { ComposerLanguage, zh, type ComposerWords } from '../src/client/composer/locales.ts'

afterEach(cleanup)

const words: ComposerWords = (key: keyof typeof zh, params = {}) =>
  Object.entries(params).reduce<string>((text, [name, value]) => text.replace(`{${name}}`, String(value)), zh[key])

function show(more: Partial<Handover> = {}) {
  const model = { cancelSwitch: vi.fn(), retrySwitch: vi.fn(), changeWaiting: vi.fn() }
  const takeStep = vi.fn()
  const handover: Handover = { name: 'Codex', isOfficial: false, icon: 'codex', tasks: 0, phase: 'chosen', from: 'Claude', canTakeBack: true, ...more }
  const { container } = render(<ComposerLanguage.Provider value={words}>
    <HandoverStrip handover={handover} model={model as Partial<ComposerModel> as ComposerModel} takeStep={takeStep} />
  </ComposerLanguage.Provider>)
  return { model, takeStep, lines: () => [...container.querySelectorAll('p > *, [data-oa-handover-waiting] p')].map(({ textContent }) => textContent) }
}
const press = (name: string) => { fireEvent.click(screen.getByRole('button', { name })) }

it.each([
  [{}, ['下一条起由 Codex 接手', '只带最近的对话，图片和思考不带']],
  [{ tasks: 2 }, ['下一条起由 Codex 接手', '只带最近的对话，后台那 2 件不再管']],
  [{ stricterMode: '每次都问' }, ['下一条起由 Codex 接手', '只带最近的对话，权限先用“每次都问”']],
  [{ tasks: 1, stricterMode: '每次都问' }, ['下一条起由 Codex 接手', '只带最近的对话，后台那 1 件不再管，权限先用“每次都问”']],
  [{ name: 'Anthropic', isOfficial: true }, ['下一条起由 官方 接手', '只带最近的对话，图片和思考不带']],
  [{ phase: 'leaving' as const }, []],
])('says who goes on and what is lost', (more, said) => {
  expect(show(more).lines()).toEqual(said)
})

it('shows the message that waits, which only an empty composer takes back', () => {
  const { model, lines } = show({ phase: 'waiting', waiting: '顺便把退出登录也改了' })
  expect(lines()).toEqual(['这一轮跑完由 Codex 接手', '只带最近的对话，图片和思考不带', '顺便把退出登录也改了'])
  press('编辑')
  press('删掉')
  expect(model.changeWaiting.mock.calls).toEqual([['edit'], ['remove']])
  press('不换了')
  expect(model.cancelSwitch).toHaveBeenCalledOnce()
  cleanup()
  show({ phase: 'waiting', waiting: '', canTakeBack: false })
  expect(['不换了', '编辑', '删掉'].map(name => screen.getByRole<HTMLButtonElement>('button', { name }).disabled)).toEqual([true, true, false])
})

it('says why it did not move, with the one thing to do about it', () => {
  const signIn: CliStep = { cli: { id: 'codex', label: 'Codex' }, step: 'signIn', supplierId: 'own' }
  const { takeStep, lines } = show({ phase: 'failed', signIn })
  expect(lines()).toEqual(['没换成，Codex 没登录', '还是 Claude 在聊'])
  press('去登录')
  expect(takeStep).toHaveBeenCalledExactlyOnceWith(signIn)
  cleanup()
  const again = show({ phase: 'failed' })
  expect(again.lines()[0]).toBe('没换成，Codex 打不开')
  press('再试')
  expect(again.model.retrySwitch).toHaveBeenCalledOnce()
})
