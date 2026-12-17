/**
 * The bottom hint while the user picks the card a scene opens into (S9 二): 「给『来源 · 类』选一张卡：点画布上的卡 |
 * Esc 取消」, there until the pick ends, shaking once for each press beside every card. The shell's bar shows it.
 * @module
 */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToastHandle, ToastService } from '@openatelier/shell/client/contract'
import type { ComponentId } from '../types.ts'
import { linkClassOf } from './link-classes.ts'
import type { LinkFeatureRef, LinkModel } from './link-model.ts'
import type { CanvasLocaleKey } from './locales.ts'

/** What the hint names: the canvas's copy and a tab's name. */
export interface PickHintCopy {
  readonly t: Translate<CanvasLocaleKey>
  readonly tabName: (componentId: ComponentId) => string
}

function hintText({ componentId, scene }: LinkFeatureRef, { t, tabName }: PickHintCopy): string {
  const linkClass = linkClassOf(scene)
  const name = linkClass === undefined ? scene : t(linkClass.label)
  return t('link.pickHint', { source: tabName(componentId), name })
}

/**
 * Show the hint while the link model is picking.
 * @param links - the link model.
 * @param toasts - the shell's bottom bar.
 * @param copy - the copy it is said in.
 * @returns the disposer.
 */
export function followLinkPicking(links: LinkModel, toasts: ToastService, copy: PickHintCopy): () => void {
  let shown: ToastHandle | undefined
  const releasePicking = links.picking.subscribe(() => {
    const picking = links.picking.getSnapshot()
    shown?.dismiss()
    const hint = picking === undefined ? undefined : { kind: 'hint', text: hintText(picking, copy), detail: copy.t('link.pickCancel') } as const
    shown = hint === undefined ? undefined : toasts.show(hint)
  })
  const releaseNudges = links.pickNudges.subscribe(() => { shown?.nudge() })
  return () => {
    releasePicking()
    releaseNudges()
    shown?.dismiss()
  }
}
