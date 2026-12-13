import type { PluginDiagnosticInfo } from '@openatelier/protocol';
import { defineMessages, formatMessage } from '@openatelier/sdk';
import { useCallback } from 'react';
import { useText } from './i18n.tsx';

/*
 * 诊断码一码一句（需求 0283，原在设置「插件」页签的文案里）：键就是 sdk 的 PLUGIN_DIAGNOSTIC_CODES 里的码，码表新加的码这里要跟着加
 * （diagnostic-text.test.ts 扫一遍码表）；插件提示码同一张表。参数用 `{名字}` 填。设置、安全模式页、组件占位都从这里拿，只此一份。
 */
export const diagnosticMessages = defineMessages({
  'zh-CN': {
    'invalid-manifest': '清单写错了：{field} {message}',
    'api-too-new': '要插件接口第 {required} 级，这个软件是第 {available} 级：要先更新软件',
    'api-too-old': '插件按第 {built} 级打的，软件只认第 {minimum} 级起：要更新插件',
    'load-failed': '代码加载失败：{message}',
    'apply-failed': '启动时出错：{message}',
    'undeclared-component': '登记了清单里没声明的组件 {type}，被拒了',
    'crashed-during-trial': '上次软件崩在 {version} 试用中',
    'files-tampered': '版本目录里的文件被改过（{reason} {file}），没加载',
    'bad-signature': '签名文件不对，没加载',
    'bad-package': '包坏了（{reason} {file}）',
    'package-mismatch': '包跟总清单对不上（{field}）',
    impostor: '冒用官方 id：openatelier. 开头却没有我们的签名',
    'system-not-trusted': '冒充系统插件：系统插件只能从插件市场装',
    'app-too-old': '要先把软件更新到 {minApp} 以上',
    'no-package-for-platform': '这一版没有给这台机器（{platform}）的包',
    'missing-system-plugin': '要先装、先更新系统插件 {id} 到 {minVersion}',
    'service-missing': '要的服务 {service}（第 {wanted} 版）装好以后没人提供',
    'service-not-allowed': '服务 {service} 不给{kind}插件用',
    'service-too-old': '服务 {service} 要第 {wanted} 版，现在是 {provided}',
    'extension-point-missing': '要插的口子 {point} 没人开',
    'extension-point-too-old': '口子 {point} 要第 {wanted} 版，现在是 {provided}',
    'dependency-upward': '硬依赖往上指：用了更高一层的服务 {service}',
    'version-conflict': '插件仓里已经有 {version}，内容不一样',
    'already-installed': '跟在用的一模一样，没什么可导入的',
    fallback: '{name} {bad} 起不来，已经换回上一个版本 {version}：{cause}',
    'fallback-bundled': '{name} {bad} 起不来，已经换回软件自带的 {version}：{cause}',
    'fallback-none': '{name} {bad} 起不来，没有能换的版本，这次没用上：{cause}',
    'disabled-by-problem': '{name} {version} 有问题，已停用：{cause}',
    damaged: '{name} {version}：{cause}',
    withdrawn: '{name} {version} 已撤回：{reason}',
    removed: '{name} 已不再提供，已移除',
    'bundled-applied': '软件带来了 {name} {version}，已经换上',
    'store-reset':
      '插件记录读不出，已经从头重来：之前装的插件移进了废纸篓，系统插件换成了软件自带的那份；自己装的插件要重新装',
    uninstalled: '卸载了「{name}」：版本进了废纸篓；要装回来，去「插件市场」找它',
    'partial-install': '{installed} 已装上，{failed} 没装上：{cause}',
    'pending-trash': '有 {count} 个文件夹没能移进废纸篓，下次启动再试',
    'app-updating': '软件正在更新，插件的操作等它完成',
    'operation-failed': '没做完：{cause}',
    'import-rejected': '导入的包没核过：{cause}',
    'start-timeout': '{seconds} 秒内没起好',
    'undeclared-service': '提供了清单里没声明的服务 {service}',
    'extension-rejected': '往口子 {point} 里插的 {entry} 没登记上：{reason}',
  },
  en: {
    'invalid-manifest': 'The manifest is wrong: {field} {message}',
    'api-too-new': 'Needs plugin API level {required}; this app has {available}: update the app',
    'api-too-old': 'Built for level {built}; the app needs {minimum} or later: update the plugin',
    'load-failed': 'Its code failed to load: {message}',
    'apply-failed': 'It failed while starting: {message}',
    'undeclared-component': 'Registered component {type} not in the manifest; rejected',
    'crashed-during-trial': 'The app crashed while {version} was on trial',
    'files-tampered': 'Files in the version folder were changed ({reason} {file}); not loaded',
    'bad-signature': 'The signature file is wrong; not loaded',
    'bad-package': 'The package is broken ({reason} {file})',
    'package-mismatch': 'The package doesn’t match the index ({field})',
    impostor: 'Uses an official ID without our signature',
    'system-not-trusted':
      'Pretends to be a system plugin; system plugins only come from the Marketplace',
    'app-too-old': 'Update the app to {minApp} or later first',
    'no-package-for-platform': 'This version has no package for this machine ({platform})',
    'missing-system-plugin': 'Install or update system plugin {id} to {minVersion} first',
    'service-missing': 'Needed service {service} (version {wanted}) has no provider',
    'service-not-allowed': 'Service {service} isn’t available to {kind} plugins',
    'service-too-old': 'Service {service} needs version {wanted}; it is {provided}',
    'extension-point-missing': 'Extension point {point} isn’t open',
    'extension-point-too-old': 'Extension point {point} needs version {wanted}; it is {provided}',
    'dependency-upward': 'Hard dependency points up a layer: service {service}',
    'version-conflict': 'Version {version} is already stored with different content',
    'already-installed': 'Identical to the version in use; nothing to import',
    fallback:
      '{name} {bad} failed to start; switched back to the previous version {version}: {cause}',
    'fallback-bundled':
      '{name} {bad} failed to start; switched back to the version that came with the app, {version}: {cause}',
    'fallback-none': '{name} {bad} failed to start and there is no other version to use: {cause}',
    'disabled-by-problem': '{name} {version} has a problem and was disabled: {cause}',
    damaged: '{name} {version}: {cause}',
    withdrawn: '{name} {version} was withdrawn: {reason}',
    removed: '{name} is no longer offered and was removed',
    'bundled-applied': 'The app brought {name} {version}, now in use',
    'store-reset':
      'The plugin records couldn’t be read, so they were started over: installed plugins went to the Trash and system plugins now use the copies bundled with the app; reinstall the plugins you added yourself',
    uninstalled:
      'Uninstalled “{name}”: its versions went to the Trash; find it in the Marketplace to install it again',
    'partial-install': '{installed} installed, {failed} not: {cause}',
    'pending-trash': '{count} folders couldn’t be moved to the Trash; trying again next start',
    'app-updating': 'The app is updating; plugin changes wait until it’s done',
    'operation-failed': 'Not finished: {cause}',
    'import-rejected': 'The imported package failed verification: {cause}',
    'start-timeout': 'Didn’t start within {seconds} s',
    'undeclared-service': 'Provided service {service} not in the manifest',
    'extension-rejected': 'Entry {entry} for {point} wasn’t registered: {reason}',
  },
});

