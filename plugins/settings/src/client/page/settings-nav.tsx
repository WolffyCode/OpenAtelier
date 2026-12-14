import { formatMessage, TOGGLE_SETTINGS_COMMAND, type SettingsGroup } from '@openatelier/sdk';
import {
  Icon,
  IconButton,
  joinClassNames,
  KeyCap,
  subtleScrollbar,
  useDisplayText,
  useShellShortcutLabel,
  useText,
} from '@openatelier/ui';
import type { KeyboardEvent, ReactNode, RefObject } from 'react';
import type { SettingsEntry } from '../registry/settings-definitions.ts';
import type { SettingsPageState } from '../registry/settings-page.ts';
import { messages } from './messages.ts';
import { SETTINGS_COMMANDS } from './settings-commands.ts';
import {
  currentEntryOf,
  useExpansion,
  useLocalHost,
  useRegistryRevision,
  useSettingsBadge,
  useSettingsBadgeSummary,
} from './settings-hooks.ts';
import { HostDot } from './host-dot.tsx';
import { useSettingsRuntime } from './settings-runtime.ts';
import type { SettingsSearch } from './use-settings-search.ts';
import styles from './settings.module.css';

const PLAIN_BUTTON = 'button';
const PAGE_LEVEL = 'page';
const SUBPAGE_LEVEL = 'subpage';
const IMAGE_ROLE = 'img';
const TEXT_INPUT = 'text';
const SEARCH_ICON = 'search';
const CLEAR_ICON = 'x';
const BACK_ICON = 'back';
const FALLBACK_ICON = 'panel';
const HOST_ICON = 'host';
const SEARCH_ICON_SIZE = 14;
const CLEAR_ICON_SIZE = 12;
const ITEM_ICON_SIZE = 15;
const CHEVRON_SIZE = 12;

/** 三组的名字和图标，左栏、目录条、总览页共用。 */
export const GROUPS: readonly {
  readonly group: SettingsGroup;
  readonly title: 'groupSystem' | 'groupComponents' | 'groupHost';
  readonly icon: string;
}[] = [
  { group: 'system', title: 'groupSystem', icon: 'gear' },
  { group: 'components', title: 'groupComponents', icon: 'grid' },
  { group: 'host', title: 'groupHost', icon: HOST_ICON },
];

function SearchBox(props: {
  readonly search: SettingsSearch;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}): ReactNode {
  const { search, inputRef } = props;
  const text = useText(messages);
  const shortcutLabel = useShellShortcutLabel(SETTINGS_COMMANDS.searchSettings);
  const clear = (): void => {
    search.setQuery('');
    inputRef.current?.focus();
  };
  return (
    <label className={styles.search}>
      <Icon name={SEARCH_ICON} size={SEARCH_ICON_SIZE} />
      <input
        ref={inputRef}
        type={TEXT_INPUT}
        aria-label={text.searchSettings}
        placeholder={text.searchSettings}
        spellCheck={false}
        value={search.query}
        onChange={(event) => search.setQuery(event.target.value)}
        onKeyDown={props.onKeyDown}
      />
      {search.query === '' ? null : (
        <IconButton
          icon={CLEAR_ICON}
          iconSize={CLEAR_ICON_SIZE}
          label={text.clearSearch}
          className={styles.clearSearch}
          onClick={clear}
        />
      )}
      {search.query === '' && shortcutLabel !== undefined ? <KeyCap>{shortcutLabel}</KeyCap> : null}
    </label>
  );
}

