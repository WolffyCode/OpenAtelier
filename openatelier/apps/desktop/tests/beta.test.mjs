import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { archiveName, describe, manifest, readNotes, sha256, verifyAssets, versionOf } from '../scripts/assets.mjs'
import { release, requireApproval } from '../scripts/release.mjs'

const version = '0.1.0'
const notes = '- 窗口和对话\n- 说明: "引号" # 正文'
const directory = folder => pathToFileURL(folder + '/')
const ref = 'refs/tags/oa-v3-beta-' + version
const approval = { user: { id: 32 }, state: 'approved', environments: [{ name: 'oa-v3-release' }] }

test('only canonical three-part v3 tags name a package', () => {
  assert.equal(versionOf(ref), version)
  for (const bad of ['refs/heads/oa-v3-beta-0.1.0', ref + '-beta', ref + '.1', ref + '0', ref + '/next', 'refs/tags/beta', 'refs/tags/app-v1.0.0-beta']) {
    assert.throws(() => versionOf(bad))
  }
})

test('the owner must approve this environment and a retry cannot reuse the first approval', () => {
  requireApproval([approval], '32', '7', '1')
  for (const reviews of [[], [{ ...approval, user: { id: 33 } }], [{ ...approval, environments: [{ name: 'publish' }] }],
    [{ ...approval, state: 'pending' }], [{ ...approval, state: 'rejected' }]]) {
    assert.throws(() => requireApproval(reviews, '32', '7', '1'))
  }
  assert.throws(() => requireApproval([approval], '', '7', '1'))
  assert.throws(() => requireApproval([approval], '32', '7', '2'))
  requireApproval([{ ...approval, comment: '7.2' }], '32', '7', '2')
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
    OA_V3_PUBLISH_ENABLED: 'true', GITHUB_REF: ref, OA_VERSION: version, GITHUB_REPOSITORY: 'WolffyCode/OpenAtelier',
    GITHUB_RUN_ATTEMPT: '1', GITHUB_RUN_ID: '7', GITHUB_EVENT_NAME: 'push', GITHUB_SHA: 'a'.repeat(40),
    OA_V3_REVIEWER_ID: '32', OA_ZIP_SHA256: assets.digest, GH_TOKEN: 'fixture',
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

test('the default switch, wrong version, missing review and corrupt bytes never reach releases', async t => {
  const { env, folder } = await fixture(t)
  let reviews = []
  const reads = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    reads.push([url, options.method])
    return Response.json(reviews)
  })
  for (const diff of [{ OA_V3_PUBLISH_ENABLED: undefined }, { OA_V3_PUBLISH_ENABLED: 'false' }, { OA_VERSION: '0.1.1' }]) {
    await assert.rejects(release(folder, { ...env, ...diff }, directory(folder)))
  }
  assert.equal(reads.length, 0)
  await assert.rejects(release(folder, env, directory(folder)))
  reviews = [approval]
  await assert.rejects(release(folder, { ...env, OA_ZIP_SHA256: 'bad' }, directory(folder)))
  assert.deepEqual(reads, Array(2).fill(['https://api.github.com/repos/WolffyCode/OpenAtelier/actions/runs/7/approvals', 'GET']))
})

function github(t, options = {}) {
  const tag = 'oa-v3-beta-' + version
  const state = { names: [], files: [], release: null, head: options.previous, yaml: options.previous && 'version: ' + options.previous }
  t.mock.method(globalThis, 'fetch', async (address, { method, body }) => {
    const url = new URL(address)
    const path = url.pathname.replace('/repos/WolffyCode/OpenAtelier/', '')
    const missing = () => new Response(null, { status: 404 })
    if (path === 'actions/runs/7/approvals') return Response.json([approval])
    if (path === 'git/ref/tags/' + tag) return Response.json({ object: { type: 'commit', sha: 'a'.repeat(40) } })
    if (path === 'git/ref/heads/oa-v3-beta-feed') return state.head ? Response.json({ object: { sha: 'b'.repeat(40) } }) : missing()
    if (path === 'contents') return Response.json([{ name: manifest, type: 'file' }])
    if (path === 'contents/' + manifest) return Response.json({ content: Buffer.from(state.yaml).toString('base64') })
    if (path === 'releases' && method === 'GET') return Response.json(state.release ? [state.release] : [])
    if (path === 'releases' && method === 'POST') {
      assert.equal(state.release, null)
      const expected = { tag_name: tag, target_commitish: 'a'.repeat(40), name: 'OpenAtelier v3 Beta 0.1.0 · macOS arm64',
        body: '## 0.1.0\n\n' + notes + '\n\nBuild: ' + 'a'.repeat(40), make_latest: 'false', prerelease: true, draft: true }
      assert.deepEqual(JSON.parse(body), expected)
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
      assert.deepEqual(JSON.parse(body).parents, options.previous ? ['b'.repeat(40)] : [])
      return Response.json({ sha: 'commit' })
    }
    if (path === 'git/refs' || path === 'git/refs/heads/oa-v3-beta-feed') {
      if (options.previous) {
        assert.equal(method, 'PATCH')
        assert.deepEqual(JSON.parse(body), { sha: 'commit', force: false })
      } else assert.deepEqual(JSON.parse(body), { sha: 'commit', ref: 'refs/heads/oa-v3-beta-feed' })
      if (options.conflict) return new Response(null, { status: 422 })
      state.head = version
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
  assert.match(state.yaml, /https:\/\/github.com\/WolffyCode\/OpenAtelier\/releases\/download\/oa-v3-beta-0\.1\.0\/OpenAtelier-v3-beta-0\.1\.0-mac-arm64.zip/)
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

for (const previous of ['0.1.0', '0.1.1']) {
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
  assert.equal(state.head, undefined)
})

test('notes must be present, readable as plain bullets and identical to the feed', async t => {
  const { folder, assets } = await fixture(t)
  assert.equal(readNotes(version, directory(folder)), notes)
  assert.equal(JSON.parse(assets.yaml.split('\n')[1].slice('releaseNotes: '.length)), notes)
  await assert.rejects(verifyAssets(folder, version, assets.digest, '- Changed'), /stable-mac.yml/)
  assert.throws(() => readNotes('0.1.1', directory(folder)))
  for (const text of ['', 'not a list', '- ']) {
    writeFileSync(join(folder, version + '.md'), text)
    assert.throws(() => readNotes(version, directory(folder)))
  }
})
