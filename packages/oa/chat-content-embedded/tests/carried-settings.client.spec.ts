/** What the user hears when a setting does not come along to another directory, and when settings are taken along again. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LostSetting } from '@openatelier/chat-composer-model'
import { carriedSettings } from '../src/client/carried-settings.ts'
import { zh, type ComposerWords } from '../src/client/composer/locales.ts'

const [from, to] = [brandString<SessionId>('from'), brandString<SessionId>('to')]
const words: ComposerWords = (key, params) => zh[key].replace('{names}', typeof params?.names === 'string' ? params.names : '')

function setup() {
  let set = 'read-only'
  const carry = vi.fn<() => Promise<readonly LostSetting[]>>(() => Promise.resolve([]))
  const settings = carriedSettings({ carry, settingsKey: () => set }, words)
  return { carry, settings, change: (value: string) => { set = value } }
}

it('names every setting that did not come along, before the directory is changed', async () => {
  const { carry, settings } = setup()
  carry.mockResolvedValueOnce([{ kind: 'mode' }, { kind: 'planning' }, { kind: 'switch', name: '语气' }])
  await expect(settings.carry(to, from)).rejects.toThrow('「模式、先做计划、语气」没能带到新目录')
  await expect(settings.carry(to, from)).resolves.toBeUndefined()
})

it('takes the settings along again only when one was set meanwhile, and says when that did not work', async () => {
  const { carry, settings, change } = setup()
  await settings.carry(to, from)
  expect(await settings.catchUp(to, from)).toBeUndefined()
  expect(carry).toHaveBeenCalledOnce()
  change('full')
  expect(await settings.catchUp(to, from)).toBeUndefined()
  expect(carry).toHaveBeenCalledTimes(2)
  change('ask')
  carry.mockResolvedValueOnce([{ kind: 'mode' }])
  expect(await settings.catchUp(to, from)).toBe(zh.settingsLate.replace('{names}', '模式'))
  change('plan')
  vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
  carry.mockRejectedValueOnce(new Error('offline'))
  expect(await settings.catchUp(to, from)).toBe(zh.settingsUnsure)
})
