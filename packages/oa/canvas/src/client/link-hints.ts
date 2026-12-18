/**
 * The bottom hints of linkage, on the shell's bar. While the user picks the card a scene opens into (S9 二):
 * 「给『来源 · 类』选一张卡：点画布上的卡 | Esc 取消」, there until the pick ends, shaking once for each press beside every
 * card. The first times lines show: 「按住 ⌥ 看全部联动线」. An open that only showed again what a card had: 「已开着 · 切过来了」.
 * @module
 */
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ToastHandle, ToastService } from '@openatelier/shell/client/contract'
import type { ComponentId } from '../types.ts'
import { HINT_SHOWN_MS, type GestureHints } from './gesture-hints.ts'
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
    const hint = picking === undefined ? undefined : { kind: 'hint', icon: 'link', text: hintText(picking, copy), detail: copy.t('link.pickCancel') } as const
    shown = hint === undefined ? undefined : toasts.show(hint)
  })
  const releaseNudges = links.pickNudges.subscribe(() => { shown?.nudge() })
  return () => {
    releasePicking()
    releaseNudges()
    shown?.dismiss()
  }
}

/**
 * Teach ⌥ the first times linkage lines come into sight (卡片实现规格 20 首次提示: 「按住 ⌥ 看全部联动线」, 3 times a
 * device).
 * @param links - the link model.
 * @param hints - the canvas's first-time hints.
 * @returns the disposer.
 */
export function followLinkLineHint(links: LinkModel, hints: GestureHints): () => void {
  return links.linesShown.subscribe(() => { hints.offer('link-lines') })
}

/**
 * Say so when the user's open by a link only showed again what a card had (S9 规则表「新卡开在哪」: 「已开着 · 切过来了」).
 * @param links - the link model.
 * @param toasts - the shell's bottom bar.
 * @param t - the canvas's copy.
 * @returns the disposer.
 */
export function followLinkArrivalHint(links: LinkModel, toasts: ToastService, t: Translate<CanvasLocaleKey>): () => void {
  return links.arrival.subscribe(() => {
    if (links.arrival.getSnapshot()?.wasOpen !== true) return
    toasts.show({ kind: 'hint', icon: 'link', text: t('link.alreadyOpen'), ms: HINT_SHOWN_MS })
  })
}

/**
 * Teach ⇧ the first times the user opens something by a link rule (卡片实现规格 20 首次提示: 「⇧ 点总是新开一张」, 3
 * times a device).
 * @param links - the link model.
 * @param hints - the canvas's first-time hints.
 * @returns the disposer.
 */
export function followLinkOpenHint(links: LinkModel, hints: GestureHints): () => void {
  return links.linkedOpens.subscribe(() => { hints.offer('link-always-new') })
}
