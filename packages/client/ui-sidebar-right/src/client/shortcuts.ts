/** Sidebar-owned commands resolved against the currently mounted page. */
import type { Shortcuts, ShortcutBinding, ShortcutCommandId } from '@deepseek-ai/dsh-client-shortcuts/client'
import type { TranslateNS } from '@deepseek-ai/dsh-client-locale/client'
import { closeTopModal } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { SidebarRightController } from './service.ts'
import type {} from './locales.ts'

/**
 * Register the sidebar commands over the controller used by its visible controls.
 * @param shortcuts - effective-binding registry for this window.
 * @param sidebar - current Session and page owner.
 * @param t - current localized command and unavailable labels.
 * @param closeWindow - private native close operation using the current configuration revision.
 * @param hostPageCommands - Live policy. Only an explicit false permits native close.
 * @returns release callback for the commands.
 */
export function registerSidebarShortcuts(shortcuts: Pick<Shortcuts, 'register' | 'runtime'>, sidebar: SidebarRightController,
  t: TranslateNS<'sidebarRight'>, closeWindow: () => void,
  hostPageCommands: { get(): boolean | undefined }): () => void {
  const disposers: (() => void)[] = []
  for (const kind of ['close', 'refresh'] as const) {
    const desktop: ShortcutBinding = { code: kind === 'close' ? 'KeyW' : 'KeyR', modifiers: ['primary'] }
    const web: ShortcutBinding = { ...desktop, modifiers: ['primary', 'alt'] }
    disposers.push(shortcuts.register({
      id: `page.${kind}` as ShortcutCommandId, label: () => t(`command.${kind}`), aliases: [kind, 'page'],
      place: { group: 'card', order: kind === 'close' ? 40 : 60 },
      defaults: { 'desktop:macos': desktop, 'desktop:windows': desktop, 'desktop:linux': desktop,
        'web:windows': web, ...(kind === 'close' ? { 'web:macos': web } : {}) },
      regions: ['page', 'editable', 'terminal'], modals: kind === 'close' ? ['settings', 'shortcuts', 'platform', 'other'] : [],
      resolve: (context) => {
        const { target: element, source, modal } = context
        // The Platform page layer registers no close action, so Close page acts as on a page and Desktop closes the window.
        if (kind === 'close' && modal !== null && modal !== 'platform') {
          return { status: 'handled', run: () => { closeTopModal(document) } }
        }
        const decision = sidebar.resolvePageCommand(kind, context)
        if (decision.status !== 'pass') return decision
        const target = sidebar.focusedTarget(element)
        if (target === undefined && (source === 'iframe' || element?.closest('[data-sidebar-right-session]'))) {
          return { status: 'blocked', reason: t('command.stale') }
        }
        if (kind === 'refresh') {
          const refresh = target?.occurrence?.commands.refresh
          if (target === undefined || refresh === undefined) return { status: 'blocked', reason: t('command.noRefresh') }
          return { status: 'handled', run: () => {
            if (sidebar.isTargetCurrent(target) && target.occurrence?.commands.refresh === refresh) refresh()
          } }
        }
        if (target !== undefined && sidebar.canCloseTarget(target)) {
          return { status: 'handled', run: () => { sidebar.closeTarget(target) } }
        }
        if (shortcuts.runtime !== 'desktop' || hostPageCommands.get() !== false) {
          return { status: 'blocked', reason: t('command.noFocus') }
        }
        return { status: 'handled', run: () => {
          if (hostPageCommands.get() !== false) return
          if (target === undefined || sidebar.isTargetCurrent(target)) closeWindow()
        } }
      },
    }))
  }
  return () => { for (const dispose of disposers.reverse()) dispose() }
}
