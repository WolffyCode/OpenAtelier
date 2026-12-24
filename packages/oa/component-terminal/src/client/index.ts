/**
 * Canvas registration of the terminal tab, and the `ctx.terminal` service every caller opens terminals through: the
 * grid, a tab's own 「新建终端」, and later a conversation's "open a terminal here".
 * @module
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-api-terminal-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { followAppearance } from './appearance-settings.tsx'
import { TERMINAL_KIND, TERMINAL_SERVICE, type TerminalService, type TerminalState } from './contract.ts'
import { TERMINAL_IMPLEMENTATION, TERMINAL_PLUGIN, terminalKind } from './kind.ts'
import { dictionaries, type TerminalLocaleKey } from './locales.ts'
import { TerminalSessions } from './sessions.ts'
import { TerminalTabs, type TerminalWords } from './tabs.ts'
import { TerminalTab } from './view/TerminalTab.tsx'
import { declarePluginIcon } from '@openatelier/ui-brand/client/plugin-icons'

const locale = 'oaTerminal'

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    [TERMINAL_KIND]: TerminalState
  }
}

/** Services the terminal needs: the canvas and its list, the slots, the dictionary and the Host's terminal model. */
export const inject = ['appearance', 'canvas', 'canvases', 'slots', 'locale', 'webTerminals', 'hosts']

/**
 * Offer terminals to the canvas and to other plugins.
 * @param ctx - browser plugin scope.
 */
export function apply(ctx: Context): void {
  declarePluginIcon(ctx, TERMINAL_PLUGIN, { glyph: 'g-term', color: 'graphite' })
  ctx.effect(() => ctx.locale.register(locale, dictionaries), 'component-terminal: locale')
  const t = ctx.locale.bind(locale)
  const sessions = new TerminalSessions(ctx.webTerminals)
  const tabs = new TerminalTabs(sessions, ctx.canvas, ctx.canvases.trash, ctx.hosts.local, words(ctx, t))
  const service: TerminalService = {
    open: options => tabs.open(options),
    canPrefill: command => sessions.canPrefill(command),
    insertPaths: (id, paths) => sessions.insertPaths(id, paths),
    getSnapshot: id => sessions.snapshotOf(id),
    subscribe: (id, listener) => sessions.subscribe(id, listener),
    running: sessions.running,
    close: id => tabs.close(id),
  }
  ctx.effect(() => tabs.watch(), 'component-terminal: tabs')
  ctx.effect(() => ctx.reflect.provide(TERMINAL_SERVICE, service), 'component-terminal: service')
  ctx.effect(() => ctx.canvas.registerType(terminalKind(tabs, () => t('kind'))), 'component-terminal: kind')
  const look = followAppearance(ctx, t)
  ctx.effect(() => ctx.slots.inject('canvas.component.body', () => ctx.slots.register({
    name: 'canvas.component.body', key: TERMINAL_IMPLEMENTATION, locale, inject: () => ({ tabs, hooks: { look } }),
  }, TerminalTab)), 'component-terminal: body')
}

/** What the terminal tabs say, in the window's language. */
function words(ctx: Context, t: Translate<TerminalLocaleKey>): TerminalWords {
  const refusal: TerminalWords['refusal'] = (reason, asked) => {
    switch (reason) {
      case 'relative-directory': return t('refused.directory', { directory: asked.cwd ?? '' })
      case 'shell-unavailable': return t('refused.shell', { shell: asked.shell ?? '' })
      case 'no-card': return t('refused.card')
      case 'invalid-prefill': return t('refused.prefill')
      case 'another-host': return t('refused.host')
    }
  }
  return { kind: () => t('kind'), refusal, revision: ctx.locale }
}
