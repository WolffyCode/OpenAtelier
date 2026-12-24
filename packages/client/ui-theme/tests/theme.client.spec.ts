// @vitest-environment jsdom
import { runInNewContext } from 'node:vm'
import { bootThemeInjections } from '../src/boot-theme.ts'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { stubConfigForm, type StubConfigForm } from '@deepseek-ai/dsh-client-test-runtime'
import type {
  ThemeSettings,
  ThemeSnapshot,
  ThemeTokenOverrides,
} from '@deepseek-ai/dsh-client-ui-theme/client'
import { ThemeRuntime } from '@deepseek-ai/dsh-client-ui-theme/client'

/** The settings of code as they are without a user's. */
const CODE_LOOK = { codeTheme: 'one-dark-pro-flat', codeLineNumbers: true, codeWrap: false, overrides: {} } as const

const make = (host = stubConfigForm<ThemeSettings>()): {
  ctx: Context
  theme: ThemeRuntime
  events: ThemeSnapshot[]
  host: StubConfigForm<ThemeSettings>
} => {
  const ctx = new Context()
  const events: ThemeSnapshot[] = []
  ctx.on('theme/change', (snapshot) => { events.push(snapshot) })
  return { ctx, theme: new ThemeRuntime(ctx, host.scope), events, host }
}

