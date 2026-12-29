/** Exercise the shipped CLI against the real gateway with a disposable, explicitly granted package. */
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { runCommand } from '../../apps/cli/lib/index.js'
import { apiIds, points, publicManifest } from '../../../packages/oa/contracts/plugin/lib/index.js'
import { startGateway } from '../../../packages/oa/backend-service/gateway/lib/index.js'
import { chatManifest } from '../../../packages/oa/plugins/chat/lib/manifest.js'

const root = realpathSync(mkdtempSync(join(tmpdir(), 'oa-command-')))
writeFileSync(join(root, 'oa-root.json'), JSON.stringify({ formatVersion: 2, channel: 'alpha', createdBy: 'fixture' }), { mode: 0o600 })
const main = fileURLToPath(new URL('../../apps/cli/lib/main.js', import.meta.url))
const environment = { HOME:root, OA_DATA_ROOT:root, PATH:'/usr/bin:/bin' }
async function run(args, expected = 0) {
  const result = await promisify(execFile)(process.execPath,[main,...args,'--json'],{
    env:environment,cwd:root,timeout:15_000,encoding:'utf8',
  }).then(value => ({...value,code:0}),error => error)
  assert.equal(result.code,expected,'oa '+args.slice(0,2).join(' ')+' '+result.stderr)
  assert.equal(expected ? result.stdout : result.stderr,'')
  return JSON.parse(expected ? result.stderr : result.stdout)
}
const list = () => run(['plugins','list'])
const help = async () => (await run(['--help'])).commands.map(api => api.id)
const change = (action,id,details = {},code = 0) => run(['plugins',action,'--input',JSON.stringify({id,...details})],code)
const status = {instanceId:'fixture',status:'oa:ready',workspace:{id:'project',cwd:root}}
const history = {
  requestId:'fixture', entries:[{agent:{id:'fixture',title:null,provider:'claude',workspaceId:'other'},project:null}],
  pageInfo:{hasMore:false,nextCursor:null,prevCursor:null},
}
const backend = {
  [apiIds.bootstrap]: async (...args) => { assert.deepEqual(args,[]); return status },
  [apiIds.history]: async (...args) => { assert.deepEqual(args,[]); return history },
}
function stage(slug) {
  const id = 'oa:user.'+slug
  const folder = join(root,'plugins',slug)
  mkdirSync(folder,{recursive:true,mode:0o700})
  const api = {
    id:id+'.echo',type:'call',summary:'返回整数',command:[slug,'echo'],permission:id+'.read',
    input:{type:'object',properties:{x:{type:'integer'}},required:['x']},
    output:{type:'integer'},
  }
  const manifest = {
    id,name:slug,version:'1.0.0',permissions:['oa:backend.run',api.permission,points.newChat],apis:[api],
    contributes:[{kind:'action',id:id+'.action',point:points.newChat,api:api.id,payload:{x:1}}],
    backend:'backend.mjs',
  }
  writeFileSync(join(folder,'manifest.json'),JSON.stringify(manifest),{mode:0o600})
  writeFileSync(join(folder,'backend.mjs'),'export default {'+JSON.stringify(api.id)+': ({x}) => x}',{mode:0o600})
  return {id,api,grants:manifest.permissions}
}
let gateway
try {
  const first = stage('demo')
  const second = stage('extra')
  gateway = await startGateway({dataRoot:root,official:[chatManifest],backend})
  assert.equal((await run(['status'])).workspace.id,'project')
  assert.deepEqual(await run(['agents','history']),history)
  await change('disable',publicManifest.id,{},3)
  await change('prefer',publicManifest.id,{slot:points.newChat},3)
  await change('prefer',chatManifest.id,{slot:points.chatModel},3)
  await change('uninstall',chatManifest.id,{},3)
  const official = async () => (await list()).plugins.find(entry => entry.manifest.id === chatManifest.id)
  assert.equal((await official()).state,'active')
  await change('disable',chatManifest.id)
  assert.equal((await official()).state,'disabled')
  assert.equal((await run(['status'])).workspace.id,'project')
  await change('enable',chatManifest.id)
  assert.equal((await official()).state,'active')
  const catalog = await list()
  for (const {id,api,grants} of [first,second]) {
    const available = catalog.plugins.find(plugin => plugin.manifest.id === id)
    assert.equal(available.state,'available')
    const digest = available.digest
    await change('install',id,{digest:'0'.repeat(64),grants},3)
    await change('install',id,{digest,grants:[]},3)
    await change('install',id,{digest,grants})
    await change('install',id,{digest,grants},5)
    assert(!(await help()).includes(api.id))
    await change('enable',id)
    assert((await help()).includes(api.id))
  }
  await change('priority',first.id,{priority:3})
  await change('priority',second.id,{priority:17})
  const slot = points.newChat
  await change('prefer',first.id,{slot})
  const snapshot = await list()
  assert.equal(snapshot.preferences[slot],first.id)
  assert.equal(snapshot.plugins.find(item => item.manifest.id === second.id).priority,17)
  await change('prefer',null,{slot})
  assert(!Object.hasOwn((await list()).preferences,slot))
  assert.equal(await run(['demo','echo','--x','41']),41)
  await run(['demo','echo','--x','1.5'],2)
  await gateway.close()
  gateway = await startGateway({dataRoot:root,official:[chatManifest],backend})
  const immediate = await runCommand(root,['demo','echo','--x','41','--json'])
  assert.equal(immediate.code,0,'Previously enabled commands must be available when startup resolves')
  assert.equal(JSON.parse(immediate.stdout),41)
  await change('disable',first.id)
  assert(!(await help()).includes(first.api.id))
  await run(['demo','echo','--x','1'],4)
  await change('enable',first.id)
  assert.equal(await run(['demo','echo','--input','{"x":7}']),7)
  for (const {id,api} of [first,second]) {
    await change('uninstall',id)
    assert(!(await help()).includes(api.id))
  }
  await gateway.close()
  assert(!existsSync(join(root,'run','backend.json')))
  await run(['status'],1)
  console.log('Checked live CLI catalog, approved installation, priority, preference, invocation and revocation')
} finally {
  await gateway?.close()
  rmSync(root,{recursive:true,force:true})
}
