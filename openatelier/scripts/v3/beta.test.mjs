/** Run with the installed v3 workspace as cwd. No dependency outside its lock is needed. */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'

const yaml = createRequire(resolve('package.json'))('yaml')
const text = readFileSync(new URL('../../../.github/workflows/oa-v3-beta.yml', import.meta.url), 'utf8')
const workflow = yaml.parse(text)
const { plan, baseline, package: build, release } = workflow.jobs

test('only a protected beta push may sign and publish', () => {
  assert.deepEqual(workflow.on, { push: { branches: ['beta'] } })
  assert.deepEqual(workflow.permissions, {})
  assert.deepEqual(Object.keys(workflow.jobs), ['plan', 'baseline', 'package', 'release', 'verify'])
  assert.equal(build.environment, 'publish')
  assert.equal(build.steps.find(step => step.id === 'upload').with['retention-days'], 7)
  assert.deepEqual(build.permissions, { contents: 'read' })
  assert.match(plan.if, /github.ref_protected/)
  assert.match(plan.if, /github.repository == 'WolffyCode\/OpenAtelier'/)
  assert.deepEqual(plan.permissions, { contents: 'read' })
  assert.deepEqual(release.needs, ['plan', 'baseline', 'package'])
  assert.equal(release.environment, undefined)
  assert.equal(build.needs, 'plan')
  assert.match(build.if, /needs.plan.outputs.publish == 'true'/)
  assert.equal(baseline.environment, undefined)
  assert.deepEqual(baseline.permissions, { contents: 'read' })
  assert.ok(baseline.steps.some(step => step.run?.endsWith('public.mjs --baseline')))
  assert.match(release.if, /needs.baseline.result == 'success'/)
  assert.match(release.if, /needs.package.result == 'success'/)
  assert.deepEqual(release.permissions, { contents: 'write' })
  assert.equal(workflow.concurrency['cancel-in-progress'], false)
  assert.doesNotMatch(text, /\bOA_PUBLISH_ENABLED\b/)
  const product = JSON.parse(readFileSync(new URL('../../apps/desktop/product.json', import.meta.url), 'utf8'))
  assert.equal(product.identifier, 'com.wolffycode.openatelier.v3.beta')
  assert.equal(product.productName, 'OpenAtelier v3 Beta')
  assert.equal(product.channel, 'beta')
  assert.equal(product.certificateSha1, 'CD5FE12AB3E08F2B0ED2B26D4A6350E7DDFD04FB')
})

test('only signing sees the two certificate inputs, every action is immutable', () => {
  const sign = build.steps.find(step => step.run?.includes('/sign.mjs'))
  assert.equal(sign.env.OA_MAC_SIGNING_P12, '${{ secrets.OA_MAC_SIGNING_P12 }}')
  assert.equal(sign.env.OA_MAC_SIGNING_P12_PASSWORD, '${{ secrets.OA_MAC_SIGNING_P12_PASSWORD }}')
  assert.equal(text.match(/secrets\./g)?.length, 2)
  assert.doesNotMatch(JSON.stringify(build), /actions\/cache|--test-certificate|GH_TOKEN/)
  for (const step of Object.values(workflow.jobs).flatMap(job => job.steps)) {
    if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/)
    if (step.uses?.startsWith('actions/checkout@')) assert.equal(step.with['persist-credentials'], false)
  }
})

test('publication reads the exact artifact and checksum without rebuilding', () => {
  const download = release.steps.find(step => step.uses?.startsWith('actions/download-artifact@'))
  assert.equal(download.with['artifact-ids'], '${{ needs.package.outputs.artifact }}')
  const commands = release.steps.filter(step => step.run)
  assert.equal(commands.length, 1)
  assert.equal(commands[0].run, 'node openatelier/apps/desktop/scripts/release.mjs "$RUNNER_TEMP/signed"')
  assert.equal(commands[0].env.OA_ZIP_SHA256, '${{ needs.package.outputs.sha256 }}')
  assert.equal(commands[0].env.OA_VERSION, '${{ needs.package.outputs.version }}')
})

test('verification runs after publication on a clean Mac without signing or release permissions', () => {
  const verify = workflow.jobs.verify
  assert.deepEqual(verify.needs, ['package', 'release'])
  assert.equal(verify['runs-on'], 'macos-15')
  assert.equal(verify.environment, undefined)
  assert.deepEqual(verify.permissions, { contents: 'read' })
  assert.doesNotMatch(JSON.stringify(verify), /secrets|GH_TOKEN|sign\.mjs|pack\.mjs|release\.mjs/)
  const check = verify.steps.find(step => step.run?.includes('update-drill/public.mjs'))
  assert.equal(check.env.OA_ZIP_SHA256, '${{ needs.package.outputs.sha256 }}')
})
