import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import type { IndexInjection, WebServer } from '@deepseek-ai/dsh-host-webserver'
import * as HostPlugin from '../src/index.ts'
import { liveConfig, omitsGeneratedPage } from '../../../settings/settings/tests/live-config.ts'
import { plainConfig } from '../../../settings/settings/src/schema.ts'
import {
  DEFAULT_PREFERENCE, Config, apply,
} from '@deepseek-ai/dsh-client-ui-theme'

/** The Peer an index render speaks for; this listener reads no field of it. */
const PAGE_PEER = { principal: { kind: 'owner' } } as Parameters<WebServer['renderIndex']>[1]


/** The settings of code as they are without a user's. */
const CODE_LOOK = { codeTheme: 'one-dark-pro-flat', codeLineNumbers: true, codeWrap: false, overrides: {} }

/** Collect the injection table the way an index render or boot payload does. */
function collect(ctx: Context): IndexInjection[] {
  const table: IndexInjection[] = []
  ctx.emit('webserver/index-inject', table, PAGE_PEER)
  return table
}

/** Narrow a theme style or script row and return its text. */
function rowText(row: IndexInjection | undefined): string {
  if (row?.kind !== 'script' && row?.kind !== 'style') throw new Error('expected a style or script row')
  return row.text
}

describe('ui-theme host', () => {
  it('registers, validates, and disposes the durable theme namespace with its fiber', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({ preference: DEFAULT_PREFERENCE, allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 12, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK })
    await configuration.update({ preference: 'dark', fontSize: 10, codeFontSize: 16, codeFontFamily: '"Iosevka"' })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toEqual({ preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSize: 10, interfaceFontSize: 13, codeFontSize: 16, textFontFamily: '', codeFontFamily: '"Iosevka"', ...CODE_LOOK })
    await configuration.update({ fontSize: 22 })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({ preference: 'dark', fontSize: 22 })
    await expect(configuration.update({ preference: 'sepia' })).rejects.toThrow()
    await expect(configuration.update({ allowedPreferences: [] })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 9 })).rejects.toThrow()
    await expect(configuration.update({ fontSize: 23 })).rejects.toThrow()
    await expect(configuration.update({ codeFontSize: 21 })).rejects.toThrow()
    await expect(configuration.update({ interfaceFontSize: 19 })).rejects.toThrow()
    await fiber.dispose()
  })

  it('keeps only what components set for themselves, and refuses values out of range', async () => {
    const ctx = new Context()
    const configuration = await liveConfig(ctx, { Config, apply })
    const overrides = { 'openatelier.chat': { codeFontSize: 13 }, 'openatelier.terminal': { codeFontFamily: 'MesloLGS NF' } }
    await configuration.update({ overrides })
    expect(plainConfig(configuration.fiber.effectiveConfig)).toMatchObject({ overrides })
    expect(JSON.stringify(plainConfig(configuration.fiber.effectiveConfig))).toContain('"openatelier.chat":{"codeFontSize":13}')
    await expect(configuration.update({ overrides: { 'openatelier.chat': { codeFontSize: 9 } } })).rejects.toThrow()
    await expect(configuration.update({ overrides: { 'openatelier.chat': { codeTheme: 'monokai' } } })).rejects.toThrow()
    await configuration.fiber.dispose()
  })

  it('answers each collection with the current durable preference until disposal', async () => {
    const ctx = new Context()
    ctx.on('webserver/index-inject', (table) => {
      table.push({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    })
    const configuration = await liveConfig(ctx, { Config, apply })
    const { fiber } = configuration
    const rows = collect(ctx)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toMatchObject({ kind: 'style' })
    expect(rows[1]).toMatchObject({ kind: 'script', placement: 'body' })
    expect(rows[2]).toMatchObject({ kind: 'script', placement: 'head', text: 'window.afterTheme=true' })
    expect(rowText(rows[0])).toContain('@media(prefers-color-scheme:dark)')
    expect(rowText(rows[1])).toContain('const preference = "system"')
    expect(rowText(rows[1])).toContain('"14px"')
    expect(rowText(rows[1])).not.toContain('--dsh-font-family')
    await configuration.update({ preference: 'dark', fontSize: 22, interfaceFontSize: 18, codeFontFamily: 'MesloLGS NF' })
    expect(rowText(collect(ctx)[1])).toContain('"--oa-shell-font-size", "18px"')
    expect(rowText(collect(ctx)[1])).toContain('"--dsh-font-family-code", "\\"MesloLGS NF\\""')
    expect(rowText(collect(ctx)[0])).toContain('color-scheme:dark')
    expect(rowText(collect(ctx)[1])).toContain('const preference = "dark"')
    expect(rowText(collect(ctx)[1])).toContain('"22px"')
    await fiber.dispose()
    expect(collect(ctx)).toEqual([{ kind: 'script', placement: 'head', text: 'window.afterTheme=true' }])
  })

  it('boots with the first preference the layers beneath the user offer, whatever the user layer stores', async () => {
    const ctx = new Context()
    const describe = () => [{ ns: 'ui-theme', base: { allowedPreferences: ['dark'] } }]
    ctx.provide('settings', { configure: () => () => {}, describe } as never)
    const configuration = await liveConfig(ctx, { Config, apply })
    await configuration.update({ preference: 'system', allowedPreferences: ['light', 'dark', 'system'] })
    expect(rowText(collect(ctx)[1])).toContain('const preference = "dark"')
    expect(rowText(collect(ctx)[0])).toContain('color-scheme:dark')
    await configuration.fiber.dispose()
  })

  it('uses the system preference without a settings provider', async () => {
    const ctx = new Context()
    await ctx.plugin({ Config, apply }).await()
    expect(rowText(collect(ctx)[1])).toContain('const preference = "system"')
  })


})

it('keeps its own instance off the generated Settings pages', () => omitsGeneratedPage(ctx => ctx.plugin(HostPlugin)))
