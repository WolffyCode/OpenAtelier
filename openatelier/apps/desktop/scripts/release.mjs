/** Publish only the signed artifact from this run. No package installation or build happens here. */
import { appendFileSync, openAsBlob } from 'node:fs'
import { betaVersion, manifest, readNotes, requireBetaPush, sha256, verifyAssets, versionOf } from './assets.mjs'
import { repository, branch } from '../src/updates/electron-updater/address.mjs'

function number(value) {
  if (!/^[1-9]\d*$/.test(String(value))) throw new Error('Missing or invalid identifier')
  return String(value)
}

function client(token) {
  if (!token) throw new Error('Missing release token')
  return async function request(path, { method = 'GET', json, file, optional = false } = {}) {
    const host = file ? 'uploads.github.com' : 'api.github.com'
    const headers = { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token }
    if (file) headers['Content-Type'] = file.type
    if (json) headers['Content-Type'] = 'application/json'
    const response = await fetch(`https://${host}/repos/${repository}/${path}`, {
      method, headers, body: file ?? JSON.stringify(json), redirect: 'error', signal: AbortSignal.timeout(600_000),
    })
    if (optional && response.status === 404) return undefined
    if (!response.ok) {
      const requestId = response.headers.get('x-github-request-id') ?? 'unknown'
      const permissions = response.headers.get('x-accepted-github-permissions') ?? 'unspecified'
      throw new Error(`GitHub ${method} ${path} failed (${response.status}), request ${requestId}, required permissions ${permissions}`)
    }
    return response.json()
  }
}

function checkAsset(asset, name, size, digest) {
  if (!asset || asset.name !== name || asset.state !== 'uploaded' || asset.size !== size || asset.digest !== 'sha256:' + digest) {
    throw new Error('GitHub asset differs from the verified file: ' + name)
  }
}

function newer(a, b) {
  const right = b.split('.').map(Number)
  const first = a.split('.').map(Number).findIndex((part, i) => part !== right[i])
  return first >= 0 && Number(a.split('.')[first]) > right[first]
}

// A feed commit contains just one file. Its only parent is the previous feed revision.
async function readFeed(request, version, yaml) {
  const ref = await request('git/ref/heads/' + branch)
  const head = ref.object.sha
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Invalid feed revision')
  const entries = await request('contents?ref=' + head)
  if (entries.length !== 1 || entries[0].name !== manifest || entries[0].type !== 'file') throw new Error('Unexpected feed branch')
  const file = await request('contents/' + manifest + '?ref=' + head)
  const prior = Buffer.from(file.content, 'base64').toString('utf8')
  const previous = versionOf(/^version: (.+)$/m.exec(prior)?.[1])
  if (prior === yaml || (yaml === undefined && previous === version)) return { current: true }
  if (!newer(version, previous)) throw new Error('Refusing to replace the same or newer version')
  return { parents: [head] }
}

async function advanceFeed(request, version, yaml, parents) {
  const tree = await request('git/trees', { method: 'POST', json: {
    tree: [{ path: manifest, mode: '100644', type: 'blob', content: yaml }],
  } })
  const commit = await request('git/commits', { method: 'POST', json: {
    message: 'Publish OpenAtelier v3 Beta ' + version, tree: tree.sha, parents,
  } })
  await request('git/refs/heads/' + branch, { method: 'PATCH', json: { sha: commit.sha, force: false } })
  if (!(await readFeed(request, version, yaml)).current) throw new Error('Published feed differs')
}

// Authenticated release listings include drafts. Never publish an unrelated draft or replace an existing asset.
async function findRelease(request, tag) {
  for (let page = 1; ; page++) {
    const batch = await request('releases?per_page=100&page=' + page)
    const existing = batch.find(item => item.tag_name === tag)
    if (existing || batch.length < 100) return existing
  }
}

