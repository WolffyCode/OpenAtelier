import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Channel, listen } from '../src/channel.ts'
import { Ownership } from '../src/ownership.ts'
import { alive, identity, processes } from '../src/process.ts'
import { temporary } from './helpers.ts'
import { now } from './trace.ts'

const cases = ['没人接', '强制退出', '先接后断', '没说交接', '先断后接', '交接无人接', '旧看守接回', '新旧都崩'] as const
const grace = 600

async function scenario(name: typeof cases[number]) {
  const { root, env } = temporary()
  const shell = spawn('/bin/zsh', ['-f', '-s'], { env, stdio: ['pipe', 'ignore', 'ignore'] })
  const exited = once(shell, 'exit')
  await once(shell, 'spawn')
  const target = identity(shell.pid!)
  const path = join(root, 'test.sock')
  const links: Channel[] = []
  const ownership = new Ownership(() => shell.stdin.end('exit\n'), grace, grace)
  const server = await listen(path, socket => ownership.accept(socket))
  async function claim() {
    const link = new Channel(path)
    links.push(link)
    await link.request({ type: 'claim', at: now() })
    return link
  }
  try {
    if (name === '没人接') {
      await delay(grace / 3)
      assert.ok(alive(target))
    } else {
      const old = await claim()
      if (name !== '强制退出' && name !== '没说交接') await old.request({ type: 'handover' })
      if (name === '先断后接' || name === '交接无人接' || name === '强制退出') old.close()
      if (name === '先断后接') await delay(grace / 3)
      if (name !== '交接无人接' && name !== '强制退出') {
        let current = await claim()
        if (!old.socket.destroyed) await assert.rejects(old.request({ type: 'stop' }), /更换/)
        if (name === '旧看守接回') {
          current.close()
          await delay(grace / 3)
          current = await claim()
        }
        if (name !== '新旧都崩') await current.request({ type: 'settled' })
        old.close()
        if (name !== '新旧都崩') {
          await delay(grace + 100)
          assert.ok(alive(target))
        }
        current.close()
      }
      if (name === '新旧都崩' || name === '交接无人接') {
        await delay(grace / 3)
        assert.ok(alive(target))
      }
    }
    await Promise.race([exited, delay(2500, null, { ref: false }).then(() => assert.fail('交接结束后没有收尾'))])
    assert.equal(alive(target, processes()), false)
  } finally {
    for (const link of links) link.close()
    server.close()
    if (!shell.stdin.writableEnded) shell.stdin.end('exit\n')
    await exited
    rmSync(root, { recursive: true, force: true })
  }
}

export async function exercise(count: number) {
  for (let round = 0; round < count; round++) {
    await Promise.all(cases.map(scenario))
  }
  for (const name of cases) console.log(`${name} ${count}/${count}`)
}
