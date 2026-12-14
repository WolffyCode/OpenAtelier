import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { BrandMark, BrandName, HeroFrame } from './Brand.tsx'

/** Browser services used by the desktop composition. */
export const inject = ['slots', 'locale']

const productLabels: Record<string, readonly string[]> = {
  actionCards: ['settings.description'],
  'settings.agentPreset': ['sectionIntro', 'presetCordisDescription', 'guideStandardExplanation', 'guideCordisExplanation'],
  chat: ['message.failure.interrupted'],
  conversation: ['error.sessionInUse'],
  model: ['error.sessionInUse'],
  creationRecommendations: ['restart-required'],
  pluginRecommendations: ['restart-required'],
  pluginManager: ['restartNotice', 'installDoneRestart', 'updateLostDetail', 'installBundledTitle', 'installProblemShipped'],
  pluginMarket: ['statusProvided'],
  sidebarBrowser: ['error.application-origin'],
}

/** Register desktop branding for both local and official builds.
 * @param ctx - Client plugin context.
 */
export function apply(ctx: Context): void {
  const product = process.env.DSH_CLIENT_PRODUCT_NAME
  if (!product) throw new DOMException('Desktop branding requires DSH_CLIENT_PRODUCT_NAME', 'InvalidStateError')
  ctx.effect(() => ctx.locale.registerDeploymentRules({
    from: 'DeepSeek Harness', to: product,
    overrides: [
      ...Object.entries(productLabels).flatMap(([namespace, keys]) => keys.map(key => ({ namespace, key, from: 'DSH', value: product }))),
      { namespace: 'common', key: 'brand.localBuild', value: {
        en: product, zh: product, ja: product, es: product, fr: product, de: product, ru: product, pt: product,
      } },
      { namespace: 'settings.models', key: 'welcomeTitle', value: { zh: `关于 ${product} 2.0`, en: `About ${product} 2.0` } },
      { namespace: 'settings.models', key: 'welcomeBody', value: {
        zh: `${product} 2.0 还在早期开发中，界面暂时沿用 DeepSeek Harness 的设计，会一点点换成我们自己的。`,
        en: `${product} 2.0 is in early development. We will gradually replace the current DeepSeek Harness interface with our own design.`,
      } },
    ],
  }), 'desktop brand copy')
  ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register({ name: 'sidebar.brand.mark' }, BrandMark))
  ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register({ name: 'sidebar.brand.name' }, BrandName))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark' }, BrandMark))
  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({ name: 'conversation.hero.frame', id: 'oa-frame' }, HeroFrame))
}
