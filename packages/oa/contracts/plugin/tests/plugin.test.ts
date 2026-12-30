import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  pluginIcon, acceptsPoint, apiIds, checkApiNames, isOpenPoint, parseCatalog, parseManifest, parseUserManifest, points,
  publicManifest, validateValue, type ApiDeclaration, type PluginManifest,
} from '../src/index.ts'

const action: ApiDeclaration = {
  id:'oa:user.note.echo',type:'call',summary:'回显内容',command:['note','echo'],permission:'oa:user.note.read',
  input:{ type:'object',properties:{ text:{ type:'string' },count:{ type:'integer' } },required:['text'] },
  output:{ type:'object',properties:{ received:{ type:'string' } },required:['received'] },
}
const plugin: PluginManifest = {
  id:'oa:user.note', name:'笔记', version:'1.0.0', backend:'backend.mjs',
  permissions:['oa:backend.run',action.permission,points.tabMenu],apis:[action],
  contributes:[{ id:'oa:user.note.copy',kind:'menu',point:points.tabMenu,api:action.id }],
}

test('only the host assigns the deployment identity and an open point must be granted', () => {
  assert.deepEqual(parseUserManifest(plugin),plugin)
  const external = { ...plugin, permissions: [...plugin.permissions, points.chatModel] }
  assert.deepEqual(parseUserManifest(external), external)
  for (const value of [
    { kind:'public' }, { id:publicManifest.id }, { id:'legacy:note' }, { backend:'../backend.mjs' }, { frontend:'frontend.mjs' },
    { permissions:[...plugin.permissions,'oa:plugins.manage'] }, { permissions:[...plugin.permissions,'oa:app.manage'] }, { permissions:plugin.permissions.slice(1) },
    { permissions:plugin.permissions.slice(0,2) },
    { contributes:[{ ...plugin.contributes[0],point:points.chatModel }] }, { contributes:[{ ...plugin.contributes[0],mode:'all' }] },
  ]) assert.throws(() => parseUserManifest({ ...plugin,...value }))
})

test('plugin-defined action point belongs to its declaring dependency', () => {
  const owner = parseUserManifest({ ...plugin,points:[{ id:'oa:user.note.add',kind:'action',mode:'sequence',replaceable:true }] })
  assert.ok(isOpenPoint('oa:user.note.add',[owner]))
  assert.equal(isOpenPoint('oa:user.note.add'),false)
  const other = { id:'oa:user.tool',name:'工具',version:'1.0.0',apis:[],permissions:['oa:user.note.add'],
    contributes:[{ id:'oa:user.tool.extra',kind:'action',point:'oa:user.note.add',text:'fixture' }] }
  assert.throws(() => parseUserManifest(other))
  assert.deepEqual(parseUserManifest({ ...other,requires:[plugin.id] }).requires,[plugin.id])
  assert.throws(() => parseUserManifest({ ...plugin,points:[{ ...owner.points![0],id:points.newChat }] }))
  assert.equal(isOpenPoint(points.chatModel,[owner]),false)
})

test('schemas reject invalid fields, ambiguous commands, duplicates and malformed subscriptions', () => {
  for (const change of [
    { id:apiIds.history }, { type:'subscribe' }, { command:['plugins','install'] }, { command:['note','--help'] },
    { permission:'oa:plugins.manage' }, { input:{ type:'object',required:['unknown'] } }, { output:{ type:'array' } },
    { input:{ type:'object',properties:{ constructor:{ type:'integer' } } } },
  ]) assert.throws(() => parseUserManifest({ ...plugin,apis:[{ ...action,...change }] }))
  assert.throws(() => checkApiNames([action,{ ...action,id:'oa:user.note.a',command:['note'] }]))
  assert.throws(() => checkApiNames([action,{ ...action,id:'oa:user.note.b' }]))
  assert.throws(() => checkApiNames([action,{ ...action,command:['note','more'] }]))
})