/** 页的内容那边给的角标（需求 0235）：数字，或者红点；搜索时让给命中数。 */
function ItemBadge(props: { readonly id: string; readonly search: SettingsSearch }): ReactNode {
  const { id, search } = props;
  const badge = useSettingsBadge(id);
  const summary = useSettingsBadgeSummary(id);
  const text = useText(messages);
  if (search.isSearching) {
    const count = search.hitCounts.get(id) ?? 0;
    return count === 0 ? null : <span className={styles.hitCount}>{count}</span>;
  }
  if (badge === null) {
    return null;
  }
  if (badge === 'alert') {
    return (
      <span className={styles.alertBadge} role={IMAGE_ROLE} aria-label={text.settingsTabAlert} />
    );
  }
  if (badge === 'info' || badge === 'warning') {
    // 读屏念点带着的那句（「有新版本 x」「要看一眼」），跟总览页那一行同一句（0288 一审 S6）
    return (
      <span
        className={styles.dotBadge}
        data-badge-tone={badge}
        role={IMAGE_ROLE}
        aria-label={summary ?? undefined}
      />
    );
  }
  return <span className={styles.countBadge}>{badge}</span>;
}

/** 左栏的一项：页或子页。有子页的页左边一个能收起展开的「›」。 */
function NavItem(props: {
  readonly entry: SettingsEntry;
  readonly state: SettingsPageState;
  readonly search: SettingsSearch;
  readonly level: 'page' | 'subpage';
  readonly expander?: ReactNode;
}): ReactNode {
  const { entry, state, search } = props;
  const { page, registry, facades } = useSettingsRuntime();
  const display = useDisplayText();
  const text = useText(messages);
  const current = currentEntryOf(state);
  const isAncestor =
    state.where.kind === 'page' && state.where.pageId === entry.id && current !== entry.id;
  const isProvided = !registry.isOwn(entry);
  return (
    <div className={styles.navRow} data-level={props.level}>
      {props.expander}
      <button
        type={PLAIN_BUTTON}
        className={styles.navItem}
        aria-current={current === entry.id && !search.isSearching ? 'page' : undefined}
        data-ancestor={isAncestor}
        data-dimmed={search.isSearching && (search.hitCounts.get(entry.id) ?? 0) === 0}
        data-select-on-arrow
        title={
          isProvided
            ? formatMessage(text.providedBy, { plugin: display(entry.ownerName) })
            : undefined
        }
        onClick={() => {
          search.setQuery('');
          page.open(entry.id).catch(facades.notifications.reportFailure);
        }}
      >
        <Icon name={entry.icon ?? FALLBACK_ICON} size={ITEM_ICON_SIZE} />
        <span className={styles.navTitle}>{display(entry.title)}</span>
        <ItemBadge id={entry.id} search={search} />
      </button>
    </div>
  );
}

/** 一页和它的子页；当前页的上级自动展开，手动收起展开的记住。 */
function PageBranch(props: {
  readonly entry: SettingsEntry;
  readonly state: SettingsPageState;
  readonly search: SettingsSearch;
}): ReactNode {
  const { entry, state, search } = props;
  const { registry, ui } = useSettingsRuntime();
  const display = useDisplayText();
  const text = useText(messages);
  const manual = useExpansion(entry.id);
  const subpages = registry.subpages(entry.id);
  const isOnThisPage = state.where.kind === 'page' && state.where.pageId === entry.id;
  const isExpanded = manual ?? isOnThisPage;
  const expander =
    subpages.length === 0 ? (
      <span className={styles.chevronSpace} />
    ) : (
      <IconButton
        icon={isExpanded ? 'chevron-down' : 'chevron-right'}
        iconSize={CHEVRON_SIZE}
        label={formatMessage(isExpanded ? text.collapse : text.expand, {
          page: display(entry.title),
        })}
        className={styles.chevron}
        onClick={() => ui.setExpansion(entry.id, !isExpanded)}
      />
    );
  return (
    <>
      <NavItem entry={entry} state={state} search={search} level={PAGE_LEVEL} expander={expander} />
      {isExpanded
        ? subpages.map((subpage) => (
            <NavItem
              key={subpage.id}
              entry={subpage}
              state={state}
              search={search}
              level={SUBPAGE_LEVEL}
            />
          ))
        : null}
    </>
  );
}

