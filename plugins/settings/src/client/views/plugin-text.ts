import {
  formatMessage,
  isPluginRole,
  isPluginState,
  type ContributionKindName,
} from '@openatelier/sdk';
import { useText } from '@openatelier/ui';
import { messages } from '../../../i18n/messages.ts';
import {
  isRetryExhausted,
  type DetailAlert,
  type PluginReason,
  type ReloadBlock,
} from '../models/plugin-data.ts';
import type { PluginActionFailure } from '../models/plugins.ts';

type MessageKey = keyof ReturnType<typeof messages.pick>;

// 每条诊断怎么说；表里没有的码（更新的 host 记的）原样显示
const REASON_KEYS: Readonly<Record<string, MessageKey>> = {
  'apply-failed': 'reasonApplyFailed',
  'load-failed': 'reasonLoadFailed',
  'invalid-manifest': 'reasonInvalidManifest',
  'reserved-namespace': 'reasonReservedNamespace',
  'service-not-owned': 'reasonServiceNotOwned',
  'undeclared-component': 'reasonUndeclaredComponent',
  'api-too-new': 'reasonApiTooNew',
  'api-too-old': 'reasonApiTooOld',
  'format-too-new': 'reasonFormatTooNew',
  'format-too-old': 'reasonFormatTooOld',
  'waiting-for-service': 'reasonWaitingForService',
  'missing-service': 'reasonMissingService',
};

// 没成功的原因对用户怎么说；host 不让这样做（CONFLICT）在启用停用和重新加载上说的不是一回事
const FAILURE_KEYS = {
  offline: 'actionFailedOffline',
  'not-found': 'actionFailedNotFound',
  unknown: 'actionFailedUnknown',
} as const satisfies Partial<Record<PluginActionFailure['reason'], MessageKey>>;
const CONFLICT_KEYS = {
  toggle: 'toggleFailedConflict',
  reload: 'reloadFailedConflict',
} as const satisfies Record<PluginActionFailure['action'], MessageKey>;

// 重新加载灰着的原因，写在按钮旁边
const RELOAD_BLOCK_KEYS = {
  disabled: 'reloadBlockedDisabled',
  'safe-mode': 'reloadBlockedSafeMode',
  incompatible: 'reloadBlockedIncompatible',
  'not-installed': 'reloadBlockedNotInstalled',
} as const satisfies Record<ReloadBlock, MessageKey>;

const KIND_KEYS = {
  components: 'kindComponents',
  cardTypes: 'kindCardTypes',
  settingsTabs: 'kindSettingsTabs',
  overlays: 'kindOverlays',
  shortcuts: 'kindShortcuts',
  chatRenderers: 'kindChatRenderers',
  composerControls: 'kindComposerControls',
  themes: 'kindThemes',
} as const satisfies Record<ContributionKindName, MessageKey>;

const RAW_SEPARATOR = ' ';

function rawReasonOf(reason: PluginReason): string {
  const params = Object.entries(reason.params ?? {}).map(
    ([name, value]) => `${name}=${String(value)}`,
  );
  return [reason.code, ...params].join(RAW_SEPARATOR);
}

/** 详情顶上的提示一条条怎么说：写出原因，没记下原因的也说一句；不认识的诊断码原样显示。 */
export function useAlertLines(): (alert: DetailAlert) => readonly string[] {
  const text = useText(messages);
  const reasonText = (reason: PluginReason): string => {
    const key = REASON_KEYS[reason.code];
    return key === undefined ? rawReasonOf(reason) : formatMessage(text[key], reason.params ?? {});
  };
  // 没记下原因也说一句，不让提示只剩一行光秃秃的标题
  const reasonLines = (reasons: readonly PluginReason[]): readonly string[] =>
    reasons.length === 0 ? [text.alertNoReason] : reasons.map(reasonText);
  const failedLines = (reasons: readonly PluginReason[], failures: number): readonly string[] => [
    text.alertFailed,
    ...reasonLines(reasons),
    ...(failures > 0 ? [formatMessage(text.alertFailures, { count: failures })] : []),
    ...(isRetryExhausted(failures) ? [text.alertNoRetry] : []),
  ];
  return (alert) => {
    if (alert.kind === 'failed') {
      return failedLines(alert.reasons, alert.failures);
    }
    if (alert.kind === 'incompatible') {
      return [text.alertIncompatible, ...reasonLines(alert.reasons)];
    }
    if (alert.kind === 'waiting') {
      return [text.alertWaiting, ...reasonLines(alert.reasons)];
    }
    if (alert.kind === 'disabled') {
      return [text.alertDisabled];
    }
    if (alert.kind === 'safe-mode') {
      return [text.alertSafeMode];
    }
    return [formatMessage(text.alertUnknownState, { state: alert.state })];
  };
}

/** 插件的状态、角色、贡献种类、没成功的原因、重新加载灰着的原因在界面上怎么说；不认识的显示「未知（<值>）」。 */
export function usePluginText() {
  const text = useText(messages);
  const unknown = (value: string): string => formatMessage(text.unknownValue, { value });
  const stateLabels = {
    running: text.statusRunning,
    disabled: text.statusDisabled,
    incompatible: text.statusIncompatible,
    failed: text.statusFailed,
    waiting: text.statusWaiting,
    'safe-mode': text.statusSafeMode,
  } as const;
  const roleLabels = {
    system: text.roleSystem,
    builtin: text.roleBuiltin,
    'third-party': text.roleThirdParty,
  } as const;
  return {
    failureSentence: (failure: PluginActionFailure, name: string): string => {
      const reason =
        failure.reason === 'conflict'
          ? text[CONFLICT_KEYS[failure.action]]
          : text[FAILURE_KEYS[failure.reason]];
      return failure.action === 'reload'
        ? formatMessage(text.reloadFailed, { reason })
        : formatMessage(text.pluginActionFailed, { name, reason });
    },
    reloadBlockText: (block: ReloadBlock): string => text[RELOAD_BLOCK_KEYS[block]],
    stateLabel: (state: string): string =>
      isPluginState(state) ? stateLabels[state] : unknown(state),
    roleLabel: (role: string): string => (isPluginRole(role) ? roleLabels[role] : unknown(role)),
    kindLabel: (kind: ContributionKindName): string => text[KIND_KEYS[kind]],
  };
}
