import type { Context } from '@deepseek-ai/cordis'
import { createSnapshotStore } from '@deepseek-ai/dsh-client-store'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import { provideFileIcons } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { BrandMark, HeroFrame } from './Brand.tsx'
import { FILE_ICONS_SERVICE, MATERIAL_THEME } from './file-icons/contract.ts'
import { FileIconsRow, type FileIconsRowInjected } from './file-icons/FileIconsRow.tsx'
import { dictionaries } from './file-icons/locales.ts'
import { createFileIcons, FILE_ICON_CHOICE_KEY } from './file-icons/service.ts'
import { PLUGIN_ICONS_SERVICE, PluginIconRegistry } from './plugin-icons.tsx'
import { workModeCopy } from './work-modes/locales.ts'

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

/** Register desktop branding for both local and official builds, and the application's file icons.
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
      ...workModeCopy,
    ],
  }), 'desktop brand copy')
  const { service, source } = createFileIcons(createSnapshotStore<unknown>(MATERIAL_THEME, { persist: { name: FILE_ICON_CHOICE_KEY } }))
  ctx.effect(() => provideFileIcons(source), 'file icons')
  ctx.effect(() => ctx.reflect.provide(FILE_ICONS_SERVICE, service), 'file icon themes')
  ctx.effect(() => ctx.locale.register('oaFileIcons', dictionaries), 'file icon copy')
  ctx.effect(() => ctx.reflect.provide(PLUGIN_ICONS_SERVICE, new PluginIconRegistry()), 'plugin icons')
  ctx.slots.inject('settings.general.group.display.item', () => ctx.slots.register({
    name: 'settings.general.group.display.item', id: 'file-icons', order: 25, locale: 'oaFileIcons',
    inject: (): FileIconsRowInjected => ({
      hooks: { themes: service.themes, current: service.current },
      choose: (id) => { service.choose(id) },
    }),
  }, FileIconsRow))
  ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register({ name: 'conversation.hero.brand.mark' }, BrandMark))
  ctx.slots.inject('conversation.hero.frame', () => ctx.slots.register({ name: 'conversation.hero.frame', id: 'oa-frame' }, HeroFrame))
}
export { ErrorBoundary } from './error-boundary.tsx'
