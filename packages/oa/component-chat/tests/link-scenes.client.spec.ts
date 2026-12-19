import { CHAT_SCENES } from '@openatelier/component-chat/client/contract'
import { describe, expect, it } from 'vitest'
import { sceneOfAddress } from '../src/client/link-scenes.ts'

describe('which linked scene an address opens (S9 联动的类)', () => {
  it.each([
    ['src/session.ts', CHAT_SCENES.code],
    ['dsh-resource://file/absolute/workspace/index.html', CHAT_SCENES.code],
    ['Dockerfile', CHAT_SCENES.code],
    ['src/session.ts:12:4', CHAT_SCENES.code],
    ['docs/会话续期.md', CHAT_SCENES.document],
    ['dsh-resource://file/session/notes.md', CHAT_SCENES.document],
    ['LICENSE', CHAT_SCENES.document],
    ['C:\\w\\report.PDF', CHAT_SCENES.document],
    ['shots/登录页截图.png', CHAT_SCENES.image],
    ['dsh-resource://file/absolute/home/me/logo.svg?raw', CHAT_SCENES.image],
    ['http://localhost:5173/login', CHAT_SCENES.web],
    ['HTTPS://example.com/a.png', CHAT_SCENES.web],
    ['dsh-resource://subagentchat/session/c1?parent=parent&mode=one-shot', CHAT_SCENES.subagent],
  ])('reads %s as %s', (address, scene) => {
    expect(sceneOfAddress(address)).toBe(scene)
  })

  it('opens no other DeepSeek Harness resource', () => {
    expect(sceneOfAddress('dsh-resource://plan/one')).toBeUndefined()
    expect(sceneOfAddress('dsh-resource://changes-review/x')).toBeUndefined()
  })
})
