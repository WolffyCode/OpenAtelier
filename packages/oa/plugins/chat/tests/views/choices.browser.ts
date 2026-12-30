import { methods, PluginFeed, type PreferenceEdit, type PreferencesFeed, type ProviderSnapshot } from '@openatelier/contracts-backend'
import type { ChatTabCommands } from '@openatelier/frontend-plugin-kernel'
import { createChatModel } from '../../src/client/model/index.ts'
import { filePicker } from '../../src/client/views/composer/files.ts'
import { chooser } from '../../src/client/views/pickers/provider.ts'
import { styles } from '../../src/client/views/styles.ts'
import { fixture, providers } from '../model/fixtures.ts'

const models = Array.from({ length: 10 }, (_, index) => ({
  id: 'model-' + index, label: '模型 ' + index, provider: 'codex', aliases: ['alias-' + index],
  thinkingOptions: [{ id: 'low', label: 'low' }, { id: 'high', label: 'high' }],
}))
const catalog: ProviderSnapshot = { ...providers, entries: [
  { provider: 'claude', enabled: true, status: 'ready', label: '官方',
    modes: [{ id: 'default', label: 'Ask' }, { id: 'plan', label: 'Plan' }] },
  { provider: 'codex', enabled: true, status: 'ready', source: 'builtin',
    docsUrl: 'https://docs.invalid/base', models, label: '另一个账号',
    modes: [{ id: 'auto', label: 'Default' }, { id: 'full-access', label: 'Full Access' }] },
  { provider: 'another', source: 'custom', docsUrl: 'https://docs.invalid/base', enabled: true, status: 'ready', label: '自定义账号' },
  { provider: 'blocked', enabled: false, status: 'unavailable', label: '不可用账号', source: 'custom',
    docsUrl: 'https://docs.invalid/base', description: '这家的选项里带着密钥，请挪到环境变量' },
  { provider: 'off', enabled: false, status: 'unavailable', label: '已停用' },
] }

export async function mount(width: number) {
  const host = document.createElement('div')
  host.style.cssText = 'display:flex;width:' + width + 'px;height:360px;background:#21252b'
  const shadow = host.attachShadow({ mode: 'open' })
  const sheet = new CSSStyleSheet()
  sheet.replaceSync(styles)
  shadow.adoptedStyleSheets = [sheet]
  document.body.append(host)
  let failure = false
  const f = fixture({
    [methods.providers]: async () => catalog,
    [methods.workspaces]: async () => ({ entries: [], requestId: 'read', emptyProjects: [],
      pageInfo: { nextCursor: null, prevCursor: null, hasMore: false } }),
    [methods.providerControls]: async input => ({
      provider: input.provider, requestId: 'read', fetchedAt: 'now', error: failure ? '读取设置超时，请稍后再试。' : null,
      controls: [{ key: 'plan_mode', type: 'toggle', label: 'Plan', defaultValue: true }], options: { plan_mode: false },
    }),
  })
  const model = createChatModel({ provider: 'codex' })
  const edits: PreferenceEdit[] = []
  const feed = new PluginFeed<PreferencesFeed>(() => {})
  const late = Promise.withResolvers<void>()
  const queries: string[] = []
  const tab: ChatTabCommands = {
    readPreferences: () => feed, async editPreferences(edit) { edits.push(edit) },
    async suggestDirectories({ query, limit }) {
      if (limit !== 30) throw new Error('unexpected limit')
      queries.push(query)
      if (query === 'old') await late.promise
      const names = query === 'many' ? Array.from({ length: 20 }, (_, i) => 'many-' + i) : [query || 'new']
      return { requestId: 'folders', directories: [], error: null,
        entries: names.map(name => ({ kind: 'directory' as const, path: '/project/' + name })) }
    },
    async uploadFile() { throw new Error('unexpected') }, async readImage() { throw new Error('unexpected') },
  }
  feed.push({ revision: 1, records: {} })
  const controls = chooser(model, tab)
  const composer = document.createElement('div')
  composer.className = 'composer draft'
  composer.style.marginTop = 'auto'
  const bar = document.createElement('div')
  bar.className = 'toolbar'
  const files = filePicker(model, controls, tab)
  bar.append(files.root, controls.mode, controls.root)
  composer.append(controls.directory, bar)
  shadow.append(composer)
  const stop = model.subscribe(() => controls.update(model.getSnapshot()))
  await model.connect(f.api)
  return {
    state: () => model.getSnapshot().choices, edits: () => edits, queries: () => queries, resolve: () => late.resolve(),
    plan(fail: boolean) { failure = fail },
    dispose() { stop(); files.dispose(); controls.dispose(); return model.dispose() },
  }
}