const HOST_STATE_TIPS = {
  online: 'hostOnline',
  connecting: 'hostConnecting',
  offline: 'hostOffline',
  rejected: 'hostRejected',
} as const;

/**
 * 主机那组下面一行：只有本机时是不能点的「MacBook Pro 本机」，带状态点（需求 0300，设置稿第 3.2 节）；还没连上过、不知道机器名
 * 时只写「本机」。悬停写连接怎样。
 */
function LocalHostLine(): ReactNode {
  const text = useText(messages);
  const { name, state } = useLocalHost();
  const tip = formatMessage(text[HOST_STATE_TIPS[state ?? 'connecting']], {
    host: name ?? text.localHost,
  });
  return (
    <p className={styles.hostLine} title={tip}>
      <Icon name={HOST_ICON} size={ITEM_ICON_SIZE} />
      <span className={styles.hostName}>{name ?? text.localHost}</span>
      {name === null ? null : <span className={styles.hostTag}>{text.localHost}</span>}
      <HostDot state={state} />
    </p>
  );
}

/** 一组：组名（点了进总览页）、主机那组的主机一行、这一组的页。 */
function GroupBlock(props: {
  readonly group: (typeof GROUPS)[number];
  readonly state: SettingsPageState;
  readonly search: SettingsSearch;
}): ReactNode {
  const { group, state, search } = props;
  const { page, registry } = useSettingsRuntime();
  const text = useText(messages);
  const pages = registry.pages(group.group);
  const isCurrent = state.where.kind === 'overview' && state.where.group === group.group;
  return (
    <section className={styles.navGroup} aria-label={text[group.title]}>
      <button
        type={PLAIN_BUTTON}
        className={styles.groupTitle}
        aria-current={isCurrent && !search.isSearching ? 'page' : undefined}
        onClick={() => {
          search.setQuery('');
          page.openOverview(group.group);
        }}
      >
        {text[group.title]}
      </button>
      {group.group === 'host' ? <LocalHostLine /> : null}
      {pages.map((entry) => (
        <PageBranch key={entry.id} entry={entry} state={state} search={search} />
      ))}
      {group.group === 'components' && pages.length === 0 ? (
        <p className={styles.emptyGroup}>{text.noComponentSettings}</p>
      ) : null}
      {group.group === 'host' ? (
        <p className={styles.laterItem} aria-disabled>
          <span className={styles.navTitle}>{text.agentPlugins}</span>
          <span className={styles.laterTag}>{text.later}</span>
        </p>
      ) : null}
    </section>
  );
}

/** 左栏（需求 0270）：回到画布、搜索框，三组的树（组 › 页 › 子页，最多三级）。 */
export function SettingsNav(props: {
  readonly state: SettingsPageState;
  readonly search: SettingsSearch;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onSearchKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}): ReactNode {
  const { state, search } = props;
  const { page } = useSettingsRuntime();
  const text = useText(messages);
  // 设置稿第 3.2 节：「← 回到画布 ⌘,」，用户改了「打开设置」的键跟着变
  const toggleKey = useShellShortcutLabel(TOGGLE_SETTINGS_COMMAND);
  useRegistryRevision();
  return (
    <div className={styles.nav}>
      <button type={PLAIN_BUTTON} className={styles.backToCanvas} onClick={() => page.close()}>
        <Icon name={BACK_ICON} size={ITEM_ICON_SIZE} />
        <span className={styles.navTitle}>{text.backToCanvas}</span>
        {toggleKey === undefined ? null : <KeyCap>{toggleKey}</KeyCap>}
      </button>
      <SearchBox search={search} inputRef={props.inputRef} onKeyDown={props.onSearchKeyDown} />
      <nav className={joinClassNames(styles.tree, subtleScrollbar)} aria-label={text.settingsTree}>
        {GROUPS.map((group) => (
          <GroupBlock key={group.group} group={group} state={state} search={search} />
        ))}
      </nav>
    </div>
  );
}
