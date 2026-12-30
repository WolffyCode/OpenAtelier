import type { PluginManifest } from '@openatelier/contracts-plugin'

export const terminalPoints = { model: 'oa:terminal.model', view: 'oa:terminal.view', open: 'oa:terminal.new' } as const
export const terminalTile = 'oa:terminal.tile'
const icon = { glyph: 'g-term', color: 'graphite' } as const

/** Data-only entry consumed by both the composition root and the registered client. */
const terminal = {
  id: 'oa:terminal', name: '终端', icon, version: '1.0.0', permissions: ['oa:terminal.read', 'oa:terminal.write'], apis: [],
  author: 'WolffyCode', source: 'https://github.com/WolffyCode/OpenAtelier',
  description: '在画布里开终端，关掉网页程序也不停。',
}

export const terminalManifest: PluginManifest = {
  ...terminal,
  contributes: [{ kind: 'view', id: terminalPoints.view, point: terminalPoints.view }],
}

export const terminalCoreManifest: PluginManifest = {
  ...terminal,
  contributes: [
    { kind: 'model', id: terminalPoints.model, point: terminalPoints.model },
    { kind: 'action', id: terminalPoints.open, point: terminalPoints.open, label: '新终端', icon: icon.glyph },
    { kind: 'tile', id: terminalTile, point: 'oa:canvas.tiles', label: '终端', icon: icon.glyph, action: terminalPoints.open },
  ],
}
