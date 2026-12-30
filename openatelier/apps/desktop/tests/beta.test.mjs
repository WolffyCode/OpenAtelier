import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { archiveName, betaVersion, describe, manifest, readNotes, sha256, verifyAssets, versionOf } from '../scripts/assets.mjs'
import { plan, release } from '../scripts/release.mjs'

const version = betaVersion()
const notes = '- 窗口和对话\n- 说明: "引号" # 正文'
const directory = folder => pathToFileURL(folder + '/')
const ref = 'refs/heads/beta'

test('only canonical three-part versions name a package', () => {
  assert.equal(versionOf(version), version)
  for (const bad of ['refs/heads/beta', '0.1.1-beta', '01.1.2', '1.02.3', '1.2.00', '1.2.3/next', 'refs/tags/oa-v3-beta-0.1.1']) {
    assert.throws(() => versionOf(bad))
  }
})

async function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'oa-release-'))
  t.after(() => rmSync(folder, { recursive: true, force: true }))
  writeFileSync(join(folder, archiveName(version)), 'fixture')
  writeFileSync(join(folder, version + '.md'), notes + '\n')
  const assets = await describe(folder, version, notes)
  writeFileSync(join(folder, manifest), assets.yaml)
  writeFileSync(join(folder, 'SHA256SUMS'), assets.checksums)
  const env = {
    GITHUB_REF_PROTECTED: 'true', GITHUB_REF: ref, OA_VERSION: version, GITHUB_REPOSITORY: 'WolffyCode/OpenAtelier',
    GITHUB_EVENT_NAME: 'push', GITHUB_SHA: 'a'.repeat(40),
    OA_ZIP_SHA256: assets.digest, GH_TOKEN: 'fixture',
  }
  return { env, folder, assets }
}

test('substituting any of the three files or the upstream digest stops publication', async t => {
  const { folder, assets } = await fixture(t)
  const verify = () => verifyAssets(folder, version, assets.digest, notes)
  await verify()
  await assert.rejects(verifyAssets(folder, version, 'a'.repeat(64), notes))
  for (const [name, value] of [[manifest, assets.yaml], ['SHA256SUMS', assets.checksums], [assets.name, 'fixture']]) {
    writeFileSync(join(folder, name), value + '!')
    await assert.rejects(verify())
    writeFileSync(join(folder, name), value)
  }
})

