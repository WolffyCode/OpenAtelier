/** Render the production controls against snapshots unavailable from the scripted host. */
import '../../../../client/ui-theme/src/styles/base.css'
import { useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { type ComposerModel, type Row, type Snapshot } from '@openatelier/chat-composer-model'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { writeCanvasTone } from '../../../shell/src/client/canvas-tone.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { ComposerLanguage, zh, type ComposerWords } from '../../src/client/composer/locales.ts'
import { Tools } from '../../src/client/composer/Tools.tsx'
import css from '../../src/client/composer/Composer.module.css'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'

const translate: ComposerWords = (key, values) => Object.entries(values ?? {}).reduce<string>(
  (text, [name, value]) => text.replace('{' + name + '}', String(value)), zh[key],
)
const scene = document.body.dataset.scene ?? ''
const long = scene === '20'
const sample = scene.startsWith('claude')
/** `steady <rows of the CLI, supplier, model and strength columns> <card width> <height> <room above the composer>`. */
const steady = scene.startsWith('steady') ? scene.split(' ').slice(1).map(Number) : undefined
const [cliRows = 0, supplierRows = 0, modelRows = 0, strengthRows = 0, steadyWidth = 0, steadyHeight = 0, steadyAbove = 0] = steady ?? []
const rowsOf = (count: number): Row[] => items(Array.from({ length: count }, (_, index) => 'Row ' + String(index + 1)))
const unavailable = scene === '11'
const items = (names: string[], selected = 0): Row[] => names.map((label, index) => ({
  id: label, label, isDisabled: false, isSelected: selected === index,
}))
const strengths = sample ? items(['low', 'medium', 'high', 'xhigh', 'max'], 2) : items(['off', 'low', 'medium', 'high', 'xhigh', 'max'], 5)
const cli = items(['DeepSeek', 'Claude', 'Codex', ...long ? ['Aider', 'OpenCode', 'Pi', '开发工作室的命令行工具', '其他'] : []], 1)
const extraProviders = long ? Array.from({ length: 7 }, (_, i) => '公司内网中转配置 ' + String(i)) : []
const suppliers = sample ? items(['Alpha Studio', 'Claude Relay', 'Model Lab', 'DeepSeek']) : items(['官方', 'GLM (OpenCodeBay)', ...extraProviders], 1)
const models = sample ? items(['Opus 5.6', 'Sonnet 5.6', 'Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']) : items(['Opus 5.5', 'GLM 5.4 (1M)', 'Sonnet', 'Haiku'], 1)
const choice = { cliId: 'Claude', supplierId: 'GLM', modelId: 'GLM 5.4 (1M)' }
const modes = items(['仅可查看', '工作区内修改', '完全访问'], 1).map((row, i) => ({ ...row, dangerous: i === 2, requiresConfirmation: i === 2 }))
const loading = scene === '12'
const empty = scene === '12-empty'
const pickerOpen = steady !== undefined || ['07', '08', '10', '11', '19', '20'].includes(scene)
const chosen: Snapshot['chosen'] = {
  cli: { label: long ? '工作室自定义的命令行工具' : 'Claude', id: 'Claude', icon: 'claude', isDisabled: false },
  supplier: { label: long ? '团队内部模型提供方的超长配置名称' : 'GLM (OpenCodeBay)', id: 'GLM', kind: scene === '11-missing' ? 'missing' : 'custom', isOfficial: false },
  model: { label: sample ? 'Opus 5.6' : 'GLM 5.4 (1M)', id: 'model' },
  mode: modes[sample ? 2 : 1] ?? null, level: sample ? 2 : 5, strengths, isModelLoading: scene === '12-model',
}
const picker: NonNullable<Snapshot['picker']> = {
  path: choice, column: scene === '08' ? 'supplier' : 'model',
  applies: 'nextTurn',
  rows: {
    cli: cli.map((row, i) => ({ ...row, icon: ['bot', 'claude', 'codex'][i] ?? 'bot', isDisabled: !sample && i === 2, ...unavailable && i === 2 ? { problem: '未安装' } : {} })),
    supplier: suppliers.map((row, index) => ({
      ...row, detail: index === 0 ? '用它自己的登录' : '配置的模型连接',
      isSelected: index === (sample || scene === '08' ? 0 : 1),
    })),
    model: scene === '10' ? models.filter(row => row.label.includes('GLM')) : models, strength: strengths,
  },
}
const ready = empty ? 'none' : 'ready'
const snapshot: Snapshot = {
  readiness: loading ? 'loading' : ready, phase: 'idle', isModeMenuOpen: false, canEdit: true, canConfigure: scene !== '19-locked',
  canRefresh: true, isRefreshing: false, isSaving: false,
  isChangingDirectory: false, isStarting: false, canSetSwitches: true, error: null,
  current: choice, staged: scene === '13' ? choice : null, handover: null, context: null, switches: [], modes, clis: cli,
  hint: { placeholder: 'live', parts: [] }, sends: null, quickStarts: [],
  location: { host: null, hosts: [], project: null, groups: [], canChange: false },
  chosen: loading || empty ? null : chosen,
  picker: pickerOpen ? picker : null,
}
if (steady && picker) {
  Object.assign(picker.rows, {
    cli: rowsOf(cliRows), supplier: rowsOf(supplierRows), model: rowsOf(modelRows), strength: rowsOf(strengthRows),
  })
}
const bar: Partial<ComposerBarViewProps> = {
  filePicker: { enabled: true, pick: () => {} }, primary: { kind: 'send', disabled: true, label: '发送', onPress: () => {} }, renderChild: () => null,
}
const usage = {
  used: 64000, max: 200000, percent: 32, level: 'normal' as const, turn: {},
  session: { steps: 15, turns: 3, tokens: 543000, cacheHitPercent: 97, tokensPerSecond: 296 },
}

function Sample({ width }: { width: number }) {
  const [open, setOpen] = useState(pickerOpen || sample)
  const [isFast, setFast] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const toggle = useCallback(() => { setExpanded(value => !value) }, [])
  const model: Partial<ComposerModel> = {
    close() { setOpen(false) }, toggle() { setOpen(!open) }, selectMode() {}, manage() {},
    setSwitch(_id, value) { setFast(value === true) },
    allowances: async () => undefined,
  }
  const state: Snapshot = {
    ...snapshot, context: usage, picker: open ? picker : null,
    switches: sample ? [{ id: 'fast', kind: 'own', name: '快速', description: '', type: 'boolean', currentValue: isFast }] : [],
  }
  return <div data-gallery-card="" data-conversation-scroll="" style={{
    width, fontFamily: 'system-ui', marginInline: 'auto', containerType: 'inline-size', background: 'var(--dsw-alias-bg-layer-1)',
    ...sample ? { height: 720, paddingTop: 308, boxSizing: 'border-box' } : {},
    ...steady ? { height: steadyHeight, paddingTop: steadyAbove, boxSizing: 'border-box', overflow: 'auto' } : {},
  }}>
    <div className={[V1_TOKENS_CLASS, css.composer].join(' ')} style={{ width: Math.min(768, width - 32) }} data-oa-composer="">
      <div className={css.surface} data-composer-card="">
        <div className={css.input}>接着聊</div>
        <Tools expanded={expanded} toggle={toggle} bar={bar as ComposerBarViewProps} model={model as ComposerModel} snapshot={state} />
      </div>
    </div>
  </div>
}

for (const [token, modesOfToken] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modesOfToken.dark)
writeCanvasTone(document.body, 'purple')
const regular = scene === '17' ? [660, 600, 545, 460, 405, 350, 320, 300, 260] : [660]
const ownWidth = steady ? steadyWidth : Number(scene.slice('claude'.length))
const widths = sample || steady ? [ownWidth] : regular
const offset = scene === '17' ? 50 : 500
const root = document.getElementById('root')
if (root) createRoot(root).render(<ComposerLanguage.Provider value={translate}><div style={{ paddingTop: sample || steady ? 0 : offset }}>
  {widths.map(width => <Sample key={width} width={width} />)}
</div></ComposerLanguage.Provider>)
