import { spawnSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { join } from 'node:path'
import {
  apiIds, apiWire, chatApis, publicManifest, type ApiDeclaration, type Json, type PluginCatalog,
} from '@openatelier/contracts-plugin'
import { execute, runCommand } from '../src/index.ts'
import { CommandError, type Request } from '../src/transport.ts'

const echo: ApiDeclaration = {
  id:'oa:user.demo.echo',type:'call',input:{type:'object',properties:{
    x:{type:'integer',description:'整数'},label:{type:'string'},active:{type:'boolean'},
  },required:['x']},output:{type:'integer'},permission:'oa:user.demo.read',summary:'返回整数',command:['demo','echo'],
}
const snapshot: PluginCatalog = {revision:3,plugins:[],apis:[...Object.values(chatApis),...publicManifest.apis],preferences:{}}

test('the active catalog alone drives commands, help and removal', async () => {
  const requests: Request[] = []
  let enabled = false
  const send = async (request: Request) => {
    requests.push(request)
    if (request.method === apiWire.list) return { ...snapshot, apis:enabled ? [...snapshot.apis,echo] : snapshot.apis }
    if (!enabled) throw new CommandError('oa:error.not-found','无此接口')
    return 8
  }
  const args = ['demo','echo','--x','8','--label','--json','--active','true','--json']
  assert.equal((await execute(args,send)).code,4)
  enabled = true
  assert.match((await execute(['--help'],send)).stdout,/oa demo echo/)
  const help = (await execute(['demo','echo','--help'],send)).stdout
  for (const part of ['oa:user.demo.read','--x <integer>','整数','必填']) assert.ok(help.includes(part))
  const data = await execute(args,send)
  assert.deepEqual(data,{code:0,stdout:'8\n',stderr:''})
  assert.deepEqual(requests.at(-1),{method:apiWire.invoke,id:echo.id,input:{x:8,label:'--json',active:true}})
  enabled = false
  assert.doesNotMatch((await execute(['--help'],send)).stdout,/oa demo echo/)
  const missing = await execute(args,send)
  assert.equal(missing.code,4)
  assert.equal(JSON.parse(missing.stderr).error.code,'oa:error.not-found')
  assert.equal(requests.filter(item => item.method === apiWire.invoke).length,1)
})

test('invalid inputs and duplicate commands are rejected before invoking a handler', async () => {
  let calls = 0
  let apis = [echo]
  const send = async (request: Request) => {
    if (request.method === apiWire.list) return {...snapshot,apis}
    calls++
    return false
  }
  for (const args of [[],['--x','1.2'],['--x','1','--x','2'],['--host','<local>'],['--input','{}'],['--x','false']]) {
    assert.equal((await execute(['demo','echo',...args],send)).code,2)
  }
  apis = [echo,{...echo,id:'oa:user.demo.other'}]
  assert.equal((await execute(['demo','echo','--x','2'],send)).code,2)
  assert.equal(calls,0)
  apis = [echo]
  assert.equal((await execute(['demo','echo','--input','{"x":1}'],send)).code,2)
  assert.equal(calls,1)
})

test('a command removed after discovery cannot continue, including a denied permission', async () => {
  for (const [code,status] of [['oa:error.not-found',4],['oa:error.forbidden',3],['oa:error.conflict',5]] as const) {
    const result = await execute(['demo','echo','--x','2','--json'],async request => {
      if (request.method === apiWire.list) return {...snapshot,apis:[echo]}
      throw new CommandError(code,'操作不可用')
    })
    assert.equal(result.code,status)
    assert.equal(JSON.parse(result.stderr).error.code,code)
    assert.equal(result.stdout,'')
  }
})

test('priority, explicit selection and clearing selection are ordinary typed calls', async () => {
  const writes: Json[] = []
  const send = async (request: Request) => {
    if (request.method === apiWire.list) return snapshot
    writes.push(request.input)
    assert.equal(request.id, writes.length > 2 ? apiIds.prefer : apiIds.priority)
    return {revision:writes.length}
  }
  for (const [id,n] of [['oa:user.a','3'],['oa:user.b','9']] as const) {
    assert.equal((await execute(['plugins','priority','--id',id,'--priority',n],send)).code,0)
  }
  for (const id of ['oa:user.a','null']) {
    assert.equal((await execute(['plugins','prefer','--slot','oa:chat.new','--id',id],send)).code,0)
  }
  assert.deepEqual(writes,[{id:'oa:user.a',priority:3},{id:'oa:user.b',priority:9},
    {slot:'oa:chat.new',id:'oa:user.a'},{slot:'oa:chat.new',id:null}])
})

test('local discovery checks ownership and framing; an unacknowledged invoke is never repeated', async t => {
  const temp = realpathSync(mkdtempSync('/tmp/oa-cli-'))
  const root = join(temp,'data')
  mkdirSync(root,{mode:0o700})
  const run = join(root,'run')
  mkdirSync(run,{mode:0o700})
  const info = join(run,'backend.json')
  const socket = join(temp,'backend.sock')
  const token = 'x'.repeat(43)
  let writes = 0
  const server = createServer(peer => {
    let buffer = ''
    peer.on('data',chunk => {
      buffer += chunk.toString()
      if (!buffer.includes('\n')) return
      const frame = JSON.parse(buffer)
      assert.equal(frame.token,token)
      if (frame.method === apiWire.list) {
        peer.write('{"ok":true,"value":')
        peer.end(JSON.stringify({...snapshot,apis:[echo]})+'}\n')
      } else {
        writes++
        peer.end()
      }
    })
  })
  t.after(() => { server.close(); rmSync(temp,{recursive:true,force:true}) })
  server.listen(socket)
  await once(server,'listening')
  chmodSync(socket,0o600)
  const args = ['demo','echo','--x','1','--json']
  assert.equal((await runCommand(root,args)).code,1)
  writeFileSync(info,JSON.stringify({token,socket}),{mode:0o600})
  const result = await runCommand(root,args)
  assert.equal(result.code,6)
  assert.equal(JSON.parse(result.stderr).error.code,'oa:error.unconfirmed')
  assert.equal(result.stderr.includes(token),false)
  assert.equal(writes,1)
  chmodSync(info,0o644)
  assert.equal((await runCommand(root,args)).code,3)
  unlinkSync(info)
  symlinkSync(socket,info)
  assert.equal((await runCommand(root,args)).code,3)
  assert.equal(writes,1)
})

test('oa reports a bad root without a stack trace and keeps CLI exit codes', t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-cli-test-'))
  t.after(() => rmSync(root, { recursive: true }))
  writeFileSync(join(root, 'other'), 'unmarked')
  for (const [path, code, reason] of [[root, 3, 'oa-root.json'], ['relative-data', 2, '绝对路径']] as const) {
    const result = spawnSync(process.execPath, [new URL('../lib/main.js', import.meta.url).pathname, 'status'], {
      encoding: 'utf8', env: { HOME: root, OA_DATA_ROOT: path },
    })
    assert.equal(result.status, code)
    assert.equal(result.stdout, '')
    assert.match(result.stderr, /^[^\r\n]+\n$/u)
    assert.doesNotMatch(result.stderr, /    at /u)
    assert.ok(result.stderr.includes(path) && result.stderr.includes(reason) && result.stderr.includes('OA_DATA_ROOT'))
  }
})

test('direct commands show their native method and pass no arguments or result schema', async () => {
  const calls: Request[] = []
  const history = { entries: [{ agent: { id: 'native', provider: 'claude', constructor: 'value' } }], more: 1 }
  const run = (args: string[]) => execute(args, async request => {
    if (request.method === apiWire.list) return snapshot
    calls.push(request)
    return history
  })
  for (const command of [['--help'], ['agents', 'history', '--help']]) {
    assert.match((await run(command)).stdout, /fetchAgentHistory/)
  }
  assert.equal((await run(['agents', 'history', '--input', '{}'])).code, 2)
  const result = await run(['agents', 'history', '--json'])
  assert.deepEqual(result, { code: 0, stdout: JSON.stringify(history) + '\n', stderr: '' })
  assert.deepEqual(calls, [{ method: apiWire.invoke, id: apiIds.history, input: [] }])
})