test('no writes on another branch, unprotected pushes, wrong version or corrupt bytes', async t => {
  const { env, folder } = await fixture(t)
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected network request') })
  for (const diff of [{ GITHUB_REF_PROTECTED: 'false' }, { GITHUB_REF: 'refs/tags/oa-v3-beta-0.1.1' },
    { GITHUB_REF: 'refs/heads/alpha' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' }, { GITHUB_REPOSITORY: 'other/repo' }]) {
    await assert.rejects(release(folder, { ...env, ...diff }, directory(folder)))
    await assert.rejects(plan({ ...env, ...diff }))
  }
  await assert.rejects(release(folder, { ...env, OA_VERSION: '0.0.0' }, directory(folder)))
  await assert.rejects(release(folder, { ...env, OA_ZIP_SHA256: 'bad' }, directory(folder)))
  assert.equal(fetch.mock.callCount(), 0)
})

function github(t, options = {}) {
  const tag = 'oa-v3-beta-' + version
  const state = { names: [], files: [], release: null, yaml: 'version: ' + (options.previous ?? '0.1.0') }
  t.mock.method(globalThis, 'fetch', async (address, { method, body }) => {
    const url = new URL(address)
    const path = url.pathname.replace('/repos/WolffyCode/OpenAtelier/', '')
    if (path === 'git/ref/heads/beta') return Response.json({ object: { type: 'commit', sha: options.branch ?? 'a'.repeat(40) } })
    if (path === 'git/ref/tags/' + tag) return Response.json({ object: { type: 'commit', sha: options.tag ?? 'a'.repeat(40) } })
    if (path === 'git/ref/heads/oa-v3-beta-feed') return Response.json({ object: { sha: 'b'.repeat(40) } })
    if (path === 'contents') return Response.json([{ name: manifest, type: 'file' }])
    if (path === 'contents/' + manifest) return Response.json({ content: Buffer.from(state.yaml).toString('base64') })
    if (path === 'releases' && method === 'GET') return Response.json(state.release ? [state.release] : [])
    if (path === 'releases' && method === 'POST') {
      assert.equal(state.release, null)
      const expected = { tag_name: tag, name: 'OpenAtelier v3 Beta ' + version + ' · macOS arm64',
        body: '## ' + version + '\n\n' + notes + '\n\nBuild: ' + 'a'.repeat(40), make_latest: 'false', prerelease: true, draft: true }
      assert.deepEqual(JSON.parse(body), expected)
      if (options.denied) return new Response(null, { status: 403 })
      state.release = { id: 1, ...expected }
      return Response.json(state.release)
    }
    if (path === 'releases/1/assets' && method === 'GET') return Response.json(state.files)
    if (path === 'releases/1/assets' && method === 'POST') {
      assert.equal(state.release.draft, true)
      assert.equal(url.hostname, 'uploads.github.com')
      const name = url.searchParams.get('name')
      state.names.push(name)
      const file = { name, state: 'uploaded', size: body.size, digest: options.corrupt ? 'bad' : 'sha256:' + sha256(new Uint8Array(await body.arrayBuffer())) }
      state.files.push(file)
      return Response.json(file)
    }
    if (path === 'releases/1' && method === 'PATCH') {
      assert.equal(state.release.draft, true)
      assert.deepEqual(state.names, [archiveName(version), manifest, 'SHA256SUMS'])
      assert.deepEqual(JSON.parse(body), { draft: false, prerelease: true, make_latest: 'false' })
      Object.assign(state.release, { draft: false, immutable: true, assets: state.files })
      return Response.json(state.release)
    }
    if (path === 'releases/tags/' + tag) return Response.json(state.release)
    if (path === 'git/trees') {
      assert.equal(state.release.immutable, true)
      const { tree } = JSON.parse(body)
      assert.equal(tree.length, 1)
      assert.equal(tree[0].path, manifest)
      state.next = tree[0].content
      return Response.json({ sha: 'tree' })
    }
    if (path === 'git/commits') {
      assert.deepEqual(JSON.parse(body).parents, ['b'.repeat(40)])
      return Response.json({ sha: 'commit' })
    }
    if (path === 'git/refs/heads/oa-v3-beta-feed') {
      assert.equal(method, 'PATCH')
      assert.deepEqual(JSON.parse(body), { sha: 'commit', force: false })
      if (options.conflict) return new Response(null, { status: 422 })
      state.yaml = state.next
      return Response.json({})
    }
    throw new Error('Unexpected request')
  })
  return state
}

test('only a complete and immutable prerelease advances the one-file public feed', async t => {
  const { env, folder, assets } = await fixture(t)
  const state = github(t)
  await release(folder, env, directory(folder))
  assert.equal(state.yaml, assets.yaml)
  assert.ok(state.yaml.includes('https://github.com/WolffyCode/OpenAtelier/releases/download/oa-v3-beta-' + version + '/' + archiveName(version)))
  assert.deepEqual(await plan(env), { version, publish: false })
})

for (const stale of ['branch', 'tag']) {
  test('a changed ' + stale + ' blocks signing and publication', async t => {
    const { env, folder } = await fixture(t)
    const state = github(t, { [stale]: 'c'.repeat(40) })
    await assert.rejects(plan(env))
    await assert.rejects(release(folder, env, directory(folder)))
    assert.equal(state.release, null)
  })
}

test('a draft creation denial leaves the original feed and signed bytes intact', async t => {
  const { env, folder, assets } = await fixture(t)
  const options = { denied: true }
  const state = github(t, options)
  assert.deepEqual(await plan(env), { version, publish: true })
  await assert.rejects(release(folder, env, directory(folder)), /403/)
  assert.equal(state.yaml, 'version: 0.1.0')
  assert.deepEqual(state.names, [])
  options.denied = false
  await release(folder, env, directory(folder))
  assert.equal(state.yaml, assets.yaml)
})

test('after a conflicting update, recheck the immutable attachments and resume without another upload', async t => {
  const { env, folder, assets } = await fixture(t)
  const options = { previous: '0.0.0', conflict: true }
  const state = github(t, options)
  await assert.rejects(release(folder, env, directory(folder)), /422/)
  assert.equal(state.yaml, 'version: 0.0.0')
  options.conflict = false
  await release(folder, env, directory(folder))
  assert.equal(state.yaml, assets.yaml)
  await release(folder, env, directory(folder))
  assert.equal(state.names.length, 3)
})

for (const previous of [version, '99999.0.0']) {
  test('refuse a different feed for the same or a newer release ' + previous, async t => {
    const { env, folder } = await fixture(t)
    const state = github(t, { previous })
    await assert.rejects(release(folder, env, directory(folder)), /same or newer/)
    assert.equal(state.release, null)
  })
}

test('a mismatched draft attachment cannot be changed or published, even on retry', async t => {
  const { env, folder } = await fixture(t)
  const state = github(t, { corrupt: true })
  for (let attempt = 0; attempt < 2; attempt++) await assert.rejects(release(folder, env, directory(folder)), /asset differs/)
  assert.equal(state.release.draft, true)
  assert.deepEqual(state.names, [archiveName(version)])
  assert.equal(state.yaml, 'version: 0.1.0')
})

test('notes must be present, readable as plain bullets and identical to the feed', async t => {
  const { folder, assets } = await fixture(t)
  assert.equal(readNotes(version, directory(folder)), notes)
  assert.equal(JSON.parse(assets.yaml.split('\n')[1].slice('releaseNotes: '.length)), notes)
  await assert.rejects(verifyAssets(folder, version, assets.digest, '- Changed'), /stable-mac.yml/)
  assert.throws(() => readNotes('0.0.0', directory(folder)))
  for (const text of ['', 'not a list', '- ']) {
    writeFileSync(join(folder, version + '.md'), text)
    assert.throws(() => readNotes(version, directory(folder)))
  }
})
