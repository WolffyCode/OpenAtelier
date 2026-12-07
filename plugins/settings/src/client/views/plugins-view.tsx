import { formatMessage, type ModelHandleOf, type ReleaseChannel } from '@openatelier/sdk';
import {
  hasIcon,
  Icon,
  joinClassNames,
  SettingsList,
  SettingsNotice,
  SettingsPane,
  SettingsTitle,
  Switch,
  useDisplayText,
  useIsOpenNext,
  useModelState,
  useText,
  VersionTag,
  type ViewProps,
} from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from '../../../i18n/messages.ts';
import type { PluginRow } from '../models/plugin-data.ts';
import {
  PLUGIN_DETAIL_KIND,
  type PluginActionFailure,
  type pluginsListModel,
} from '../models/plugins.ts';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type ListHandle = ModelHandleOf<typeof pluginsListModel>;

const PLAIN_BUTTON = 'button';
const FALLBACK_ICON = 'puzzle';
const ROW_ICON_SIZE = 16;
const HERO_ICON_SIZE = 22;

/** 一个插件的图标：清单里写的；没写、或者图标表里没有，用拼图。 */
export function PluginIcon(props: {
  readonly icon: string | undefined;
  readonly isLarge?: boolean;
}) {
  const name = props.icon !== undefined && hasIcon(props.icon) ? props.icon : FALLBACK_ICON;
  const size = props.isLarge === true ? HERO_ICON_SIZE : ROW_ICON_SIZE;
  return (
    <span className={props.isLarge === true ? styles.heroIcon : styles.icon}>
      <Icon name={name} size={size} />
    </span>
  );
}

// 状态的颜色：运行中是强调色，没起、不认识的是灰，出错是红，要注意的是橙
const STATE_TONES: Readonly<Record<string, string | undefined>> = {
  running: styles.ok,
  disabled: styles.off,
  failed: styles.bad,
  incompatible: styles.warn,
  waiting: styles.warn,
  'safe-mode': styles.warn,
};

// 状态是 host 报来的任意字符串：只认表里自己写的，`constructor` 这类原型上的名字不算，按灰的画
function toneOf(state: string): string | undefined {
  return Object.hasOwn(STATE_TONES, state) ? (STATE_TONES[state] ?? styles.off) : styles.off;
}

/** 一个状态用字写出来，颜色跟着状态。 */
export function StateText(props: { readonly state: string }): ReactNode {
  const { stateLabel } = usePluginText();
  return (
    <span className={joinClassNames(styles.state, toneOf(props.state))}>
      {stateLabel(props.state)}
    </span>
  );
}

/** 启用、停用、重新加载没成功时的原因；成功了不画。 */
export function ActionFailureNotice(props: {
  readonly failure: PluginActionFailure | null;
}): ReactNode {
  const text = useText(messages);
  const display = useDisplayText();
  const { failureText } = usePluginText();
  const { failure } = props;
  if (failure === null) {
    return null;
  }
  const sentence = formatMessage(text.pluginActionFailed, {
    name: display(failure.name),
    reason: failureText(failure.reason),
  });
  return <SettingsNotice text={sentence} />;
}

function PluginRowItem(props: {
  readonly row: PluginRow;
  readonly appChannel: ReleaseChannel;
  readonly model: ListHandle;
}): ReactNode {
  const { row, appChannel, model } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const { roleLabel } = usePluginText();
  const isOpenNext = useIsOpenNext();
  const name = display(row.name);
  return (
    <div className={styles.row}>
      <button
        type={PLAIN_BUTTON}
        className={styles.rowMain}
        aria-current={isOpenNext(PLUGIN_DETAIL_KIND, { id: row.id })}
        data-select-on-arrow
        onClick={() => void model.dispatch('open', { id: row.id })}
      >
        <PluginIcon icon={row.icon} />
        <span className={styles.rowText}>
          <span className={styles.name}>{name}</span>
          <span className={styles.meta}>
            <VersionTag version={row.version} appChannel={appChannel} />
            <span>{roleLabel(row.role)}</span>
          </span>
        </span>
      </button>
      <span className={styles.side}>
        <StateText state={row.state} />
        {row.isLocked ? (
          <span className={styles.lock} title={text.pluginLockedHint}>
            {text.pluginLocked}
          </span>
        ) : (
          <Switch
            label={formatMessage(text.pluginSwitch, { name })}
            isOn={row.isOn}
            isDisabled={!row.canToggle}
            onChange={(isEnabled) => void model.dispatch('setEnabled', { id: row.id, isEnabled })}
          />
        )}
      </span>
    </div>
  );
}

/** 「插件」页签起始那张卡：已安装的插件，每行有名字、版本和通道、角色、状态、开关；点一行往右开详情。 */
export function PluginsListView(props: ViewProps<ListHandle>): ReactNode {
  const { appVersion, appChannel, isSafeMode, isHostOnline, rows, failure } = useModelState(
    props.model,
  );
  const text = useText(messages);
  const summary = formatMessage(text.pluginsSummary, { count: rows.length, version: appVersion });
  return (
    <SettingsPane>
      <SettingsTitle title={text.pluginsInstalled} aside={summary} />
      {isHostOnline ? null : <SettingsNotice text={text.pluginsOffline} />}
      {isSafeMode ? <SettingsNotice text={text.pluginsSafeMode} /> : null}
      <ActionFailureNotice failure={failure} />
      <SettingsList>
        {rows.map((row) => (
          <PluginRowItem key={row.id} row={row} appChannel={appChannel} model={props.model} />
        ))}
      </SettingsList>
    </SettingsPane>
  );
}
