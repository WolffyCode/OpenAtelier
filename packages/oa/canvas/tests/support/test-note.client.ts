/**
 * The test-only kind `openatelier.test-note` (0310 §1.3, §2.6): a grid makes one with its `start`, it accepts the conversation
 * scene, and lets the canvas be tested without knowing the chat component. Registered only in tests.
 * @module
 */
import { CHAT_SCENES } from '@openatelier/component-chat/contract'
import { z } from 'zod'
import type { CanvasComponentType } from '@openatelier/canvas/client/contract'
import { PluginIconRegistry } from '@openatelier/ui-brand/client/plugin-icons'

/** The persisted state of a test note: what it shows. */
export interface TestNoteState {
  readonly note: string
}

declare module '@openatelier/canvas/client/contract' {
  interface CanvasComponentStateMap {
    'openatelier.test-note': TestNoteState
  }
}

/** The plugin the test's kinds belong to. */
export const TEST_PLUGIN = '@openatelier/canvas-tests'
/** The kind name. */
export const TEST_NOTE_KIND = 'openatelier.test-note'
/** A session id the note declines, so a test can reach the `unsupported` outcome. */
export const DECLINED_SESSION = 'declined'

/** @returns the icons of the plugins, with the test's own among them. */
export function testPluginIcons(): PluginIconRegistry {
  const icons = new PluginIconRegistry()
  icons.register(TEST_PLUGIN, { glyph: 'g-note', color: 'apricot' })
  return icons
}

/**
 * Build the test-note type; fields can be overridden per test.
 * @param overrides - fields that differ from the default type.
 * @returns the type to register.
 */
export function testNoteType(overrides: Partial<CanvasComponentType<'openatelier.test-note'>> = {}): CanvasComponentType<'openatelier.test-note'> {
  return {
    implementation: '@openatelier/canvas-tests#note',
    kind: TEST_NOTE_KIND,
    label: () => 'Note',
    plugin: TEST_PLUGIN,
    order: 20,
    defaultSize: { w: 300, h: 200 },
    minSize: { w: 120, h: 80 },
    host: 'per-host',
    multiple: true,
    state: z.object({ note: z.string() }).strict(),
    identity: state => state.note,
    start: () => ({ note: 'initial' }),
    accepts: {
      [CHAT_SCENES.conversation]: target => target.target.session === DECLINED_SESSION ? undefined : { note: target.target.session },
    },
    ...overrides,
  }
}
