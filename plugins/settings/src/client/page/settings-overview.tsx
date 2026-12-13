import { formatMessage, type SettingsGroup } from '@openatelier/sdk';
import { Icon, joinClassNames, subtleScrollbar, useDisplayText, useText } from '@openatelier/ui';
import type { ReactNode } from 'react';
import { messages } from './messages.ts';
import { useRegistryRevision } from './settings-hooks.ts';
import { GROUPS } from './settings-nav.tsx';
import { useSettingsRuntime } from './settings-runtime.ts';
import styles from './settings.module.css';

const PLAIN_BUTTON = 'button';
const REGION_ROLE = 'region';
const STATUS_ROLE = 'status';
const FALLBACK_ICON = 'panel';
const CHEVRON_ICON = 'chevron-right';
const ROW_ICON_SIZE = 15;

const DESCRIPTIONS = {
  system: 'systemOverview',
  components: 'componentsOverview',
  host: 'hostOverview',
} as const;

function EmptyComponents(): ReactNode {
  const text = useText(messages);
  return (
    <div className={styles.emptyOverview}>
      <p className={styles.placeholderTitle}>{text.componentsEmptyTitle}</p>
      <p className={styles.placeholderDetail}>{text.componentsEmptyDetail}</p>
    </div>
  );
}

/**
 * 组的总览页（需求 0270，设置稿第 4.9 节）：一句话说这一组管什么，下面列它的各页，点了进那一页（行用最简单的样子，每页的摘要是
 * 0287、0288 的）。正看着的页被撤掉、退回这里时，上面说一句。
 */
export function SettingsOverview(props: {
  readonly group: SettingsGroup;
  readonly withdrawn: string | null;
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
      {withdrawn === null ? null : (
        <p className={styles.withdrawn} role={STATUS_ROLE}>
          {formatMessage(text.withdrawn, { page: withdrawn })}
        </p>
      )}
      <p className={styles.overviewText}>{text[DESCRIPTIONS[group]]}</p>
      {group === 'components' && pages.length === 0 ? <EmptyComponents /> : null}
      <div className={styles.subpageRows}>
        {pages.map((entry) => (
          <button
            key={entry.id}
            type={PLAIN_BUTTON}
            className={styles.subpageRow}
            data-page-row={entry.id}
            onClick={() => {
              page.open(entry.id).catch(facades.notifications.reportFailure);
            }}
          >
            <Icon name={entry.icon ?? FALLBACK_ICON} size={ROW_ICON_SIZE} />
            <span>{display(entry.title)}</span>
            <Icon name={CHEVRON_ICON} size={ROW_ICON_SIZE} />
          </button>
        ))}
      </div>
    </section>
  );
}
