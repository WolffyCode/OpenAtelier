import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { createEnvironmentReader } from '../src/environment.ts'

function fixture(t: TestContext) {
  const home = realpathSync(mkdtempSync('/tmp/oa-login-'))
  t.after(() => rmSync(home, { recursive: true }))
  const accountHome = join(home, 'account')
  mkdirSync(accountHome, { mode: 0o700 })
  writeFileSync(join(accountHome, '.zprofile'), 'export ACCOUNT_PROFILE=1\n', { mode: 0o600 })
  const account = () => ({ homedir: accountHome, shell: '/bin/zsh' })
  const login = (body: string) => writeFileSync(join(home, '.zprofile'), body, { mode: 0o600 })
  writeFileSync(join(home, '.zshenv'), 'unsetopt GLOBAL_RCS\n', { mode: 0o600 })
  const inherited = {
    HOME: home, USER: 'local', LOGNAME: 'local', SHELL: '/bin/zsh', TMPDIR: home,
    SSH_AUTH_SOCK: join(home, 'agent.sock'), LANG: 'C', LC_ALL: 'C', LC_TEST: 'local', PATH: '/not-the-system-path',
    OA_DATA_ROOT: join(home, 'data'), OA_SESSION: crypto.randomUUID(), PASEO_HOME: join(home, 'foreign'),
    PASEO_PRIVATE: crypto.randomUUID(), CLAUDE_CONFIG_DIR: join(home, 'claude'), CODEX_HOME: join(home, 'codex'),
    SECRET_KEY: crypto.randomUUID(), SERVICE_TOKEN: crypto.randomUUID(), MONKEY: crypto.randomUUID(),
    PASEO_NODE_ENV: 'test', PASEO_DESKTOP_MANAGED: '1', PASEO_SUPERVISED: '1', ELECTRON_RUN_AS_NODE: '1',
    ELECTRON_NO_ATTACH_CONSOLE: '1', ESBUILD_BINARY_PATH: '/foreign',
  }
  const log = t.mock.method(console, 'warn', () => {})
  return { home, account, login, inherited, log }
}

test('one inherited login supplies concurrent and subsequent readers without leaking values or changing the app environment', async (t) => {
  const { home, account, login, inherited, log } = fixture(t)
  const before = { ...inherited }
  login(`
    print run >> "$HOME/starts"
    [[ -o login && -o interactive ]] || exit 3
    [[ "$ZSH_EXECUTION_STRING" != *"$SECRET_KEY"* && "$ZSH_EXECUTION_STRING" != *"$SERVICE_TOKEN"* ]] || exit 4
    export LOGIN_KEY=$(/usr/bin/uuidgen) LOGIN_TOKEN=$(/usr/bin/uuidgen)
    export VALUE=$'left=right\\nsecond line' BLANK='' OA_DATA_ROOT=/ignored
    print -r -- "$LOGIN_KEY"
    print -ru2 -- "$LOGIN_TOKEN"
    /usr/bin/head -c 8388608 /dev/zero
    /usr/bin/head -c 8388608 /dev/zero >&2
  `)
  writeFileSync(join(home, '.zshrc'), 'export INTERACTIVE=1\n', { mode: 0o600 })
  const read = createEnvironmentReader(inherited, account)
  const [env, second] = await Promise.all([read(), read()])
  assert.equal(env === second && env === await read(), true)
  assert.equal(readFileSync(join(home, 'starts'), 'utf8'), 'run\n')
  assert.equal(Object.isFrozen(env), true)
  assert.equal(env.HOME, home)
  assert.equal(env.INTERACTIVE, '1')
  assert.equal(env.VALUE, 'left=right\nsecond line')
  assert.equal(env.BLANK, '')
  for (const key of ['LOGIN_KEY', 'LOGIN_TOKEN']) assert.equal(env[key]?.length, 36)
  for (const key of ['PASEO_NODE_ENV', 'PASEO_DESKTOP_MANAGED', 'PASEO_SUPERVISED', 'ELECTRON_RUN_AS_NODE',
    'ELECTRON_NO_ATTACH_CONSOLE', 'ESBUILD_BINARY_PATH', 'OA_DATA_ROOT']) assert.equal(Object.hasOwn(env, key), false)
  for (const key of ['MONKEY', 'SECRET_KEY', 'SERVICE_TOKEN', 'PASEO_PRIVATE', 'OA_SESSION', 'CLAUDE_CONFIG_DIR'] as const) {
    assert.ok(env[key] === before[key])
  }
  assert.ok(JSON.stringify(inherited) === JSON.stringify(before))
  assert.equal(log.mock.callCount(), 0)
})