test('the same descriptor checks both request and result and retains user data verbatim', () => {
  const text = ' dsh:demo  oa:demo\n'
  assert.deepEqual(validateValue(action.input,{ text }),{ text })
  assert.deepEqual(validateValue(action.output,{ received:text }),{ received:text })
  for (const value of [{}, { text,count:0.5 }, { text,unknown:true }, { text,count:Infinity }, null, { text:undefined }]) {
    assert.throws(() => validateValue(action.input,value))
  }
  assert.throws(() => validateValue(action.output,{ text }))
  assert.throws(() => validateValue(action.input,JSON.parse('{"text":"x","__proto__":0}')))
})

test('management outputs and active catalogs have a single schema, origin and revision', () => {
  const value = { revision:1,plugins:[{ kind:'user',state:'active',enabled:true,priority:5,manifest:plugin }],apis:[action],preferences:{} }
  assert.deepEqual(parseCatalog(value),value)
  const api = publicManifest.apis.find(a => a.id === apiIds.list)!
  assert.ok(!('method' in api))
  assert.deepEqual(validateValue(api.output,value),value)
  assert.throws(() => validateValue(api.output,{ ...value,revision:'1' }))
  assert.throws(() => parseCatalog({ ...value,plugins:[{ ...value.plugins[0],kind:'official' }] }))
  const official = { kind:'official',state:'active',enabled:true,priority:0,manifest:{ id:'oa:chat',name:'对话',version:'1',permissions:[],apis:[],contributes:[] } }
  assert.equal(parseCatalog({ ...value,plugins:[official] }).plugins.length,1)
  for (const off of [{ state:'disabled' },{ enabled:false }]) assert.throws(() => parseCatalog({ ...value,plugins:[{ ...official,...off }] }))
  assert.equal(parseManifest(publicManifest),publicManifest)
  checkApiNames([...publicManifest.apis,...plugin.apis])
})

test('the host and catalog agree on extension type, dispatch and action references', () => {
  const base = { id:'oa:user.sample',name:'Sample',version:'1',apis:[],permissions:[points.newChat,points.chatView,points.tiles] }
  const first = { id:'oa:user.sample.demo',kind:'action',point:points.newChat,text:'ok' }
  assert.equal(acceptsPoint(points.newChat,'menu'),false)
  assert.equal(acceptsPoint(points.newChat,'action'),true)
  assert.equal(acceptsPoint(points.chatModel,'model'),false)
  assert.equal(acceptsPoint(points.chatView,'action'),false)
  assert.equal(acceptsPoint(points.chatView,'view'),true)
  for (const change of [
    { kind:'menu' }, { kind:'panel' }, { kind:'view' }, { kind:'model' }, { mode:'all' }, { when:'hidden' },
    { action:points.chatView }, { action:points.newChat }, { action:first.id }, { action:'oa:user.sample.unknown' },
    { point:'oa:user.sample.undeclared' }, { point:points.chatView },
  ]) assert.throws(() => parseUserManifest({ ...base,contributes:[{ ...first,...change }] }))
  const tab = { id:'oa:user.sample.tab',kind:'tab',point:points.tiles,label:'Tab' }
  assert.doesNotThrow(() => parseUserManifest({ ...base,contributes:[tab,{ ...first,action:tab.id }] }))
  const declaration = { id:'oa:user.sample.point',kind:'view',mode:'first',replaceable:true }
  const owner = parseUserManifest({ ...base,points:[declaration],contributes:[] })
  assert.equal(acceptsPoint(declaration.id,'view'),false)
  assert.equal(acceptsPoint(declaration.id,'action',[owner]),false)
  assert.equal(acceptsPoint(declaration.id,'view',[owner]),true)
  assert.throws(() => parseUserManifest({ ...base,points:[{ ...declaration,mode:'sequence' }],contributes:[] }))
  assert.throws(() => parseUserManifest({ ...base,points:[declaration],contributes:[{ ...first,action:declaration.id }] }))
})

