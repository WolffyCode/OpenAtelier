// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { Context } from '@deepseek-ai/cordis'
import { SlotRegistry } from '@deepseek-ai/dsh-client-ui-renderer/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '../src/client/index.ts'
import { BrandMark, BrandName, HeroFrame } from '../src/client/Brand.tsx'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

const slots = ['sidebar.brand.mark', 'sidebar.brand.name', 'conversation.hero.brand.mark', 'conversation.hero.frame'] as const

it.each(['local', 'official'])('owns and releases all four %s slots and the copy rules', async (profile) => {
  vi.stubEnv('DSH_CLIENT_BUILD_PROFILE', profile)
  vi.stubEnv('DSH_CLIENT_PRODUCT_NAME', 'OpenAtelier')
  const ctx = new Context()
  try {
    await ctx.plugin(SlotRegistry).await()
    const locale = new LocaleRuntime(ctx)
    ctx.provide('locale', locale)
    locale.register('settings.models', 'en', { welcomeBody: 'DeepSeek Harness 0.2' })
    locale.register('common', 'en', { 'brand.localBuild': 'DSH local build' })
    locale.register('feature', 'en', { name: 'DeepSeek Harness / DSH / DSH_HOME / dsh web / {name}' })
    locale.register('actionCards', 'en', { 'settings.description': 'Cards from DSH' })
    locale.register('chat', 'en', { 'message.failure.interrupted': 'The DSH process exited. DSH restarted.' })
    locale.register('chat', 'zh', { 'message.failure.interrupted': 'DSH 进程在本轮完成前退出。' })
    locale.register('settings.agentPreset', 'en', {
      guideStandardExplanation: 'For questions about DSH, use dsh-doc.',
      guideCordisExplanation: 'Customize DSH. Add capabilities to DSH.',
      guideCordisUsage: 'Create a DSH plugin.',
    })
    locale.register('schedule.manager', 'en', {
      'recommend.pluginCompat.description': 'When a new DSH version ships',
      'recommend.pluginCompat.prompt': 'Check for a new DSH version.',
    })
    locale.register('pluginManager', 'en', { restartNotice: 'Restart DSH. {reason}', versionsBlocked: 'Newer versions need a DSH update' })
    locale.register('entryCustomization', 'en', { 'createPrompt.sidebar': 'Create a DSH plugin with a left sidebar entry.' })
    locale.setLocale('en')
    const registry = ctx.get('slots') as SlotRegistry
    registry.register({ name: 'root', children: Object.fromEntries(slots.map(name => [name, {
      kind: name === 'conversation.hero.frame' ? 'hoc' : 'single', scope: 'root',
    }])) } as never, () => null)
    const fiber = ctx.plugin({ apply, inject })
    await fiber.await()
    for (const name of slots) expect(registry.entries(name)).toHaveLength(1)
    expect(locale.bind('settings.models')('welcomeBody')).toContain('OpenAtelier 2.0')
    expect(locale.bind('common')('brand.localBuild')).toBe('OpenAtelier')
    expect(locale.bind('feature')('name', { name: 'DSH' })).toBe('OpenAtelier / DSH / DSH_HOME / dsh web / DSH')
    expect(locale.bind('actionCards')('settings.description')).toBe('Cards from OpenAtelier')
    expect(locale.bind('chat')('message.failure.interrupted')).toBe('The OpenAtelier process exited. OpenAtelier restarted.')
    const preset = locale.bind('settings.agentPreset')
    expect(preset('guideStandardExplanation')).toBe('For questions about OpenAtelier, use dsh-doc.')
    expect(preset('guideCordisExplanation')).toBe('Customize OpenAtelier. Add capabilities to OpenAtelier.')
    expect(preset('guideCordisUsage')).toBe('Create a DSH plugin.')
    const schedule = locale.bind('schedule.manager')
    expect(schedule('recommend.pluginCompat.description')).toBe('When a new DSH version ships')
    expect(schedule('recommend.pluginCompat.prompt')).toBe('Check for a new DSH version.')
    locale.setLocale('zh')
    expect(locale.bind('chat')('message.failure.interrupted')).toBe('OpenAtelier 进程在本轮完成前退出。')
    locale.setLocale('en')
    expect(locale.bind('pluginManager')('restartNotice', { reason: 'DSH' })).toBe('Restart OpenAtelier. DSH')
    expect(locale.bind('pluginManager')('versionsBlocked')).toBe('Newer versions need a DSH update')
    expect(locale.bind('entryCustomization')('createPrompt.sidebar')).toBe('Create a DSH plugin with a left sidebar entry.')
    const sidebar = render(<><BrandMark size={24} /><BrandName /></>)
    expect(sidebar.container.textContent).toBe('OpenAtelier')
    sidebar.rerender(<BrandMark size={24} />)
    expect(sidebar.container.querySelector('[data-oa-mark]')?.getAttribute('width')).toBe('24')
    expect(sidebar.container.textContent).toBe('')
    const hero = render(<HeroFrame><BrandMark size={34} />content</HeroFrame>)
    expect(hero.container.querySelector('[data-oa-mark]')?.getAttribute('width')).toBe('34')
    expect(hero.container.textContent).toBe('content')
    await fiber.dispose()
    for (const name of slots) expect(registry.entries(name)).toHaveLength(0)
    expect(locale.bind('common')('brand.localBuild')).toBe('DSH local build')
  } finally { await ctx.fiber.dispose() }
})