for (const marker of ['CLAUDECODE', 'PASEO_AGENT_ID', 'PASEO_TERMINAL_ID']) {
  test(`${marker} starts with system variables only, then accepts login-defined names`, async (t) => {
    const { home, account, login, inherited, log } = fixture(t)
    login(`
      [[ $PATH == /usr/bin:/bin:/usr/sbin:/sbin ]] || exit 5
      [[ -z $PASEO_PRIVATE && -z $CLAUDE_CONFIG_DIR && -z $OA_SESSION && -z $SECRET_KEY ]] || exit 6
      export PASEO_PRIVATE=$(/usr/bin/uuidgen) OA_SESSION=$(/usr/bin/uuidgen)
      export CLAUDE_CONFIG_DIR="$HOME/from-profile" CODEX_HOME="$HOME/code" OA_DATA_ROOT=/ignored
      export LOGIN_KEY=$(/usr/bin/uuidgen) LOGIN_TOKEN=$(/usr/bin/uuidgen)
    `)
    const env = await createEnvironmentReader({ ...inherited, [marker]: crypto.randomUUID() }, account)()
    for (const key of [marker, 'PASEO_HOME', 'MONKEY', 'SECRET_KEY', 'SERVICE_TOKEN', 'OA_DATA_ROOT']) {
      assert.equal(Object.hasOwn(env, key), false)
    }
    for (const key of ['USER', 'LOGNAME', 'SHELL', 'TMPDIR', 'SSH_AUTH_SOCK', 'LANG', 'LC_ALL', 'LC_TEST'] as const) {
      assert.equal(env[key], inherited[key])
    }
    assert.equal(env.HOME, home)
    for (const key of ['PASEO_PRIVATE', 'OA_SESSION'] as const) assert.ok(env[key]?.length === 36 && env[key] !== inherited[key])
    assert.equal(env.CLAUDE_CONFIG_DIR, join(home, 'from-profile'))
    assert.equal(env.CODEX_HOME, join(home, 'code'))
    assert.equal(env.LOGIN_KEY?.length, 36)
    assert.equal(env.LOGIN_TOKEN?.length, 36)
    assert.equal(log.mock.callCount(), 0)
  })
}

for (const failure of ['missing', 'error', 'timeout', 'no environment']) {
  test(`login shell ${failure} falls back once without shell output in diagnostics`, async (t) => {
    const { account, home, inherited, login, log } = fixture(t)
    if (failure === 'missing') inherited.SHELL = join(home, 'missing')
    if (failure === 'timeout') {
      login('exec /bin/sleep 60')
      t.mock.timers.enable({ apis: ['setTimeout'] })
    } else login(`print -u2 -- "$SECRET_KEY"; print -r -- "$SERVICE_TOKEN"; exit ${failure === 'error' ? 1 : 0}`)
    const read = createEnvironmentReader(inherited, account)
    const scheduled = failure === 'timeout' ? t.mock.method(globalThis, 'setTimeout') : undefined
    const pending = read()
    if (failure === 'timeout') {
      assert.equal(scheduled!.mock.calls[0]!.arguments[1], 30_000)
      t.mock.timers.tick(29_999)
      await Promise.resolve()
      assert.equal(log.mock.callCount(), 0)
      t.mock.timers.tick(1)
    }
    const env = await pending
    assert.equal(env === await read(), true)
    assert.equal(log.mock.callCount(), 1)
    const output = JSON.stringify(log.mock.calls[0]!.arguments)
    for (const value of [home, inherited.SECRET_KEY, inherited.SERVICE_TOKEN]) assert.ok(!output.includes(value))
    assert.equal(env.HOME, home)
    assert.equal(env.PATH, inherited.PATH)
    assert.ok(env.SECRET_KEY === inherited.SECRET_KEY)
    assert.ok(env.SERVICE_TOKEN === inherited.SERVICE_TOKEN)
    assert.equal(Object.hasOwn(env, 'OA_DATA_ROOT'), false)
    assert.equal(Object.hasOwn(env, 'ELECTRON_RUN_AS_NODE'), false)
  })
}