test('only granted, correctly shaped calls may be bound to declared contributions', () => {
  const entry = plugin.contributes[0]!
  for (const api of [apiIds.history, apiIds.install]) {
    const external = { ...plugin, contributes: [{ ...entry, api }] }
    assert.deepEqual(parseUserManifest(external), external)
  }
  for (const change of [
    { api:'oa:user.note.missing' }, { payload:{ count:0 } },
    { payload:{ text:123 } }, { action:points.newChat },
  ]) assert.throws(() => parseUserManifest({ ...plugin,contributes:[{ ...entry,...change }] }))
  assert.doesNotThrow(() => parseUserManifest({ ...plugin,contributes:[{ ...entry,payload:{ text:'yes' } }] }))
})

test('display information has one icon and remains optional for approved bundles', () => {
  const before = JSON.stringify(plugin)
  const legacy = parseUserManifest(plugin)
  assert.deepEqual(pluginIcon(legacy),{ glyph:'lucide/puzzle',color:'graphite' })
  assert.equal(JSON.stringify(legacy),before)
  const tile = { id:'oa:user.note.tool',kind:'tile',point:points.tiles,icon:'general/add' }
  const present = { ...plugin,permissions:[...plugin.permissions,points.tiles],contributes:[tile] }
  assert.deepEqual(pluginIcon(parseUserManifest(present)),{ glyph:'general/add',color:'graphite' })
  const icon = { glyph:'g-chat',color:'lime' }
  const metadata = { icon,author:'示例作者',description:'简短说明',category:'本地工具' }
  assert.deepEqual(pluginIcon(parseUserManifest({ ...present,...metadata })),icon)
  for (const invalid of [
    { icon:{ ...icon,color:'#a69' } }, { icon:{ ...icon,glyph:'unknown' } }, { icon:{ ...icon,url:'https://invalid.example' } },
    { icon:null }, { author:' ' }, { category:123 }, { description:'a\nb' },
  ]) assert.throws(() => parseUserManifest({ ...plugin,...invalid }))
})

test('new labels have visible text and cannot change direction or inject a second line', () => {
  for (const field of ['description','author','category']) {
    for (const value of ['A\u202eB','\u200b','\u200e','\u2066x\u2069','one\u2028two','\u2029',' \u200d\ufe0f ']) {
      assert.throws(() => parseUserManifest({ ...plugin,[field]:value }))
    }
  }
  const valid = { ...plugin,author:'مرحبا',description:'👩‍💻 工具',category:'文字' }
  assert.deepEqual(parseUserManifest(valid),valid)
  assert.equal(validateValue({ type:'string' },'A\u202eB'),'A\u202eB')
})

test('only a settings page declares a group, pages below it and the words of its rows', () => {
  const page = { id:'oa:user.note.options',kind:'settings',point:points.settings,label:'笔记',group:'components',order:5,opensFirstChild:true,
    rows:[{ anchor:'size',words:['字号','大小'] }],
    pages:[{ id:'oa:user.note.options.look',label:'外观',isTab:true,rows:[{ anchor:'color',words:['颜色'] }] },
      { id:'oa:user.note.options.sync',label:'同步',isUnlisted:true }] }
  const present = (item: object) => ({ ...plugin,permissions:[...plugin.permissions,points.settings],contributes:[item] })
  assert.deepEqual(parseUserManifest(present(page)).contributes,[page])
  const [first,second] = page.pages
  const [row] = page.rows
  for (const invalid of [
    { pages:[] }, { pages:[first,first] }, { pages:[{ ...first,id:'oa:user.note.look' }] }, { pages:[{ id:first!.id }] },
    { pages:[{ ...second,pages:[] }] }, { pages:[{ ...second,isTab:'yes' }] }, { rows:[row,row] }, { rows:[{ anchor:'size',words:[] }] },
    { group:'system' }, { group:'elsewhere' }, { order:0.5 },
  ]) assert.throws(() => parseUserManifest(present({ ...page,...invalid })))
  const { pages: _,...alone } = page
  assert.throws(() => parseUserManifest(present(alone)))
  const official = { ...plugin,id:'oa:note',contributes:[{ ...alone,opensFirstChild:false,group:'system' }] }
  assert.deepEqual(parseManifest(official),official)
  const other = { id:first!.id,kind:'settings',point:points.settings }
  assert.throws(() => parseUserManifest({ ...present(page),contributes:[page,other] }))
  for (const field of ['group','order','opensFirstChild','pages','rows'] as const) {
    assert.throws(() => parseUserManifest({ ...plugin,contributes:[{ ...plugin.contributes[0],[field]:page[field] }] }))
  }
})

