import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, copyFileSync, existsSync, symlinkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { browserPages } from '../../../../packages/oa/frontend/browser-test/lib/index.js'
import { compareCli, failure, same } from './compare.mjs'
import { privatePath, unavailable } from '../../../../packages/oa/backend-core/paseo-bridge/tests/commands.ts'
import { stage } from './pair.mjs'
import { projectTimelineRows } from '../../../../packages/oa/paseo-service/runtime/node_modules/@getpaseo/server/dist/server/server/agent/timeline-projection.js'
import { AgentTimelineEntryPayloadSchema } from '../../../../packages/oa/paseo-service/runtime/node_modules/@getpaseo/protocol/dist/messages.js'
import { history, rawHistory, materialize, png, requests, tools } from './samples.mjs'
import { frames, measure, overhead, report, summarize, visible } from './timing.mjs'

test('编号和时间双向唯一，字段、空值、顺序、正文及附件一处变化即失败', () => {
  const options = { roots: ['/left', '/right'], fields: path => ({ id: 'id', at: 'time' })[path.at(-1)] }
  const value = { id: 'a', at: 12, path: '/left/a', text: '案例 ', metadata: null, parts: ['a', 'b'] }
  const mapped = { ...value, id: 'b', at: 14, path: '/right/a' }
  same([value, value], [mapped, mapped], options)
  for (const patch of [{ id: 'c' }, { at: 15 }, { path: '/right/b' }, { text: '案例' }, { metadata: undefined },
    { extra: true }, { parts: ['b', 'a'] }]) {
    assert.throws(() => same([value, value], [mapped, { ...mapped, ...patch }], options), /Mismatch/)
  }
  assert.throws(() => same([{ id: 'a' }, { id: 'b' }], [{ id: 'b' }, { id: 'b' }], options))
  assert.throws(() => same({ a: undefined }, {}))
  const original = failure(Object.assign(new Error('示例', { cause: new Error('内部') }), { code: 'code', agent: {} }))
  assert.throws(() => same(original, { ...original, cause: null }))
  const cli = attachments => ({ root: '/test', trace: [{ type: 'input', attachments }] })
  assert.throws(() => compareCli(cli(['AA==', 'AQ==']), cli(['AQ==', 'AA=='])))
})

test('比较全部启动、输入和回包，单独启动的版本查询也不能丢', () => {
  function side(root, pid, id) {
    const path = root + '/data/paseo/uploads/upload_' + id + '/资料.bin'
    return { root, trace: [
      { pid: pid + 1, type: 'launch', args: ['--version'], cwd: root },
      { pid, type: 'launch', args: ['app-server', '-c', 'shell_environment_policy.set.PASEO_AGENT_ID="' + id + '"'],
        values: { PASEO_AGENT_ID: id }, environment: ['PASEO_AGENT_ID'] },
      { pid, type: 'input', packet: { method: 'initialize' } },
      { pid, type: 'input', packet: { method: 'turn/start', params: { input: [{ text: '文件\nPath: ' + path }] } },
        attachments: [{ name: path, bytes: 'AP9/' }] },
    ] }
  }
  const a = side('/one', 10, crypto.randomUUID())
  const b = side('/two', 20, crypto.randomUUID())
  compareCli(a, b)
  for (const damage of [
    rows => rows.shift(),
    rows => rows[1].environment.push('EXTRA'),
    rows => { rows[1].values.PASEO_AGENT_ID = crypto.randomUUID() },
    rows => rows.push(rows.at(-1)),
    rows => rows.splice(2, 2, rows[3], rows[2]),
    rows => { rows[3].attachments[0].bytes = 'AP8/' },
  ]) {
    const changed = structuredClone(b)
    damage(changed.trace)
    assert.throws(() => compareCli(a, changed), /Mismatch/)
  }
})