test('the agent fallback contains precisely the system names, even with an empty marker', async (t) => {
  const { home, account, inherited, login, log } = fixture(t)
  login('exit 13')
  const env = await createEnvironmentReader({
    ...inherited, PASEO_AGENT_ID: '', OTHER: crypto.randomUUID(), [crypto.randomUUID()]: crypto.randomUUID(),
  }, account)()
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'LANG', 'LC_ALL', 'LC_TEST', 'LOGNAME', 'PATH', 'SHELL', 'SSH_AUTH_SOCK', 'TMPDIR', 'USER'])
  assert.equal(env.PATH, '/usr/bin:/bin:/usr/sbin:/sbin')
  assert.equal(env.HOME, home)
  assert.equal(log.mock.callCount(), 1)
})

test('profile overrides win except for the inherited home and the private data root', async (t) => {
  const { home, account, inherited, login, log } = fixture(t)
  login(`
    [[ -z $ELECTRON_RUN_AS_NODE && -z $PASEO_SUPERVISED && -z $OA_DATA_ROOT ]] || exit 7
    export SECRET_KEY=$(/usr/bin/uuidgen) SERVICE_TOKEN=$(/usr/bin/uuidgen)
    export PASEO_SUPERVISED=profile OA_DATA_ROOT=/ignored HOME=/ignored
  `)
  const { SHELL, ...withoutShell } = inherited
  const env = await createEnvironmentReader(withoutShell, account)()
  assert.equal(env.HOME, home)
  assert.equal(env.PASEO_SUPERVISED, 'profile')
  assert.equal(Object.hasOwn(env, 'OA_DATA_ROOT'), false)
  assert.ok(env.SECRET_KEY?.length === 36 && env.SECRET_KEY !== inherited.SECRET_KEY)
  assert.ok(env.SERVICE_TOKEN?.length === 36 && env.SERVICE_TOKEN !== inherited.SERVICE_TOKEN)
  assert.equal(log.mock.callCount(), 0)
})

for (const shell of ['zsh', 'bash', 'sh', 'ksh']) {
  test(`${shell} reads the inherited profile once in interactive login mode`, async (t) => {
    const { home, inherited, log } = fixture(t)
    const file = { zsh: '.zprofile', bash: '.bash_profile', sh: '.profile', ksh: '.profile' }[shell]!
    writeFileSync(join(home, file), `
      case $- in *i*) ;; *) exit 9;; esac
      echo run >> "$HOME/runs"
      export FROM_PROFILE=$(/usr/bin/uuidgen)
      export HOME="$HOME/changed"
    `, { mode: 0o600 })
    const account = t.mock.fn((): never => { throw new Error('unexpected account lookup') })
    const get = createEnvironmentReader({ ...inherited, SHELL: '/bin/' + shell }, account)
    const answers = await Promise.all(Array.from({ length: 64 }, get))
    assert.equal(new Set(answers).size, 1)
    assert.equal(answers[0]!.FROM_PROFILE?.length, 36)
    assert.equal(answers[0]!.HOME, home)
    assert.equal(readFileSync(join(home, 'runs'), 'utf8'), 'run\n')
    assert.equal(account.mock.callCount(), 0)
    assert.equal(log.mock.callCount(), 0)
  })
}

