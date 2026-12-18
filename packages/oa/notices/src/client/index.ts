/**
 * Browser half of the notices (E6, S11 二): `ctx.notices` for whoever has something to say, `ctx.noticeCenter` for the
 * bell, the notice center and the canvas list, and the marks the canvases draw: the dot after another canvas's name
 * and the dots at the canvas edges for cards off screen. The marks come from the model, so they stay with the bell and
 * the center gone.
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@openatelier/canvas/client/contract'
import type {} from '@openatelier/canvas/client/canvases-contract'
import type {} from '@openatelier/hosts/client/contract'
import type {} from '@openatelier/shell/client/contract'
import { NOTICE_CENTER_SERVICE, NOTICES_SERVICE, type NoticesService } from '../contract.ts'
import { canvasPlaces } from './canvas-places.ts'
import { HOST_NOTICE_SOURCE, HostNotices } from './host-notices.ts'
import { dictionaries, NOTICES_LOCALE } from './locales.ts'
import { NoticeModel } from './model.ts'
import { registerNoticeUi } from './ui/index.ts'

/** Browser services the notices use; `noticeCenter` is this plugin's own, so it is not injected. */
export const inject = ['slots', 'locale', 'barButtons', 'canvas', 'canvases', 'hosts', 'hostStatus']

/**
 * Provide `ctx.notices` and `ctx.noticeCenter`, hand the canvases their marks, and draw the bell and the center.
 * @param ctx - the browser plugin context.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const model = new NoticeModel({ storage: window.localStorage, places: canvasPlaces(ctx), host: ctx.hosts.local })
    const notices: NoticesService = { channel: pluginId => model.channel(pluginId) }
    const releaseNotices = ctx.reflect.provide(NOTICES_SERVICE, notices)
    const releaseCenter = ctx.reflect.provide(NOTICE_CENTER_SERVICE, model)
    const releaseCanvasMarks = ctx.canvases.registerMarks(model.unreadByCanvas)
    const releaseEdgeMarks = ctx.canvas.registerEdgeMarks(model.unreadByCard)
    const releaseLocale = ctx.locale.register(NOTICES_LOCALE, dictionaries)
    const t = ctx.locale.bind(NOTICES_LOCALE)
    const hostNotices = new HostNotices(model.appChannel(HOST_NOTICE_SOURCE), ctx.hostStatus.local, () => ({
      title: t('host.title'), lost: t('host.lost'), retrying: t('host.retrying'),
      nextAttempt: (attempt, seconds) => t('host.nextAttempt', { attempt, seconds }),
      unreachable: t('host.unreachable'), unreachableFor: t('host.unreachableFor'),
      retry: t('host.retry'), restart: t('host.restart'), back: t('host.back'),
    }))
    const releaseHostNotices = hostNotices.follow()
    const releaseUi = registerNoticeUi(ctx, model)
    // What is kept is written a moment after it changes; a window going away writes it at once.
    const keepNow = () => { model.keepNow() }
    window.addEventListener('pagehide', keepNow)
    return async () => {
      window.removeEventListener('pagehide', keepNow)
      releaseUi()
      releaseHostNotices()
      releaseLocale()
      releaseEdgeMarks()
      releaseCanvasMarks()
      await releaseCenter()
      await releaseNotices()
      model.dispose()
    }
  })
}
