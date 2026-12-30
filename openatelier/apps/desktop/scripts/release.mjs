/** Publish only the signed artifact from this run. No package installation or build happens here. */
import { openAsBlob } from 'node:fs'
import { manifest, readNotes, sha256, verifyAssets, versionOf } from './assets.mjs'
import { repository, branch } from '../src/updates/electron-updater/address.mjs'

function number(value) {
  if (!/^[1-9]\d*$/.test(String(value))) throw new Error('Missing or invalid identifier')
  return String(value)
}

/** GitHub reports reviews per run, not per attempt. A retry needs an explicit fresh approval. */
export function requireApproval(reviews, reviewer, run, attempt) {
  const expected = number(reviewer)
  const marker = number(run) + '.' + number(attempt)
  const found = reviews.some(review => review.state === 'approved' && String(review.user?.id) === expected &&
    review.environments.some(environment => environment.name === 'oa-v3-release') &&
    (String(attempt) === '1' || review.comment?.trim() === marker))
  if (!found) throw new Error('Missing environment approval for ' + marker)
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
    if (!response.ok) throw new Error(`GitHub ${method} ${path} failed (${response.status})`)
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
  const ref = await request('git/ref/heads/' + branch, { optional: true })
  if (!ref) {
    if (version !== '0.1.0') throw new Error('Missing prior Beta feed')
    return { parents: [] }
  }
  const head = ref.object.sha
  if (!/^[a-f0-9]{40}$/.test(head)) throw new Error('Invalid feed revision')
  const entries = await request('contents?ref=' + head)
  if (entries.length !== 1 || entries[0].name !== manifest || entries[0].type !== 'file') throw new Error('Unexpected feed branch')
  const file = await request('contents/' + manifest + '?ref=' + head)
  const prior = Buffer.from(file.content, 'base64').toString('utf8')
  if (prior === yaml) return { current: true }
  const previous = versionOf('refs/tags/oa-v3-beta-' + /^version: (.+)$/m.exec(prior)?.[1])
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
  if (parents.length) {
    await request('git/refs/heads/' + branch, { method: 'PATCH', json: { sha: commit.sha, force: false } })
  } else {
    await request('git/refs', { method: 'POST', json: { ref: 'refs/heads/' + branch, sha: commit.sha } })
  }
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
  const ref = await request('git/ref/tags/' + tag)
  if (ref.object.type !== 'commit' || ref.object.sha !== commit) throw new Error('Tag differs from signed revision')
  const expected = [
    [assets.name, await openAsBlob(assets.zip, { type: 'application/zip' }), assets.digest],
    [manifest, new Blob([assets.yaml], { type: 'text/yaml' }), sha256(assets.yaml)],
    ['SHA256SUMS', new Blob([assets.checksums], { type: 'text/plain' }), sha256(assets.checksums)],
  ]
  const existing = await findRelease(request, tag)
  const release = existing ?? await request('releases', { method: 'POST', json: {
    tag_name: tag, target_commitish: commit, name, body, prerelease: true, draft: true, make_latest: 'false',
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
  if (release.draft) await request(endpoint, { method: 'PATCH', json: { draft: false, prerelease: true, make_latest: 'false' } })
  const published = await request('releases/tags/' + tag)
  checkMetadata(published)
  if (published.id !== release.id || published.draft || !published.immutable || published.assets.length !== expected.length) {
    throw new Error('Missing immutable release')
  }
  for (const [name, file, digest] of expected) checkAsset(published.assets.find(item => item.name === name), name, file.size, digest)
  if (!feed.current) await advanceFeed(request, version, assets.yaml, feed.parents)
}

export async function release(folder, env, notesDirectory) {
  if (env.OA_V3_PUBLISH_ENABLED !== 'true') throw new Error('Publishing is disabled')
  const version = versionOf(env.GITHUB_REF)
  if (env.OA_VERSION !== version || env.GITHUB_REPOSITORY !== repository || env.GITHUB_EVENT_NAME !== 'push' ||
      !/^[a-f0-9]{40}$/.test(env.GITHUB_SHA)) throw new Error('Unexpected release source')
  const request = client(env.GH_TOKEN)
  const reviews = await request('actions/runs/' + number(env.GITHUB_RUN_ID) + '/approvals')
  requireApproval(reviews, env.OA_V3_REVIEWER_ID, env.GITHUB_RUN_ID, env.GITHUB_RUN_ATTEMPT)
  const notes = readNotes(version, notesDirectory)
  const assets = await verifyAssets(folder, version, env.OA_ZIP_SHA256, notes)
  await publish(request, env.GITHUB_SHA, version, assets, notes)
}

if (import.meta.main) await release(process.argv[2], process.env)