test('only absent HOME falls back to the account, and the account can select a non-default shell', async (t) => {
  const { account, inherited, log } = fixture(t)
  const { HOME, SHELL, ...missing } = inherited
  const env = await createEnvironmentReader(missing, account)()
  assert.equal(env.HOME, account().homedir)
  assert.equal(env.ACCOUNT_PROFILE, '1')
  writeFileSync(join(HOME, '.bash_profile'), 'export FROM_BASH=1\n', { mode: 0o600 })
  const fromBash = await createEnvironmentReader({ ...missing, HOME }, () => ({ ...account(), shell: '/bin/bash' }))()
  assert.equal(fromBash.HOME, HOME)
  assert.equal(fromBash.FROM_BASH, '1')
  assert.equal(log.mock.callCount(), 0)
})

test('a failed account lookup is cached once for all callers without exposing the failure', async (t) => {
  const { inherited, log } = fixture(t)
  const { HOME, ...missing } = inherited
  const account = t.mock.fn((): never => { throw new Error(inherited.SECRET_KEY) })
  const read = createEnvironmentReader(missing, account)
  const promises = Array.from({ length: 64 }, () => {
    try { return read() } catch { return assert.fail('account failure escaped the reader') }
  })
  assert.equal(new Set(promises).size, 1)
  const answers = await Promise.all(promises).catch(() => assert.fail('account failure rejected the shared result'))
  assert.equal(account.mock.callCount(), 1)
  assert.equal(log.mock.callCount(), 1)
  assert.equal(Object.isFrozen(answers[0]), true)
  assert.equal(Object.hasOwn(answers[0]!, 'HOME'), false)
  assert.ok(answers[0]!.SERVICE_TOKEN === inherited.SERVICE_TOKEN)
  assert.ok(!JSON.stringify(log.mock.calls[0]!.arguments).includes(inherited.SECRET_KEY))
})

function alive(pid: number) {
  try { return process.kill(pid, 0) } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
    return false
  }
}

function ownedSleep(t: TestContext, file: string) {
  const pid = Number(readFileSync(file, 'utf8').trim())
  assert.ok(Number.isSafeInteger(pid) && pid > 1)
  t.after(() => { if (alive(pid)) process.kill(pid, 'SIGKILL') })
  return pid
}

for (const mode of ['waiting', 'exited', 'success', 'escaped']) {
  test(`probe session cleanup: ${mode}`, { timeout: 5000 }, async (t) => {
    const { home, account, login, inherited, log } = fixture(t)
    const pidFile = join(home, 'child')
    const spawn = mode === 'escaped' ? `
      /usr/bin/perl -MPOSIX -e 'exit if fork; POSIX::setsid() >= 0 or die; open F, ">", "$ENV{HOME}/child" or die;
        print F $$; close F; exec "/bin/sleep", "60"' </dev/null >/dev/null 2>&1
    ` : `
      /bin/sleep 60 ${mode === 'exited' ? '>/dev/null 2>&1' : ''} &
      print $! > "$HOME/child"
    `
    login(`
      unsetopt HUP
      ${mode === 'escaped' ? `(${spawn.trim()}) &\nwhile [[ ! -s $HOME/child ]]; do :; done` : spawn}
      ${mode === 'success' ? 'export LOGIN_OK=yes' : mode === 'waiting' ? 'wait' : 'exit 23'}
    `)
    if (mode === 'waiting') t.mock.timers.enable({ apis: ['setTimeout'] })
    const pending = createEnvironmentReader(inherited, () => ({ ...account(), homedir: home }))()
    const started = performance.now()
    while (!existsSync(pidFile) || !readFileSync(pidFile, 'utf8').trim()) {
      assert.ok(performance.now() - started < 3000)
      await new Promise<void>(r => setImmediate(r))
    }
    const pid = ownedSleep(t, pidFile)
    if (mode === 'waiting') t.mock.timers.tick(30_000)
    const result = await pending
    assert.equal(log.mock.callCount(), mode === 'success' ? 0 : 1)
    assert.equal(result.LOGIN_OK, mode === 'success' ? 'yes' : undefined)
    assert.equal(alive(pid), mode === 'success' || mode === 'escaped')
  })
}
