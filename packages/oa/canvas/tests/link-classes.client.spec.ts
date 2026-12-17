import { describe, expect, it } from 'vitest'
import { LINK_CLASSES, linkClassRank, sceneOfAddress } from '../src/client/link-classes.ts'

describe('which linked scene an address opens (S9 联动的类)', () => {
  it.each([
    ['src/session.ts', 'openatelier.core/code'],
    ['dsh-resource://file/absolute/workspace/index.html', 'openatelier.core/code'],
    ['Dockerfile', 'openatelier.core/code'],
    ['src/session.ts:12:4', 'openatelier.core/code'],
    ['docs/会话续期.md', 'openatelier.core/document'],
    ['dsh-resource://file/session/notes.md', 'openatelier.core/document'],
    ['LICENSE', 'openatelier.core/document'],
    ['C:\\w\\report.PDF', 'openatelier.core/document'],
    ['shots/登录页截图.png', 'openatelier.core/image'],
    ['dsh-resource://file/absolute/home/me/logo.svg?raw', 'openatelier.core/image'],
    ['http://localhost:5173/login', 'openatelier.core/web'],
    ['HTTPS://example.com/a.png', 'openatelier.core/web'],
    ['dsh-resource://subagentchat/session/c1?parent=parent&mode=one-shot', 'openatelier.core/subagent'],
  ])('reads %s as %s', (address, scene) => {
    expect(sceneOfAddress(address)).toBe(scene)
  })

  it('opens no other DeepSeek Harness resource', () => {
    expect(sceneOfAddress('dsh-resource://plan/one')).toBeUndefined()
    expect(sceneOfAddress('dsh-resource://changes-review/x')).toBeUndefined()
  })

  it('keeps S9\'s order, which picks a line\'s colour, and puts scenes outside it last', () => {
    expect(LINK_CLASSES.map(linkClass => linkClass.scene)).toEqual([
      'openatelier.core/code', 'openatelier.core/document', 'openatelier.core/image', 'openatelier.core/web',
      'openatelier.core/subagent', 'openatelier.core/conversation',
    ])
    expect(linkClassRank('openatelier.core/web')).toBe(3)
  })
})
