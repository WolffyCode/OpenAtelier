import { globSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'
import { expect, it } from 'vitest'

it('classifies every shipped product-name key before applying deployment rules', () => {
  const client = resolve(import.meta.dirname, '../../../client')
  const actual = new Set<string>()
  const abbreviations = new Set<string>()
  for (const file of globSync('*/src/**/{locale.ts,locales.ts,*-locales.ts,locales/**/*.ts}', { cwd: client })) {
    const text = readFileSync(join(client, file), 'utf8')
    if (!/DeepSeek Harness|\bDSH\b/u.test(text)) continue
    function visit(node: ts.Node): void {
      if (ts.isStringLiteralLike(node) && /DeepSeek Harness|\bDSH\b/u.test(node.text)) {
        const property = ts.findAncestor(node, ts.isPropertyAssignment)
        if (!property) throw new Error(`Unclassified copy in ${file}: ${node.getText()}`)
        const key = `${file.split(/[\\/]/)[0]}.${property.name.getText().replaceAll(/['"]/g, '')}`
        if (node.text.includes('DeepSeek Harness')) actual.add(key)
        if (/\bDSH\b/u.test(node.text)) abbreviations.add(key)
      }
      ts.forEachChild(node, visit)
    }
    visit(ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true))
  }
  const replace = ['remote-connection.addressDescription', 'ui-plugin-manager.installGuideSafety', 'ui-sidebar-documentpreview.unavailable']
  const rewrite = ['ui-settings-models.welcomeBody']
  const disabled = [
    'backToHarness', 'onboardingBrand', 'onboardingCreditDescription', 'onboardingIntroduction', 'onboardingNoCreditDescription',
    'onboardingProcessDescription', 'quotaDescription', 'settingsSignedOutDescription', 'settingsSignedOutTitle',
  ].map(key => `ui-settings-account.${key}`)
  expect(actual).toEqual(new Set([...replace, ...rewrite, ...disabled]))
  const product = [
    'locale.brand.localBuild', 'ui-action-cards.settings.description',
    'ui-agent-preset.sectionIntro', 'ui-agent-preset.presetCordisDescription',
    'ui-agent-preset.guideStandardExplanation', 'ui-agent-preset.guideCordisExplanation',
    'ui-chat.message.failure.interrupted',
    'ui-conversation.error.sessionInUse', 'ui-model-selection.error.sessionInUse',
    'ui-creation-recommendations.restart-required', 'ui-plugin-recommendations.restart-required',
    'ui-plugin-manager.restartNotice', 'ui-plugin-manager.installDoneRestart', 'ui-plugin-manager.updateLostDetail',
    'ui-plugin-manager.installBundledTitle', 'ui-plugin-manager.installProblemShipped',
    'ui-plugin-market.statusProvided', 'ui-sidebar-browser.error.application-origin',
  ]
  const pluginProtocol = [
    'ui-agent-preset.createPluginDescription', 'ui-agent-preset.guideCordisUsage',
    'ui-schedule.recommend.pluginCompat.description', 'ui-schedule.recommend.pluginCompat.prompt',
    'ui-entry-customization.createPrompt.sidebar',
    'ui-entry-customization.createPrompt.conversation', 'ui-entry-customization.createPrompt.rightbar',
    'ui-plugin-recommendations.version-error', 'ui-plugin-market.incompatible',
    'ui-plugin-market.noCompatibleVersion', 'ui-plugin-market.exempted',
    ...[
      'restartReasonPackageMoved', 'restartReasonHostModule', 'restartReasonModuleComparison', 'installUpgradeNotice',
      'sourceTargetSpec', 'sourceTargetVersion', 'versionsBlocked', 'versionsBlockedDetail', 'reasonIncompatibleVersion',
      'reasonIncompatibleVersionUnnamed', 'reasonIncompatibleInstall', 'reasonIncompatibleInstalled',
    ].map(key => `ui-plugin-manager.${key}`),
  ]
  expect(abbreviations).toEqual(new Set([...product, ...pluginProtocol]))
})