test('only the catalog may supply dates and download totals, not an uploaded manifest', () => {
  const publishedAt = '2026-12-20T20:30:00+08:00'
  const downloads = { total: 0, countedAt: '2026-12-21' }
  const entry = { kind:'user', state:'available', enabled:false, priority:0, manifest:{ ...plugin, category:'files' } }
  const catalog = (facts: object) => parseCatalog({ revision:1, preferences:{}, apis:[], plugins:[{ ...entry, ...facts }] })
  assert.deepEqual(catalog({ publishedAt, downloads }).plugins[0], { ...entry, publishedAt, downloads })
  assert.deepEqual(catalog({}).plugins[0], entry)
  for (const date of ['not a date', '2026-02-30T00:00:00Z', 123, null]) assert.throws(() => catalog({ publishedAt: date }))
  for (const value of [{ total:1 }, { ...downloads,total:-1 }, { ...downloads,total:1.2 }, { ...downloads,extra:true }, null]) {
    assert.throws(() => catalog({ downloads:value }))
  }
  for (const field of [{ publishedAt }, { downloads }]) assert.throws(() => parseUserManifest({ ...plugin, ...field }))
})

test('在线介绍只来自目录，预览只接受后端服务的图片路径，历史只给版本、时间和说明', () => {
  const preview = '/oa:wire/1234/preview/' + 'b'.repeat(64)
  const release = { version: '1.0.0', publishedAt: '2026-05-01T12:30:00+08:00', notes: ['首版'] }
  const info = { listName: '示例清单', preview, releases: [release, { version: '0.9.0', notes: [] }] }
  const parse = (extra: object) => parseCatalog({ revision: 1, apis: [], preferences: {}, plugins: [
    { kind: 'user', state: 'available', enabled: false, manifest: plugin, priority: 0, ...extra },
  ] })
  assert.deepEqual(parse(info).plugins[0]?.releases, info.releases)
  for (const key of Object.keys(info)) assert.throws(() => parseUserManifest({ ...plugin, [key]: '自报' }))
  for (const extra of [
    { preview: '//example.test/p.png' }, { preview: '/elsewhere' }, { preview: preview + '?a' },
    { preview: 'https://example.test/p.png' }, { preview: preview + '/../file' }, { listName: '' },
    { releases: [{ ...release, url: 'https://example.test/package' }] }, { releases: [{ ...release, notes: [1] }] },
    { releases: [{ ...release, publishedAt: '2026-02-30T12:00:00Z' }] }, { releases: [null] },
    { releases: Array(501).fill(release) }, { releases: [{ ...release, notes: Array(41).fill('x') }] },
  ]) assert.throws(() => parse(extra))
})

test('the source of a plugin must be an absolute HTTPS address without credentials', () => {
  const source = 'https://github.com/WolffyCode/OpenAtelier'
  assert.equal(parseUserManifest({ ...plugin, source }).source, source)
  assert.equal(parseUserManifest(plugin).source, undefined)
  for (const value of ['http://example.org', 'https:///wrong', '//example.org', '/local', 'https://', 'not a URL',
    'https://name:pass@example.org', 'https://bad host', 'https://example.org:99999', 'https://example.org\n', null, 12]) {
    assert.throws(() => parseUserManifest({ ...plugin, source: value }), { code: 'oa:error.invalid' })
  }
})