test('按真实投影后的行数生成，核对游标、来源范围、生命周期与图片', t => {
  const root = mkdtempSync('/tmp/oa-images-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const entries = materialize(200, root)
  const image = entries.find(row => row.item.images).item.images[0]
  assert.deepEqual(readFileSync(image.path), png)
  for (const n of [200, 2000, 5000]) {
    const entries = history(n)
    assert.equal(entries.length, n)
    const raw = rawHistory(n)
    assert.equal(raw.length, n / 4 * 5)
    assert.deepEqual(projectTimelineRows({ rows: entries, mode: 'projected' }), entries)
    let next = 1
    for (const entry of entries) {
      assert.deepEqual(AgentTimelineEntryPayloadSchema.parse(entry), entry)
      const merged = entry.item.type === 'tool_call'
      assert.equal(entry.seqStart, next)
      assert.equal(entry.seqEnd, next + Number(merged))
      assert.deepEqual(entry.sourceSeqRanges, [{ startSeq: next, endSeq: entry.seqEnd }])
      assert.deepEqual(entry.collapsed, merged ? ['tool_lifecycle'] : [])
      if (merged) {
        assert.equal(raw[next - 1].item.callId, entry.item.callId)
        assert.equal(raw[next].item.callId, entry.item.callId)
        assert.equal(entry.item.status, 'completed')
      }
      next = entry.seqEnd + 1
    }
    assert.equal(next, raw.length + 1)
    assert.equal(entries.find(row => row.item.images).item.images[0].size, png.length)
    assert.ok(entries.some(row => row.item.detail?.output?.split('\n').length > 400))
    assert.ok(entries.some(row => row.item.type === 'reasoning'))
    assert.match(entries.at(-1).item.text, /```ts[\s\S]*\| --- \|/)
  }
})

for (const family of ['claude', 'codex']) test(family + ' 工具、三请求逆序回答、附件、失败和断开', { timeout: 10000 }, async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-fixture-'))
  const closed = []
  t.after(async () => {
    for (const child of closed) if (child.exitCode === null) child.kill()
    rmSync(root, { recursive: true, force: true })
  })
  const { question, approval, edit, plan } = requests(family)
  const claude = family === 'claude'
  const script = { turns: [
    { prompt: '测试', ackMs: 15, steps: [{ type: 'thinking', text: '思考' }, ...tools(family),
      { type: 'parallel', requests: [question, approval, edit] }, plan, { type: 'compact' },
      { type: 'text', chunks: ['你', '好'] }] },
    { prompt: '断开', steps: [{ type: 'drop' }] },
  ] }
  script.fallback = { steps: [{ type: 'fail', message: '合成失败' }] }
  const { home, read } = stage(root, family, script)
  const file = join(root, '图.png')
  const binary = join(root, '数据 (1).bin')
  writeFileSync(binary, Buffer.from([0, 255, 127]))
  writeFileSync(file, png)
  const child = spawn(join(root, 'bin', family), claude ? ['--print'] : ['app-server'],
    { env: { HOME: home, PATH: join(root, 'bin'), OA_FIXTURE: 'synthetic' }, cwd: root })
  closed.push(child)
  const exit = once(child, 'exit')
  const send = packet => child.stdin.write(JSON.stringify(packet) + '\n')
  let id = 0
  function start(text) {
    const image = claude ? { type: 'image', source: { type: 'base64', data: png.toString('base64'), media_type: 'image/png' } }
      : { type: 'localImage', path: file }
    const input = [{ type: 'text', text }, image]
    if (text === '失败') input.push({ type: 'text', text: 'Uploaded file: 数据 (1).bin\nPath: ' + binary + '\nMIME: application/octet-stream' })
    send(claude ? { type: 'user', message: { content: input } } : { method: 'turn/start', id: ++id, params: { input } })
  }
  const received = []
  const reply = id => {
    const question = id === received[0]
    if (claude) {
      const response = { behavior: 'allow', ...(question && { updatedInput: { answers: { '旧缓存怎么处理？': '删除' } } }) }
      send({ type: 'control_response', response: { request_id: id, response } })
    } else send({ id, result: question ? { answers: { cache: { answers: ['删除'] } } } : { decision: 'accept' } })
  }
  const packets = []
  start('测试')
  let turns = 0
  for await (const line of createInterface({ input: child.stdout })) {
    const packet = JSON.parse(line)
    packets.push(packet)
    if (packet.type === 'control_request' || (packet.method && packet.id)) {
      received.push(packet.request_id ?? packet.id)
      if (received.length === 3) received.toReversed().forEach(reply)
      if (received.length === 4) reply(received[3])
    }
    if (packet.type === 'result' || packet.method === 'turn/completed') {
      turns++
      if (turns === 2) assert.match(line, /合成失败/)
      start(turns === 1 ? '失败' : '断开')
    }
  }
  assert.equal((await exit)[0], 1)
  assert.equal(turns, 2)
  assert.equal(received.length, claude ? 4 : 3)
  const trace = read()
  assert.equal(trace[0].values.OA_FIXTURE, 'synthetic')
  assert.equal(trace[1].attachments[0].bytes, png.toString('base64'))
  assert.deepEqual(trace.at(-2).attachments[1], { name: binary, bytes: 'AP9/' })
  assert.equal(trace.length, 4 + received.length)
  const ids = trace.slice(2, 5).map(({ packet }) => packet.response?.request_id ?? packet.id)
  assert.deepEqual(ids, received.slice(0, 3).reverse())
  const answer = trace[4].packet
  if (claude) assert.equal(answer.response.response.updatedInput.answers['旧缓存怎么处理？'], '删除')
  else assert.deepEqual(answer.result, { answers: { cache: { answers: ['删除'] } } })
  const output = JSON.stringify(packets)
  for (const step of tools(family)) assert.ok(output.includes(step.name ?? step.item.type))
  for (const text of ['你好', '思考', '计划', '旧缓存', claude ? 'compact_boundary' : 'contextCompaction']) assert.ok(output.includes(text))
})

test('等待按第 95 个，帧按最长，漏计不出结论', async t => {
  let calls = 0
  const stats = await measure(i => { calls++; return 100 - i })
  const root = mkdtempSync('/tmp/oa-timing-')
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const file = join(root, 'result.json')
  report(file, { synthetic: true }, stats)
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  assert.match(saved.sha, /^[0-9a-f]{40}$/u)
  assert.deepEqual(saved.results, stats)
  assert.equal(calls, 105)
  assert.equal(stats.criterion, 95)
  assert.equal(summarize(stats.samples, 'frames').criterion, 100)
  assert.throws(() => summarize([1]))
  const row = { method: 'send', events: [{ kind: 'result' }], ms: 18, nativeMs: 13 }
  assert.deepEqual(overhead([row], 'send'), [5])
  assert.throws(() => overhead([{ ...row, nativeMs: undefined }], 'send'))
})

const open = browserPages()
test('真实按键到目标可见，保留绘制证据和逐帧时间', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<button>测试</button><output hidden>已写入</output>')
  await page.evaluate(() => addEventListener('keydown', () => { document.querySelector('output').hidden = false }))
  const ms = await visible(page, { selector: 'output', key: 'Enter' }, () => page.keyboard.press('Enter'))
  assert.ok(ms >= 0)
  await assert.rejects(visible(page, { selector: 'output' }, () => {}), /already visible/)
  const sample = await frames(page, () => page.evaluate(async () => {
    for (let i = 0; i < 10; i++) {
      await new Promise(requestAnimationFrame)
      document.querySelector('output').textContent += '字'
    }
  }))
  assert.ok(sample.raf.length >= 10 && sample.draw.length && sample.paints.length)
})

test('裁掉目标文字的容器即使本身可见，也不能结束计时', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<div style="height:40px;overflow:hidden"><article style="height:40px;line-height:40px">可见</article></div>')
  await page.evaluate(() => addEventListener('keydown', () => {
    document.querySelector('article').insertAdjacentHTML('beforeend', '<div>已写入</div>')
  }))
  const options = { selector: 'article', text: '已写入', key: 'Enter', timeout: 400 }
  await assert.rejects(visible(page, options, () => page.keyboard.press('Enter')), /Missing trusted input or visible result/)
  await page.evaluate(() => addEventListener('keydown', () => { document.querySelector('div').style.height = '70px' }))
  assert.ok(await visible(page, options, () => page.keyboard.press('Enter')) >= 0)
})

test('安装计时后但按键之前出现的文字不能算作本次结果', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<output></output>')
  await assert.rejects(visible(page, { selector: 'output', text: '已写入', key: 'Enter' }, async () => {
    await page.evaluate(() => { document.querySelector('output').textContent = '已写入' })
    await page.keyboard.press('Enter')
  }), /already visible/)
})

for (const key of ['HOME', 'cwd', 'PATH', 'attachment', 'prompt']) test('拒绝跨实例沿用左侧绝对路径 ' + key, () => {
  const make = root => {
    const file = root + '/data/paseo/uploads/item.bin'
    const values = { HOME: root + '/home', PATH: root + '/bin:/usr/bin' }
    return { root, trace: [
      { type: 'launch', args: [], cwd: root + '/work', values },
      { type: 'input', packet: { text: '文件\nPath: ' + file }, attachments: [{ name: file, bytes: 'AA==' }] },
    ] }
  }
  const a = make('/left')
  const b = make('/right')
  compareCli(a, b)
  const [launch, request] = b.trace
  if (key === 'cwd') launch.cwd = a.trace[0].cwd
  else if (key === 'attachment') request.attachments[0].name = a.trace[1].attachments[0].name
  else if (key === 'prompt') request.packet.text = a.trace[1].packet.text
  else launch.values[key] = a.trace[0].values[key]
  assert.throws(() => compareCli(a, b), /Mismatch/)
})

test('正则只映射捕获组，匹配里的其他字必须一致', () => {
  const options = { fields: () => /\w+=(\d+)-\w+/u }
  same('key=12-a', 'key=99-a', options)
  assert.throws(() => same('key=12-a', 'bad=99-a', options), /Mismatch/)
  assert.throws(() => same('key=12-a', 'key=99-b', options), /Mismatch/)
})

test('路径列表中的每一段单独核根目录，文件名和普通文字不替换', () => {
  const options = { roots: ['/left', '/right'] }
  const left = '/usr/bin:/left/bin:/left/tools'
  same({ PATH: left }, { PATH: '/usr/bin:/right/bin:/right/tools' }, options)
  assert.throws(() => same({ PATH: left }, { PATH: '/usr/bin:/right/bin:/left/tools' }, options), /Mismatch/)
  assert.throws(() => same({ PATH: left }, { PATH: '/usr/bin\n/right/bin:/right/tools' }, options), /Mismatch/)
  assert.throws(() => same('/left/bin', '/right/tools', options), /Mismatch/)
  assert.throws(() => same('/leftover', '/rightover', options), /Mismatch/)
  assert.throws(() => same('文字 /left', '文字 /right', options), /Mismatch/)
})

for (const family of ['claude', 'codex']) test(family + ' 假程序失效止于预检，后备命令不得被探测', t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-preflight-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { config } = stage(root, family, {})
  const bin = join(root, 'bin')
  const other = join(root, 'alternate')
  const mark = join(root, 'unexpected')
  const command = join(bin, family)
  const expected = Object.fromEntries(['claude', 'codex'].map(name => [name, readFileSync(join(bin, name), 'utf8')]))
  mkdirSync(other, { mode: 0o700 })
  writeFileSync(join(other, family), '#!/bin/sh\necho called > "' + mark + '"\n', { mode: 0o700 })
  const check = () => privatePath(bin, expected)
  assert.ok(!Object.hasOwn(config, 'executablePath'))
  assert.equal(check(), [bin, '/usr/bin', '/bin'].join(':'))
  chmodSync(command, 0o600)
  assert.throws(check)
  rmSync(command)
  assert.throws(check)
  symlinkSync(join(other, family), command)
  assert.throws(check)
  rmSync(command)
  writeFileSync(command, unavailable, { mode: 0o700 })
  assert.throws(check)
  expected[family] = unavailable
  assert.throws(() => privatePath(bin, expected, [other]), /Alternate/)
  // Only the verified failing stub may run, even with a valid alternate on the caller's PATH.
  const result = spawnSync(family, ['--version'], { env: { HOME: root, PATH: check() } })
  assert.equal(result.status, 1)
  assert.equal(existsSync(mark), false)
})

for (const family of ['claude', 'codex']) test(family + ' 提问错回普通批准必须失败', { timeout: 5000 }, async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-question-'))
  const { home } = stage(root, family, { fallback: { steps: [requests(family).question] } })
  const claude = family === 'claude'
  const child = spawn(join(root, 'bin', family), claude ? ['--print'] : ['app-server'],
    { env: { HOME: home, PATH: join(root, 'bin') }, cwd: root })
  t.after(() => {
    if (child.exitCode === null) child.kill()
    rmSync(root, { recursive: true, force: true })
  })
  const exit = once(child, 'exit')
  let errors = ''
  child.stderr.on('data', data => { errors += data })
  const send = packet => child.stdin.write(JSON.stringify(packet) + '\n')
  send(claude ? { type: 'user', message: { content: '提问' } }
    : { method: 'turn/start', id: 1, params: { input: [{ type: 'text', text: '提问' }] } })
  for await (const line of createInterface({ input: child.stdout })) {
    const packet = JSON.parse(line)
    if (packet.request?.tool_name === 'AskUserQuestion') {
      send({ type: 'control_response', response: { request_id: packet.request_id, response: { behavior: 'allow' } } })
    } else if (packet.method === 'item/tool/requestUserInput') send({ id: packet.id, result: { decision: 'accept' } })
    else continue
    child.stdin.end()
  }
  assert.equal((await exit)[0], 1)
  assert.match(errors, /Invalid question response|Missing question answers/u)
})

test('滚到裁剪区内才算显示，保留目标文字和提交帧的对应证据', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<section style="height:60px;overflow:hidden"><div style="height:100px">等待</div><span></span></section>')
  await page.evaluate(() => addEventListener('keydown', () => {
    document.querySelector('span').textContent = '已到达'
    setTimeout(() => { document.querySelector('section').scrollTop = 100 }, 350)
  }))
  let proof
  const ms = await visible(page, { selector: 'section', text: '已到达', onFrame: value => { proof = value } },
    () => page.keyboard.press('Enter'))
  assert.ok(ms >= 350 && proof.ms === ms && proof.frameId && proof.drawUs >= proof.markUs)
  assert.ok(proof.area.bottom > proof.area.top && proof.area.right > proof.area.left)
})

test('别的页面持续绘制不能为静止的被测页提供帧证据', async t => {
  const { page } = await open()
  const { page: other } = await open()
  t.after(() => Promise.all([page.close(), other.close()]))
  await page.setContent('<main>静止</main>')
  await other.setContent('<main>变化</main>')
  await assert.rejects(frames(page, () => other.evaluate(async () => {
    for (let i = 0; i < 20; i++) {
      await new Promise(requestAnimationFrame)
      document.body.style.background = i % 2 ? 'red' : 'white'
    }
  })), /Missing frames or paint evidence/)
})

test('在含中文和空格的工作目录完成两家命令预检', async t => {
  const root = realpathSync(mkdtempSync('/tmp/oa-路径 测试-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const base = new URL('../../../../', import.meta.url)
  for (const path of ['openatelier/apps/web/tests/deployment.ts', 'openatelier/apps/web/local.example.json',
    'packages/oa/backend-core/paseo-bridge/tests/commands.ts']) {
    const dest = join(root, path)
    mkdirSync(join(dest, '..'), { recursive: true })
    copyFileSync(new URL(path, base), dest)
  }
  const { deployment } = await import(join(root, 'openatelier/apps/web/tests/deployment.ts'))
  const { executablePath, bin } = deployment(root)
  assert.equal(executablePath.split(':')[0], bin)
})

for (const key of ['HOME', 'PATH', 'cwd', 'attachment', 'prompt']) test('隔离路径经上级目录退到另一侧 ' + key, t => {
  const parent = realpathSync(mkdtempSync('/tmp/oa-roots-'))
  t.after(() => rmSync(parent, { recursive: true, force: true }))
  for (const side of ['paseo', 'web']) mkdirSync(join(parent, side, 'home'), { recursive: true })
  function sample(side, tail) {
    const root = join(parent, side)
    const name = root + tail
    const launch = { type: 'launch', args: [], values: {} }
    const input = { type: 'input', packet: {} }
    if (key === 'cwd') launch.cwd = name
    else if (key === 'attachment') input.attachments = [{ name: name + '/item.bin', bytes: 'AA==' }]
    else if (key === 'prompt') input.packet.text = 'Path: ' + name + '/item.bin'
    else launch.values[key] = name
    return { root, trace: [launch, input], actual: realpathSync(name) }
  }
  compareCli(sample('paseo', '/home'), sample('web', '/home'))
  const left = sample('paseo', '/../paseo/home')
  const right = sample('web', '/../paseo/home')
  assert.equal(left.actual, right.actual)
  assert.throws(() => compareCli(left, right), /Mismatch/)
})

for (const kind of ['隐藏', '裁剪', '只露一半']) test('跨节点目标后缀' + kind + '时不能提前停表', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<main style="height:60px;overflow:hidden;font:24px/40px monospace"><div>前缀</div></main>')
  await page.evaluate(kind => addEventListener('keydown', () => {
    const box = document.querySelector('div')
    box.innerHTML = '<span>前缀</span><span>完成</span>'
    const end = box.lastChild
    if (kind === '隐藏') end.hidden = true
    else end.style.cssText = kind === '裁剪' ? 'display:block;margin-top:100px' : 'display:block'
    setTimeout(() => {
      end.hidden = false
      end.style.cssText = ''
    }, 350)
  }), kind)
  let proof
  const ms = await visible(page, { selector: 'div', text: '前缀完成', key: 'Enter', onFrame: value => { proof = value } },
    () => page.keyboard.press('Enter'))
  assert.ok(ms >= 350)
  assert.equal(proof.area.fragments.length, 2)
})

test('后缀永久裁剪时完整文字没有出现', async t => {
  const { page } = await open()
  t.after(() => page.close())
  await page.setContent('<main style="width:45px;white-space:nowrap;overflow:hidden;font-size:24px"></main>')
  await page.evaluate(() => addEventListener('keydown', () => { document.querySelector('main').textContent = '完整文字' }))
  await assert.rejects(visible(page, { selector: 'main', text: '完整文字', timeout: 400 },
    () => page.keyboard.press('Enter')), /Missing trusted input or visible result/)
})

for (const family of ['claude', 'codex']) test(family + ' 忙时引用消息号必须双向唯一', () => {
  const side = ids => ({ root: '/private/' + ids[0], trace: ids.map((id, i) => ({
    type: 'input', family,
    packet: family === 'codex' ? { method: 'turn/steer', params: { clientUserMessageId: id } }
      : i === 0 ? { type: 'user', uuid: id } : { type: 'control_request', request: { message_uuid: id } },
  })) })
  const original = side(['a', 'a', 'b'])
  compareCli(original, side(['x', 'x', 'y']))
  assert.throws(() => compareCli(original, side(['x', 'y', 'z'])), /Mismatch/)
  assert.throws(() => compareCli(original, side(['x', 'x', 'x'])), /Mismatch/)
  assert.throws(() => compareCli(original, side(['x', '', 'y'])), /Mismatch/)
})

test('两端只配对各自的探测目录、内部端口和临时凭据，不能换掉请求或跨目录', () => {
  const sample = (root, suffix, port, token) => {
    const paseo = {
      url: 'http://127.0.0.1:' + port + '/_internal/mcp/agents',
      http_headers: { Authorization: 'Bearer ' + token.repeat(43) },
    }
    const request = { type: 'input', packet: { params: { config: { mcp_servers: { paseo } } } } }
    const cwd = root + '/paseo-claude-model-discovery-' + suffix
    return { root, trace: [{ type: 'launch', args: [], cwd }, request, structuredClone(request)] }
  }
  const left = sample('/left', 'A12345', 51000, 'a')
  const right = () => sample('/right', 'B12345', 51100, 'b')
  compareCli(left, right())
  for (const change of [
    row => { row.url = row.url.replace('51100', '52000') },
    row => { row.url = row.url.replace('127.0.0.1', 'localhost') },
    row => { row.url += '/extra' },
    row => { row.http_headers.Authorization = 'Bearer ' + 'c'.repeat(43) },
    row => { row.http_headers.Authorization = 'missing' },
  ]) {
    const actual = right()
    change(actual.trace[2].packet.params.config.mcp_servers.paseo)
    assert.throws(() => compareCli(left, actual), /Mismatch/)
  }
  const other = right()
  other.trace[0].cwd = left.trace[0].cwd
  assert.throws(() => compareCli(left, other), /Mismatch/)
  const short = right()
  short.trace.pop()
  assert.throws(() => compareCli(left, short), /Mismatch/)
})