async function publish(request, commit, version, assets, notes) {
  const tag = 'oa-v3-beta-' + version
  const name = 'OpenAtelier v3 Beta ' + version + ' · macOS arm64'
  const body = '## ' + version + '\n\n' + notes + '\n\nBuild: ' + commit
  const feed = await readFeed(request, version, assets.yaml)
  await checkRevision(request, tag, commit)
  const expected = [
    [assets.name, await openAsBlob(assets.zip, { type: 'application/zip' }), assets.digest],
    [manifest, new Blob([assets.yaml], { type: 'text/yaml' }), sha256(assets.yaml)],
    ['SHA256SUMS', new Blob([assets.checksums], { type: 'text/plain' }), sha256(assets.checksums)],
  ]
  const existing = await findRelease(request, tag)
  const release = existing ?? await request('releases', { method: 'POST', json: {
    tag_name: tag, name, body, prerelease: true, draft: true, make_latest: 'false',
  } })
  function checkMetadata(item) {
    if (item.tag_name !== tag || item.name !== name || item.body?.replaceAll('\r\n', '\n') !== body || !item.prerelease) {
      throw new Error('Unexpected Beta release')
    }
  }
  checkMetadata(release)
  const endpoint = 'releases/' + number(release.id)
  const files = await request(endpoint + '/assets?per_page=100')
  if (files.some(file => !expected.some(([name]) => name === file.name))) throw new Error('Unexpected attachment')
  for (const [name, file, digest] of expected) {
    let remote = files.find(item => item.name === name)
    if (!remote && release.draft) {
      remote = await request(endpoint + '/assets?name=' + encodeURIComponent(name), { method: 'POST', file })
    }
    checkAsset(remote, name, file.size, digest)
  }
  if (release.draft) await checkRevision(request, tag, commit)
  if (release.draft) await request(endpoint, { method: 'PATCH', json: { draft: false, prerelease: true, make_latest: 'false' } })
  const published = await request('releases/tags/' + tag)
  checkMetadata(published)
  if (published.id !== release.id || published.draft || !published.immutable || published.assets.length !== expected.length) {
    throw new Error('Missing immutable release')
  }
  for (const [name, file, digest] of expected) checkAsset(published.assets.find(item => item.name === name), name, file.size, digest)
  if (!feed.current) await advanceFeed(request, version, assets.yaml, feed.parents)
}

async function checkRevision(request, tag, commit) {
  const head = await request('git/ref/heads/beta')
  if (head.object.sha !== commit) throw new Error('Superseded Beta push')
  const ref = await request('git/ref/tags/' + tag)
  if (ref.object.type !== 'commit' || ref.object.sha !== commit) throw new Error('Tag differs from signed revision')
}

/** Skip an already published version before allocating a signing runner. */
export async function plan(env) {
  requireBetaPush(env)
  const version = betaVersion()
  readNotes(version)
  const request = client(env.GH_TOKEN)
  const feed = await readFeed(request, version)
  const tag = 'oa-v3-beta-' + version
  if (feed.current) {
    const published = await request('releases/tags/' + tag)
    if (!published.immutable || published.draft || !published.prerelease || published.tag_name !== tag) {
      throw new Error('Expected the immutable release for the active feed')
    }
    return { version, publish: false }
  }
  await checkRevision(request, tag, env.GITHUB_SHA)
  return { version, publish: true }
}

export async function release(folder, env, notesDirectory) {
  requireBetaPush(env)
  const version = betaVersion()
  if (env.OA_VERSION !== version) throw new Error('Unexpected release version')
  const notes = readNotes(version, notesDirectory)
  const assets = await verifyAssets(folder, version, env.OA_ZIP_SHA256, notes)
  await publish(client(env.GH_TOKEN), env.GITHUB_SHA, version, assets, notes)
}

if (import.meta.main) {
  if (process.argv[2] === '--plan') {
    const { version, publish } = await plan(process.env)
    appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\npublish=${publish}\n`)
  } else await release(process.argv[2], process.env)
}
