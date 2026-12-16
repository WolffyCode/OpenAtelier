/** Browser shell owning the root, the navigation lifetime, the OpenAtelier theme. */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-theme/client'
import type {} from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '../contract.ts'
import { ShellLayout } from './layout.ts'
import { OPENATELIER_THEME_TOKENS, THEME_SOURCE } from './theme-tokens.ts'
import { ShellFrame } from './ShellFrame.tsx'
import { ThemePresenter } from './theme-presenter.ts'

/** Browser services needed before mounting the frame. */
export const inject = ['slots', 'theme', 'locale', 'uiSession', 'sessions']

/** Keep root slots, layout and theme scoped to this activation.
 * @param ctx - Browser context with the Session surface registry.
 */
export function apply(ctx: Context): void {
  ctx.effect(() => {
    const layout = new ShellLayout()
    const releasePanel = ctx.slots.provideRoot({ hooks: { panelInfo: layout.panelInfo } })
    const releaseLayout = ctx.reflect.provide('layout', layout)
    const releaseRoot = ctx.slots.register({
      name: 'root',
      locale: 'common',
      children: {
        'oa.shell.stage': { kind: 'single', scope: 'root' },
        'oa.shell.island.canvas': { kind: 'single', scope: 'root' },
        'oa.shell.island.item': { kind: 'list', scope: 'root' },
        'shell.overlay': { kind: 'list', scope: 'root' },
        'shell.bottom': { kind: 'single', scope: 'root' },
      },
      inject: () => ({ hooks: { commandTarget: ctx.uiSession.surfaces.commandTarget } }),
    }, ShellFrame)
    return () => {
      releaseRoot()
      releasePanel()
      layout.dispose()
      return releaseLayout()
    }
  }, 'shell: frame')
  // The replacement shell owns theme presentation when the original layout is disabled.
  /* jscpd:ignore-start */
  ctx.effect(() => {
    const presenter = new ThemePresenter()
    presenter.start()
    presenter.apply(ctx.theme.getTheme())
    const off = ctx.on('theme/change', (snapshot) => { presenter.apply(snapshot) })
    return () => {
      off()
      presenter.dispose()
    }
  }, 'shell: theme')
  /* jscpd:ignore-end */
  ctx.effect(() => ctx.theme.overrideTokens(THEME_SOURCE, OPENATELIER_THEME_TOKENS), 'shell: OpenAtelier theme tokens')
}
