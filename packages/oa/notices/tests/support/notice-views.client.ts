/** Notices as the center draws them, built to the contract, with only what a test is about given. */
import { brandString } from '@deepseek-ai/dsh-brand'
import type { CanvasId } from '@openatelier/canvas/types'
import type { HostId } from '@openatelier/hosts/client/contract'
import { projectColorVar } from '@openatelier/ui-brand/client/palette'
import type { NoticeKey, NoticeView } from '../../src/contract.ts'

/** Wednesday 2026-12-16 15:30 local time. */
export const NOW = new Date(2026, 11, 16, 15, 30).getTime()
const MINUTE_MS = 60_000

/**
 * @param id - the notice's key.
 * @param view - what differs from an unread `info` reply posted a minute ago.
 * @returns the notice.
 */
export function noticeView(id: string, view: Partial<NoticeView> = {}): NoticeView {
  return {
    // The model makes keys; a test only needs them distinct.
    key: `component-chat/${id}` as NoticeKey,
    kind: 'chat.replied',
    level: 'info',
    icon: 'github/comment',
    tone: 'primary',
    title: id,
    event: '回了话',
    time: NOW - MINUTE_MS,
    source: { pluginId: 'component-chat', hostId: brandString<HostId>('local') },
    actions: [],
    isResolved: false,
    isRead: false,
    merged: [],
    isSettling: false,
    isFromApp: false,
    cardCount: 1,
    ...view,
  }
}

/** A canvas as a notice names it. */
export const PURPLE_CANVAS = { id: brandString<CanvasId>('c1'), name: '登录重构', color: projectColorVar('purple') }

/** @returns an `action` notice waiting for approval. */
export function approval(id: string, view: Partial<NoticeView> = {}): NoticeView {
  return noticeView(id, {
    kind: 'chat.approval', level: 'action', tone: 'attention', icon: 'status/warning', event: '等你批准', goLabel: '去批准',
    actions: [{ id: 'allow', label: '允许一次' }, { id: 'deny', label: '不行' }], ...view,
  })
}