type Params = Readonly<Record<string, string | number>>;
type DiagnosticTexts = Readonly<Record<string, string>>;

// 还没填上的 `{参数}` 连同前面引出它的冒号一起去掉：host 报的诊断不一定带齐文案要的参数
const LEFT_PLACEHOLDER = /[：:]?\s*\{\w+\}/gu;

/** 按参数填文案；没给的参数连同前面的冒号去掉，不留 `{名字}`。 */
export function fillMessage(template: string, params: Params): string {
  return formatMessage(template, params).replaceAll(LEFT_PLACEHOLDER, '');
}

/**
 * 一条诊断写成一句话：码表里有的按文案填参数；认不出的（host 报了更新的码）原样写码和参数。`cause` 也是一个码，带着其余的参数再查一次。
 * `texts` 是 {@link diagnosticMessages} 某一种语言的那一份。
 */
export function diagnosticTextOf(
  texts: DiagnosticTexts,
  info: PluginDiagnosticInfo,
  extra: Params = {},
): string {
  const params = { ...info.params, ...extra };
  const template = Object.hasOwn(texts, info.code) ? texts[info.code] : undefined;
  if (template === undefined) {
    const shown = Object.entries(params)
      .map(([key, value]) => `${key}=${String(value)}`)
      .join(' ');
    return shown === '' ? info.code : `${info.code}（${shown}）`;
  }
  const { cause, ...rest } = params;
  // 不再带 cause 往下查，免得自己套自己
  const causeText =
    typeof cause === 'string' ? diagnosticTextOf(texts, { code: cause, params: rest }) : undefined;
  return fillMessage(template, causeText === undefined ? params : { ...params, cause: causeText });
}

/** 按现在的语言把诊断写成一句话。 */
export function useDiagnosticText(): (info: PluginDiagnosticInfo, extra?: Params) => string {
  const texts: DiagnosticTexts = useText(diagnosticMessages);
  return useCallback((info, extra) => diagnosticTextOf(texts, info, extra), [texts]);
}
