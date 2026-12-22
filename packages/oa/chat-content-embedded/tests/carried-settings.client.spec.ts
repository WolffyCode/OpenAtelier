/** What the user hears when a setting does not come along to another directory. */
import { expect, it, vi } from 'vitest'
import { brandString } from '@deepseek-ai/dsh-brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { LostSetting } from '@openatelier/chat-composer-model'
import { settingsCarrier } from '../src/client/carried-settings.ts'
import { zh, type ComposerWords } from '../src/client/composer/locales.ts'

const [from, to] = [brandString<SessionId>('from'), brandString<SessionId>('to')]
const words: ComposerWords = (key, params) => zh[key].replace('{names}', typeof params?.names === 'string' ? params.names : '')

it('names every setting that did not come along, before the directory is changed', async () => {
  const carry = vi.fn<() => Promise<readonly LostSetting[]>>(() => Promise.resolve([]))
  const carrySettings = settingsCarrier({ carry }, words)
  carry.mockResolvedValueOnce([{ kind: 'mode' }, { kind: 'planning' }, { kind: 'switch', name: '语气' }])
  await expect(carrySettings(to, from)).rejects.toThrow('「模式、先做计划、语气」没能带到新文件夹')
  await expect(carrySettings(to, from)).resolves.toBeUndefined()
  expect(carry).toHaveBeenLastCalledWith(from, to)
})
