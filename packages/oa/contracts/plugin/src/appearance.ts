import type { PluginManifest } from './types.ts'

/** Every name of the palette, in S8's order: sky, lime and apricot with their light and deep shades, orchid, paper, graphite. */
export const PALETTE_NAMES = [
  'sky', 'sky-light', 'lime', 'lime-light', 'lime-deep', 'orchid', 'apricot', 'apricot-light', 'paper', 'graphite',
] as const

/** A name of the palette. */
export type PaletteName = typeof PALETTE_NAMES[number]

/** This vocabulary is checked against the bundled drawing table at compile time. */
export const PLUGIN_GLYPHS = [
  'general/expandAll', 'general/collapseAll', 'general/pin', 'pin-filled',
  'link-chain', 'unlink', 'general/add', 'max-arrows',
  'restore-arrows', 'general/close', 'general/search', 'general/settings',
  'oi/general/layers', 'general/chevronDown', 'general/chevronUp', 'general/moreHorizontal',
  'general/copy', 'general/edit', 'general/splitVertically', 'oi/general/archive',
  'general/locate', 'general/history', 'general/undo', 'general/delete',
  'general/command', 'oi/toolwindows/agents', 'toolwindows/notifications', 'general/locked',
  'general/refresh', 'status/warning', 'status/error', 'status/info',
  'status/success', 'canvas-infinite', 'canvas-grow-right', 'canvas-grow-down',
  'canvas-fixed', 'session-new', 'canvas-default', 'side-bar', 'stack-cards',
  'sync-cards', 'zoom-locked', 'general/layout', 'g-chat', 'g-term',
  'spinner', 'general/chevronRight', 'image/fitContent', 'actions/checked',
  'general/show', 'general/up', 'general/openInToolWindow', 'oi/general/zoomIn',
  'oi/general/zoomOut', 'general/chevronLeft', 'oi/database/disconnect', 'drag-grip',
  'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down',
  'lock', 'general/hide', 'nodes/plugin', 'lucide/folder', 'lucide/puzzle', 'lucide/info', 'lucide/download', 'lucide/external-link',
  'lucide/plus', 'lucide/lock', 'lucide/lock-keyhole', 'lucide/file-down', 'lucide/code', 'minimap', 'brand/github',
  'lucide/arrow-left', 'lucide/search', 'lucide/x', 'lucide/chevron-down', 'lucide/chevron-right', 'lucide/check', 'lucide/triangle-alert',
] as const
export type PluginGlyph = typeof PLUGIN_GLYPHS[number]
export type PluginIcon = { glyph: PluginGlyph; color: PaletteName }

export function isGlyph(value: unknown): value is PluginGlyph {
  return PLUGIN_GLYPHS.some(glyph => glyph === value)
}

/** One visual identity across the marketplace and host. Existing descriptors stay byte-identical. */
export function pluginIcon(manifest: PluginManifest): PluginIcon {
  if (manifest.icon) return manifest.icon
  const contribution = manifest.contributes.find(item => ['tile','tab','button','bar'].includes(item.kind) && isGlyph(item.icon))
  const glyph = contribution?.icon
  return { glyph:isGlyph(glyph) ? glyph : 'lucide/puzzle', color:'graphite' }
}
