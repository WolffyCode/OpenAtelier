/** Render the production controls against snapshots unavailable from the scripted host. */
import '../../../../client/ui-theme/src/styles/base.css'
import { createRoot } from 'react-dom/client'
import { composerLayout, type ComposerModel, type Row, type Snapshot } from '@openatelier/chat-composer-model'
import { V1_TOKENS_CLASS } from '@openatelier/ui-brand/client/v1-tokens'
import { writeCanvasTone } from '../../../shell/src/client/canvas-tone.ts'
import { OPENATELIER_THEME_TOKENS } from '../../../shell/src/client/theme-tokens.ts'
import { Tools } from '../../src/client/composer/Tools.tsx'
import css from '../../src/client/composer/Composer.module.css'
import type { ComposerBarViewProps } from '@deepseek-ai/dsh-client-ui-conversation/client'

const scene = document.body.dataset.scene ?? ''
const long = scene === '20'
const items = (names: string[], selected = 0): Row[] => names.map((label, index) => ({
  id: label, label, isDisabled: false, isWarning: false, isDefault: false, isSelected: selected === index, isInUse: false,
}))
const strengths = items(['off', 'low', 'medium', 'high', 'xhigh', 'max'], 5)
const cli = items(['DeepSeek', 'Claude', 'Codex', ...long ? ['Aider', 'OpenCode', 'Pi', '开发工作室的命令行工具', '其他'] : []], 1)
const suppliers = items(['官方', 'GLM (OpenCodeBay)', ...long ? Array.from({ length: 7 }, (_, i) => '公司内网中转配置 ' + String(i)) : []], 1)
const models = items(['Opus 5.5', 'GLM 5.4 (1M)', 'Sonnet', 'Haiku'], 1)
const choice = { cliId: 'Claude', supplierId: 'GLM', modelId: 'GLM 5.4 (1M)' }
const modes = items(['仅可查看', '工作区内修改', '完全权限'], 1).map((row, i) => ({ ...row, dangerous: i === 2, requiresConfirmation: i === 2 }))
const warning = scene === '11'
const kind = warning ? 'warning' : 'custom'
const loading = scene === '12'
const empty = scene === '12-empty'
const pickerOpen = ['07', '08', '10', '11', '19', '20'].includes(scene)
const chosen: Snapshot['chosen'] = {
  cli: { label: long ? '工作室自定义的命令行工具' : 'Claude', id: 'Claude', icon: 'claude', isDisabled: false },
  supplier: { label: long ? '团队内部模型提供方的超长配置名称' : 'GLM (OpenCodeBay)', id: 'GLM', kind: scene === '11-missing' ? 'missing' : kind, isOfficial: false },
  model: { label: 'GLM 5.4 (1M)', id: 'glm' }, mode: modes[1] ?? null, level: 5, strengths, isModelLoading: scene === '12-model',
}
const picker: Snapshot['picker'] = {
  path: choice, column: scene === '08' ? 'supplier' : 'model', query: scene === '10' ? 'glm' : '', hasSearch: scene === '10',
  applies: 'nextTurn', trail: [cli, suppliers].flatMap(rows => rows.filter(row => row.isSelected)),
  rows: {
    cli: cli.map((row, i) => ({ ...row, icon: ['bot', 'claude', 'codex'][i] ?? 'bot', isDisabled: i === 2 })),
    supplier: suppliers.map((row, index) => ({
      ...row, detail: index === 0 ? '用它自己的登录' : '配置的模型连接', isWarning: warning && index === 1,
      isSelected: index === (scene === '08' ? 0 : 1), isInUse: scene === '08' && index === 1,
    })),
    model: scene === '10' ? models.filter(row => row.label.includes('GLM')) : models, strength: strengths,
  },
}
const ready = empty ? 'none' : 'ready'
const snapshot: Snapshot = {
  readiness: loading ? 'loading' : ready, phase: 'idle', isModeMenuOpen: false, canEdit: true, canConfigure: scene !== '19-locked',
  canCarry: true, canRefresh: true, isRefreshing: false, isSaving: false, isChangingDirectory: false, error: null,
  current: choice, staged: scene === '13' ? choice : null, context: null, switches: [], modes, clis: cli,
  queueKey: { key: 'Enter', ctrl: true }, hint: { placeholder: 'live', parts: [] }, quickStarts: [],
  location: { host: null, hosts: [], project: null, groups: [], canChange: false },
  chosen: loading || empty ? null : chosen,
  picker: pickerOpen ? picker : null,
}
const bar: Partial<ComposerBarViewProps> = {
  filePicker: { enabled: true, accept: undefined, onChange: () => {} }, primary: { kind: 'send', disabled: true, label: '发送', onPress: () => {} }, renderChild: () => null,
}
const model: Partial<ComposerModel> = { close() {}, selectMode() {} }

function Sample({ width }: { width: number }) {
  return <div className={[V1_TOKENS_CLASS, css.composer].join(' ')} style={{ width: width + 42 }} data-oa-composer="">
    <div className={css.surface} data-composer-card="">
      <div className={css.input}>接着聊</div>
      <Tools bar={bar as ComposerBarViewProps} model={model as ComposerModel}
        snapshot={snapshot} layout={composerLayout(width, snapshot.chosen)} />
    </div>
  </div>
}

for (const [token, modesOfToken] of Object.entries(OPENATELIER_THEME_TOKENS)) document.body.style.setProperty(token, modesOfToken.dark)
writeCanvasTone(document.body, 'purple')
const widths = scene === '17' ? [660, 600, 545, 460, 405, 350, 300, 260] : [660]
const root = document.getElementById('root')
if (root) createRoot(root).render(<div style={{ paddingTop: scene === '17' ? 50 : 500 }}>
  {widths.map(width => <Sample key={width} width={width} />)}
</div>)