describe('ThemeRuntime', () => {
  it('defaults to the system preference resolved against prefers-color-scheme', () => {
    const { theme } = make()
    const snapshot = theme.getTheme()
    expect(snapshot.preference).toBe('system')
    expect(snapshot.fontSizes.text).toBe(14)
    // jsdom matchMedia is absent; system resolves to light.
    expect(snapshot.active.id).toBe('light')
    expect(snapshot.active.colorScheme).toBe('light')
    expect(snapshot.themes.map(t => t.id)).toEqual(['light', 'dark'])
  })

  it.each(['light', 'dark', 'system'] as const)('preserves boot preference %s until Host settings arrive', (preference) => {
    for (const row of bootThemeInjections(preference)) {
      if (row.kind === 'script') runInNewContext(row.text, { document })
    }
    try {
      const { theme, host, events } = make()
      expect(theme.getTheme().preference).toBe(preference)
      expect({ preference: theme.getTheme().preference, palette: theme.getTheme().active.colorScheme }).toMatchSnapshot()
      expect(events).toEqual([])
      host.publish({ status: 'ready', value: {
        preference: 'light', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 13,
        textFontFamily: '', codeFontFamily: '', ...CODE_LOOK,
      }, revision: 1, writable: true })
      expect(theme.getTheme().preference).toBe('light')
      expect(host.set).not.toHaveBeenCalled()
    } finally {
      delete document.documentElement.dataset.dsThemeSource
      document.body.removeAttribute('data-ds-dark-theme')
      document.body.removeAttribute('style')
    }
  })

  it('uses the default when the boot preference is invalid', () => {
    document.documentElement.dataset.dsThemeSource = 'invalid'
    try {
      expect(make().theme.getTheme().preference).toBe('system')
    } finally {
      delete document.documentElement.dataset.dsThemeSource
    }
  })

  it('seeds the initial font size from the boot-script body variable, ignoring junk', () => {
    // The Host boot script writes the durable size on body before any plugin
    // runs; the first snapshot must match it so activation never flashes 14.
    document.body.style.setProperty('--dsh-content-font-size', '22px')
    try {
      expect(make().theme.getTheme().fontSizes.text).toBe(22)
      document.body.style.setProperty('--dsh-content-font-size', '23px')
      expect(make().theme.getTheme().fontSizes.text).toBe(14)
    } finally {
      document.body.style.removeProperty('--dsh-content-font-size')
    }
  })

  it.each([10, 22])('setFontSize(%i) switches, writes through the scope, and republishes; same value is a no-op', (fontSize) => {
    const { theme, events, host } = make()
    void theme.setFontSize('text', fontSize)
    expect(theme.getTheme().fontSizes.text).toBe(fontSize)
    expect(host.set).toHaveBeenCalledWith('fontSize', fontSize)
    expect(events).toHaveLength(1)
    void theme.setFontSize('text', fontSize)
    expect(events).toHaveLength(1)
    expect(host.set).toHaveBeenCalledOnce()
  })

  it('rejects out-of-range and fractional font sizes', () => {
    const { theme, events, host } = make()
    for (const px of [9, 23, 14.5, Number.NaN]) {
      expect(() => { void theme.setFontSize('text', px) }).toThrow('outside 10..22')
    }
    expect(events).toHaveLength(0)
    expect(host.set).not.toHaveBeenCalled()
  })

  it('sets interface and code sizes independently within their own ranges', () => {
    const { theme, host } = make()
    void theme.setFontSize('code', 16)
    void theme.setFontSize('interface', 18)
    expect(theme.getTheme().fontSizes).toEqual({ interface: 18, text: 14, code: 16 })
    expect(host.set).toHaveBeenCalledWith('codeFontSize', 16)
    expect(host.set).toHaveBeenCalledWith('interfaceFontSize', 18)
    expect(() => { void theme.setFontSize('code', 21) }).toThrow('code font size 21 is outside 10..20')
    expect(() => { void theme.setFontSize('interface', 10) }).toThrow('outside 11..18')
  })

  it('seeds interface and code sizes from the boot-script body variables, ignoring junk', () => {
    document.body.style.setProperty('--dsh-code-font-size', '14px')
    document.body.style.setProperty('--oa-shell-font-size', '99px')
    try {
      expect(make().theme.getTheme().fontSizes).toEqual({ interface: 13, text: 14, code: 14 })
    } finally {
      document.body.style.removeProperty('--dsh-code-font-size')
      document.body.style.removeProperty('--oa-shell-font-size')
    }
  })

  it('adopts a published Host font size without writing it back', () => {
    const { theme, events, host } = make()
    host.publish({ status: 'ready', value: { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 12, interfaceFontSize: 13, codeFontSize: 15, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }, revision: 1, writable: true })
    expect(theme.getTheme().fontSizes).toEqual({ interface: 13, text: 12, code: 15 })
    expect(events).toHaveLength(1)
    expect(host.set).not.toHaveBeenCalled()
  })

  it('seeds initial font lists from the boot-script body variables, normalizing them', () => {
    document.body.style.setProperty('--dsh-font-family-code', 'Iosevka')
    try {
      expect(make().theme.getTheme().fontFamilies).toEqual({ text: '', code: '"Iosevka"' })
    } finally {
      document.body.style.removeProperty('--dsh-font-family-code')
    }
  })

  it('setFontFamily normalizes, writes one role through the scope, and republishes; same list is a no-op', () => {
    const { theme, events, host } = make()
    void theme.setFontFamily('code', ' MesloLGS NF ,monospace,, ')
    expect(theme.getTheme().fontFamilies).toEqual({ text: '', code: '"MesloLGS NF", monospace' })
    expect(host.set).toHaveBeenCalledWith('codeFontFamily', '"MesloLGS NF", monospace')
    expect(events).toHaveLength(1)
    void theme.setFontFamily('code', '"MesloLGS NF", monospace')
    expect(events).toHaveLength(1)
    void theme.setFontFamily('code', ' , ')
    expect(theme.getTheme().fontFamilies.code).toBe('')
    expect(host.set).toHaveBeenLastCalledWith('codeFontFamily', '')
  })

  it('adopts published Host font lists, normalizing hand-edited values, without writing them back', () => {
    const { theme, events, host } = make()
    host.publish({ status: 'ready', value: { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: 'Inter', codeFontFamily: '"Fira Code"', ...CODE_LOOK }, revision: 1, writable: true })
    expect(theme.getTheme().fontFamilies).toEqual({ text: '"Inter"', code: '"Fira Code"' })
    expect(events).toHaveLength(1)
    host.publish({ value: { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '"Inter"', codeFontFamily: 'Fira Code', ...CODE_LOOK }, revision: 2 })
    expect(events).toHaveLength(1)
    expect(host.set).not.toHaveBeenCalled()
  })

  it('setTheme switches, writes through the scope, republishes, and keeps DOM untouched', () => {
    const { theme, events, host } = make()
    void theme.setTheme('dark')
    expect(theme.getTheme().preference).toBe('dark')
    expect(theme.getTheme().active.colorScheme).toBe('dark')
    expect(host.set).toHaveBeenCalledWith('preference', 'dark')
    expect(events).toHaveLength(1)
    expect(events[0]).toBe(theme.getTheme())
    // The service never touches presentation state.
    expect(document.body.hasAttribute('data-ds-dark-theme')).toBe(false)
    // Same-value set is a no-op (no extra event).
    void theme.setTheme('dark')
    expect(events).toHaveLength(1)
    expect(host.set).toHaveBeenCalledOnce()
  })

  it('adopts a published Host section without writing it back', () => {
    const { theme, events, host } = make()
    host.publish({ status: 'ready', value: { preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }, revision: 1, writable: true })
    expect(theme.getTheme().preference).toBe('dark')
    expect(events).toHaveLength(1)
    expect(host.set).not.toHaveBeenCalled()
    host.publish({ value: { preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }, revision: 2 })
    expect(events).toHaveLength(1)
  })

  it('holds its own changes while writes are pending, then converges on the durable section', async () => {
    const { theme, host } = make()
    const section: ThemeSettings = { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }
    host.publish({ status: 'ready', value: section, revision: 1, writable: true })
    const write = Promise.withResolvers<boolean>()
    host.set.mockReturnValue(write.promise)
    void theme.setFontSize('code', 13)
    // A Host echo of an earlier write must not revert the pending local change.
    host.publish({ value: { ...section, interfaceFontSize: 15 }, revision: 2 })
    expect(theme.getTheme().fontSizes).toEqual({ interface: 13, text: 14, code: 13 })
    host.publish({ value: { ...section, codeFontSize: 13, interfaceFontSize: 15 }, revision: 3 })
    write.resolve(true)
    await vi.waitFor(() => { expect(theme.getTheme().fontSizes).toEqual({ interface: 15, text: 14, code: 13 }) })
  })

  it('sets how code is drawn in one write, and says whether it was saved', async () => {
    const { theme, host, events } = make()
    const saved = theme.setCodeLook({ theme: 'github-dark', wrap: true })
    expect(theme.getTheme().codeLook).toEqual({ theme: 'github-dark', lineNumbers: true, wrap: true })
    expect(host.mutate).toHaveBeenCalledExactlyOnceWith([
      { op: 'set', path: ['codeTheme'], value: 'github-dark' }, { op: 'set', path: ['codeWrap'], value: true },
    ])
    expect(events).toHaveLength(1)
    await expect(saved).resolves.toBe(true)
  })

  it.each(['refused', 'lost'])('goes back to what is stored when a write is %s', async (how) => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { theme, host } = make()
    const section: ThemeSettings = { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 12, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }
    host.publish({ status: 'ready', value: section, revision: 1, writable: true })
    if (how === 'refused') host.set.mockResolvedValue(false)
    else host.set.mockRejectedValue(new Error('connection lost'))
    const saved = theme.setFontSize('interface', 16)
    expect(theme.getTheme().fontSizes.interface).toBe(16)
    await expect(saved).resolves.toBe(false)
    expect(theme.getTheme().fontSizes.interface).toBe(13)
  })

  it('adopts a section already standing at construction', () => {
    const host = stubConfigForm<ThemeSettings>()
    host.publish({ status: 'ready', value: { preference: 'dark', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }, revision: 1, writable: true })
    const { theme } = make(host)
    expect(theme.getTheme().preference).toBe('dark')
  })

  it('narrows a stored preference to what the layers beneath the user offer and refuses the rest', () => {
    const { theme, host } = make()
    const value: ThemeSettings = { preference: 'system', allowedPreferences: ['light', 'dark', 'system'], fontSize: 14, interfaceFontSize: 13, codeFontSize: 11, textFontFamily: '', codeFontFamily: '', ...CODE_LOOK }
    host.publish({ status: 'ready', value, base: { allowedPreferences: ['dark'] }, revision: 1, writable: true })
    expect(theme.getTheme().preference).toBe('dark')
    expect(theme.getTheme().allowedPreferences).toEqual(['dark'])
    expect(theme.getTheme().active.colorScheme).toBe('dark')
    expect(() => { void theme.setTheme('light') }).toThrow('not offered')
    expect(() => { void theme.setTheme('system') }).toThrow('not offered')
    expect(host.set).not.toHaveBeenCalled()
  })

  it('throws on unknown setTheme ids, duplicate registration, and the system id', () => {
    const { theme } = make()
    expect(() => { void theme.setTheme('sepia') }).toThrow('not registered')
    expect(() => theme.register({ id: 'light', colorScheme: 'light', tokens: {} })).toThrow('already registered')
    expect(() => theme.register({ id: 'system', colorScheme: 'light', tokens: {} })).toThrow('preference')
  })

  it('registered themes join the snapshot; disposing the active one resets to default', () => {
    const { theme, events, host } = make()
    const dispose = theme.register({ id: 'sepia', colorScheme: 'light', tokens: { '--dsw-alias-bg-base': 'red' } })
    expect(theme.getTheme().themes.map(t => t.id)).toEqual(['light', 'dark', 'sepia'])
    void theme.setTheme('sepia')
    expect(theme.getTheme().active.tokens['--dsw-alias-bg-base']).toBe('red')
    dispose()
    expect(theme.getTheme().preference).toBe('system')
    expect(theme.getTheme().themes.map(t => t.id)).toEqual(['light', 'dark'])
    // Custom ids are in-process extension themes; only the built-in product
    // preferences cross the Host settings schema.
    expect(host.set).not.toHaveBeenCalled()
    // register + set + dispose = three publishes; disposer is idempotent.
    expect(events.length).toBe(3)
    dispose()
    expect(events.length).toBe(3)
  })

  it('disposing an inactive theme keeps the active preference', () => {
    const { theme } = make()
    const dispose = theme.register({ id: 'sepia', colorScheme: 'light', tokens: {} })
    void theme.setTheme('dark')
    dispose()
    expect(theme.getTheme().preference).toBe('dark')
  })

  it('revision increases monotonically across every publish', () => {
    const { theme, events } = make()
    void theme.setTheme('dark')
    void theme.setTheme('light')
    const dispose = theme.register({ id: 'sepia', colorScheme: 'dark', tokens: {} })
    dispose()
    expect(events.map(e => e.revision)).toEqual([1, 2, 3, 4])
  })

  it('stacks reversible token overrides in call order and selects the active palette value', () => {
    const { theme } = make()
    const firstTokens: ThemeTokenOverrides = {
      '--shared': { light: 'first-light', dark: 'first-dark' },
      '--first': { light: 'first-only-light', dark: 'first-only-dark' },
    }
    const disposeFirst = theme.overrideTokens('first', firstTokens)
    firstTokens['--shared']!.light = 'mutated-after-call'
    const disposeSecond = theme.overrideTokens('second', {
      '--shared': { light: 'second-light', dark: 'second-dark' },
    })

    expect(theme.getTheme().active.tokens).toMatchObject({
      '--first': 'first-only-light',
      '--shared': 'second-light',
    })
    void theme.setTheme('dark')
    expect(theme.getTheme().active.tokens).toMatchObject({
      '--first': 'first-only-dark',
      '--shared': 'second-dark',
    })

    disposeSecond()
    expect(theme.getTheme().active.tokens['--shared']).toBe('first-dark')
    disposeFirst()
    expect(theme.getTheme().active.tokens['--shared']).toBeUndefined()
  })

  it('replacing one source leaves its stale disposer harmless', () => {
    const { theme, events } = make()
    const stale = theme.overrideTokens('package', {
      '--old': { light: 'old-light', dark: 'old-dark' },
    })
    const current = theme.overrideTokens('package', {
      '--new': { light: 'new-light', dark: 'new-dark' },
    })
    stale()
    expect(theme.getTheme().active.tokens).toEqual({ '--new': 'new-light' })
    current()
    current()
    expect(theme.getTheme().active.tokens).toEqual({})
    expect(events).toHaveLength(3)
  })

  it('exports sorted built-in, registered, and override-only token descriptions as copies', () => {
    const { theme } = make()
    theme.register({
      id: 'custom',
      colorScheme: 'light',
      tokens: {
        '--dsw-alias-bg-base': 'duplicate-built-in',
        '--registered': 'registered',
      },
    })
    theme.overrideTokens('package', {
      '--registered': { light: 'duplicate-registered', dark: 'duplicate-registered' },
      semanticAccent: { light: 'pink', dark: 'red' },
    })

    const tokens = theme.exportInspectTokens()
    expect(tokens.map(token => token.name)).toEqual([...tokens.map(token => token.name)].sort())
    expect(tokens.find(token => token.name === '--registered')).toMatchObject({
      valueType: 'CSS value',
      cssVariable: '--registered',
    })
    const semantic = tokens.find(token => token.name === 'semanticAccent')
    expect(semantic).toMatchObject({ valueType: 'CSS value' })
    expect(semantic).not.toHaveProperty('cssVariable')
    expect(tokens.filter(token => token.name === '--dsw-alias-bg-base')).toHaveLength(1)

    tokens[0]!.description = 'caller mutation'
    expect(theme.exportInspectTokens()[0]!.description).not.toBe('caller mutation')
  })

  it('rejects every malformed token override value with a teaching error', () => {
    const { theme } = make()
    const override = (value: unknown): void => {
      theme.overrideTokens('package', { '--bad': value } as unknown as ThemeTokenOverrides)
    }
    expect(() => { override('red') }).toThrow(/bare string.*light.*dark/)
    for (const value of [1, null, {}, { light: 1, dark: 'dark' }, { light: 'light' }]) {
      expect(() => { override(value) }).toThrow(/must map to a \{ light, dark \} pair/)
    }
  })

  it('context dispose releases the scope subscription', async () => {
    const { ctx, host } = make()
    expect(host.listenerCount()).toBe(1)
    await ctx.fiber.dispose()
    expect(host.listenerCount()).toBe(0)
  })

  describe('prefers-color-scheme resolution (stubbed matchMedia)', () => {
    type Listener = () => void
    const stubMedia = (initialMatches: boolean) => {
      const listeners = new Set<Listener>()
      const media = {
        matches: initialMatches,
        addEventListener: (_: 'change', fn: Listener) => { listeners.add(fn) },
        removeEventListener: (_: 'change', fn: Listener) => { listeners.delete(fn) },
        flip() {
          this.matches = !this.matches
          for (const fn of listeners) fn()
        },
        listenerCount: () => listeners.size,
      }
      vi.stubGlobal('matchMedia', () => media)
      return media
    }

    afterEach(() => { vi.unstubAllGlobals() })

    it('system resolves against the media query and follows OS flips', () => {
      const media = stubMedia(true)
      const { theme, events } = make()
      expect(theme.getTheme().preference).toBe('system')
      expect(theme.getTheme().active.id).toBe('dark')
      media.flip()
      expect(theme.getTheme().active.id).toBe('light')
      expect(events).toHaveLength(1)
    })

    it('OS flips do not republish while a concrete preference is set', () => {
      const media = stubMedia(false)
      const { theme, events } = make()
      void theme.setTheme('light')
      expect(events).toHaveLength(1)
      media.flip()
      expect(events).toHaveLength(1)
      expect(theme.getTheme().active.id).toBe('light')
    })

    it('context dispose releases the media listener', async () => {
      const media = stubMedia(false)
      const { ctx } = make()
      expect(media.listenerCount()).toBe(1)
      await ctx.fiber.dispose()
      expect(media.listenerCount()).toBe(0)
    })
  })
})
