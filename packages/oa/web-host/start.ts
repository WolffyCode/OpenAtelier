/** Start the OpenAtelier Web profile in the environment prepared by its launcher. */
import assert from 'node:assert/strict'
import { getDshRuntimeVersion, loadLayeredEnv, reportSkippedBundles } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'
import { parseDshArgs } from '../../../apps/cli/src/args.ts'
import { validateWebBundles, webProfile } from './profile.ts'

const invocation = parseDshArgs(process.argv.slice(2), getDshRuntimeVersion())
assert.ok(invocation.mode === 'profile' && invocation.profile === 'web' && !invocation.fromDefaultProfile)
assert.ok(process.env.DSH_HOME, 'Set DSH_HOME to the OpenAtelier Harness home')
const resolvedProfile = webProfile(process.env.DSH_HOME)
reportSkippedBundles('dsh', resolvedProfile.profile)
await runProfile({
  environment: loadLayeredEnv('dsh'),
  profile: 'web',
  resolvedProfile,
  validateBundles: validateWebBundles,
  patchFiles: invocation.patches,
  args: invocation.args,
})
