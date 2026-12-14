import {
  formatMessage,
  PLUGIN_DISABLED_REASONS,
  type DisplayText,
  type SettingsGroup,
} from '@openatelier/sdk';
import {
  Button,
  ContentFitContext,
  joinClassNames,
  SettingsDrillRow,
  SettingsPane,
  SettingsRow,
  SettingsSection,
  subtleScrollbar,
  useDisplayText,
  useText,
  type ContentFit,
} from '@openatelier/ui';
import { useCallback, useSyncExternalStore, type ReactNode } from 'react';
import { SETTINGS_PAGES } from '../registry/settings-definitions.ts';
import type { WithdrawnPage } from '../registry/settings-page.ts';
import { HostDot } from './host-dot.tsx';
import { messages } from './messages.ts';
import { useSelectedHost, useRegistryRevision, useSettingsBadgeSummary } from './settings-hooks.ts';
import { GROUPS } from './settings-nav.tsx';
import { useSettingsRuntime } from './settings-runtime.ts';
import styles from './settings.module.css';

const REGION_ROLE = 'region';
const STATUS_ROLE = 'status';
const FALLBACK_ICON = 'panel';
// 各页那一组按内容长高，跟总览页一起滚（同 settings-layers 的子页那一组）
const FIT_CONTENT: ContentFit = 'content';

const DESCRIPTIONS = {
  system: 'systemOverview',
  components: 'componentsOverview',
  host: 'hostOverview',
} as const;

// 插件列表里写着它是起不来被自动停的：回它的名字；你停的、卸载了、列表里还没有都是 null（列表晚到了，到了再变）
function useFailedPluginName(ownerId: string): DisplayText | null {
  const { pluginMarket } = useSettingsRuntime().facades;
  const subscribe = useCallback(
    (listener: () => void) => pluginMarket.subscribe(listener),
    [pluginMarket],
  );
  return useSyncExternalStore(subscribe, () => {
    const plugin = pluginMarket.view().list?.plugins.find(({ id }) => id === ownerId);
    return plugin?.disabledReason === PLUGIN_DISABLED_REASONS.problem ? plugin.name : null;
  });
}

/** 正看着的页被撤掉了：说是哪一页；插件是起不来被停的，换一句、指去「界面插件」看详情（一审 S2）。 */
function WithdrawnNotice(props: { readonly withdrawn: WithdrawnPage }): ReactNode {
  const { title, ownerId } = props.withdrawn;
  const text = useText(messages);
  const display = useDisplayText();
  const failedName = useFailedPluginName(ownerId);
  const page = display(title);
  const notice =
    failedName === null
      ? formatMessage(text.withdrawn, { page })
      : formatMessage(text.withdrawnFailed, { page, plugin: display(failedName) });
  return (
    <p className={styles.withdrawn} role={STATUS_ROLE}>
      {notice}
    </p>
  );
}

/** 这一页那一行右边的一句（「关于」写有新版本）；没有就不画。 */
function RowSummary(props: { readonly pageId: string }): ReactNode {
  const summary = useSettingsBadgeSummary(props.pageId);
  if (summary === null) {
    return null;
  }
  return <em className={styles.rowSummary}>{summary}</em>;
}

function EmptyComponents(): ReactNode {
  const text = useText(messages);
  const { page, facades } = useSettingsRuntime();
  return (
    <div className={styles.emptyOverview}>
      <p className={styles.placeholderTitle}>{text.componentsEmptyTitle}</p>
      <p className={styles.placeholderDetail}>{text.componentsEmptyDetail}</p>
      <Button
        onClick={() => {
          page.open(SETTINGS_PAGES.plugins).catch(facades.notifications.reportFailure);
        }}
      >
        {text.componentsEmptyGo}
      </Button>
    </div>
  );
}

const HOST_STATE_TEXTS = {
  online: 'hostStateOnline',
  connecting: 'hostStateConnecting',
  offline: 'hostStateOffline',
  rejected: 'hostStateRejected',
} as const;

/** 主机组总览页上这台主机的头（需求 0300，设置稿第 4.6.2 节）：名字、状态、在哪跑。只有本机时就这一台。 */
function LocalHostHeader(): ReactNode {
  const text = useText(messages);
  const { name, state } = useSelectedHost();
  return (
    <SettingsSection>
      <SettingsRow title={name ?? text.localHost} description={text.hostHeaderDetail}>
        <span className={styles.hostState}>
          <HostDot state={state} />
          {text[HOST_STATE_TEXTS[state ?? 'connecting']]}
        </span>
      </SettingsRow>
    </SettingsSection>
  );
}

/**
 * 组的总览页（需求 0270，设置稿第 4.9 节）：一句话说这一组管什么，下面列它的各页，点了进那一页（行用最简单的样子，每页的摘要是
 * 0287 的；「关于」那一行写有新版本，是 0288 的）。正看着的页被撤掉、退回这里时，上面说一句。
 */
export function SettingsOverview(props: {
  readonly group: SettingsGroup;
  readonly withdrawn: WithdrawnPage | null;
}): ReactNode {
  const { group, withdrawn } = props;
  const { registry, page, facades } = useSettingsRuntime();
  const text = useText(messages);
  const display = useDisplayText();
  useRegistryRevision();
  const pages = registry.pages(group);
  const groupTitle = GROUPS.find((each) => each.group === group)?.title ?? 'groupSystem';
  return (
    <section
      role={REGION_ROLE}
      aria-label={text[groupTitle]}
      className={joinClassNames(styles.layerScroll, styles.overview, subtleScrollbar)}
      data-settings-overview={group}
    >
      {withdrawn === null ? null : <WithdrawnNotice withdrawn={withdrawn} />}
      <p className={styles.overviewText}>{text[DESCRIPTIONS[group]]}</p>
      {group === 'components' && pages.length === 0 ? <EmptyComponents /> : null}
      <ContentFitContext value={FIT_CONTENT}>
        <SettingsPane>
          {group === 'host' ? <LocalHostHeader /> : null}
          <SettingsSection>
            {pages.map((entry) => (
              <SettingsDrillRow
                key={entry.id}
                rowId={entry.id}
                icon={entry.icon ?? FALLBACK_ICON}
                title={display(entry.title)}
                value={<RowSummary pageId={entry.id} />}
                onOpen={() => {
                  page.open(entry.id).catch(facades.notifications.reportFailure);
                }}
              />
            ))}
          </SettingsSection>
        </SettingsPane>
      </ContentFitContext>
    </section>
  );
}
