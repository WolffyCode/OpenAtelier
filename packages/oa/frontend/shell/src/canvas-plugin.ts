import { pluginMarketPage, points } from '@openatelier/contracts-plugin'
import type { Builtin } from '@openatelier/frontend-plugin-kernel'
import { mountLater } from '@openatelier/frontend-ui-base'
import type { DesignChoice } from './design.ts'
import { DesignPageModel, type DesignPageHost } from './design/page-model.ts'

export const designPage = 'oa:canvas.design'

/**
 * What the canvas contributes to the settings. It comes and goes with the window that owns the canvas.
 * @param choice - The canvas that is worked on.
 */
export function canvasPlugin(host: Omit<DesignPageHost, 'openMarket'>, choice: DesignChoice) {
  let shown: DesignPageModel | undefined
  const plugin: Omit<Builtin, 'public'> = {
    manifest: {
      id: 'oa:canvas', name: '画布', version: '1.0.0', icon: { glyph: 'canvas-default', color: 'graphite' }, permissions: [], apis: [],
      contributes: [{ kind: 'settings', id: designPage, point: points.settings, label: '画布设计', group: 'system', order: 20 }],
    },
    activate(context) {
      context.view(designPage, ({ root, page }) => {
        if (!page) throw new Error('Missing settings page')
        const model = new DesignPageModel({ ...host, openMarket: () => page.show(pluginMarketPage) }, choice)
        shown = model
        const view = mountLater(root, async () => {
          const { mountCanvasDesign } = await import('./design/CanvasDesignPage.tsx')
          return place => mountCanvasDesign(place, model, () => page.failed('broken'))
        }, page.failed)
        return () => {
          shown = undefined
          model.leave()
          view.dispose()
        }
      })
    },
  }
  /** The bars it edits also hold the buttons of other plugins. */
  return { plugin, refresh() { shown?.refresh() } }
}
