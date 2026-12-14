import {
  formatMessage,
  TOGGLE_SETTINGS_COMMAND,
  type HostId,
  type SettingsGroup,
} from '@openatelier/sdk';
import {
  Icon,
  IconButton,
  joinClassNames,
  subtleScrollbar,
  type PopupMenuEntry,
  useDisplayText,
  useShellShortcutLabel,
  useText,
} from '@openatelier/ui';
import type { CSSProperties, KeyboardEvent, ReactNode, RefObject } from 'react';
import type { SettingsEntry } from '../registry/settings-definitions.ts';
import type { SettingsHostChoice, SettingsPageState } from '../registry/settings-page.ts';
import { MenuButton } from '../views/menu-button.tsx';
import type { SettingsRegistry } from '../registry/settings-registry.ts';
import { messages } from './messages.ts';
import { SETTINGS_COMMANDS } from './settings-commands.ts';
import {
  useExpansion,
  useSelectedHost,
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
// 样式表按这两个尺寸算缩进：箭头对着组名的字、子页的图标对着父页的名字（需求 0302）
const NAV_SIZE_VARIABLES: Record<string, string> = {
  '--nav-chevron-glyph': `${String(CHEVRON_SIZE)}px`,
  '--nav-icon': `${String(ITEM_ICON_SIZE)}px`,
};
const NAV_SIZES: CSSProperties = NAV_SIZE_VARIABLES;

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

/** 悬停提示：名字后面跟现在的键（设置稿第 3.2 节，0301 起键不画在行里）；没绑键只写名字。 */
function useShortcutTip(name: string, key: string | undefined): string {
  const text = useText(messages);
  return key === undefined ? name : formatMessage(text.withShortcut, { name, key });
}

/**
 * 左栏亮哪一项：子页列在左栏里（它的页写了 `hasSubpagesInNav`）就亮子页，不然亮页——子页不在左栏时亮离它最近的那一项
 * （设置稿第 3.2 节）；总览页时是 `null`。
 */
function highlightedEntryOf(state: SettingsPageState, registry: SettingsRegistry): string | null {
  if (state.where.kind === 'overview') {
    return null;
  }
  const subpageId = state.layers[1]?.entryId;
  const isSubpageInNav =
    subpageId !== undefined && registry.get(state.where.pageId)?.hasSubpagesInNav === true;
  return isSubpageInNav ? subpageId : state.where.pageId;
}

function SearchBox(props: {
  readonly search: SettingsSearch;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}): ReactNode {
  const { search, inputRef } = props;
  const text = useText(messages);
  const shortcutLabel = useShellShortcutLabel(SETTINGS_COMMANDS.searchSettings);
  const tip = useShortcutTip(text.searchSettings, shortcutLabel);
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
        title={tip}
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
  const current = highlightedEntryOf(state, registry);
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

/**
 * 一页和它的子页：页写了 `hasSubpagesInNav` 才把子页列在左栏里（需求 0301），不写的子页从这一页的第一层点进去。列着的：当前页的上级
 * 自动展开，手动收起展开的记住。
 */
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
  const subpages = entry.hasSubpagesInNav ? registry.subpages(entry.id) : [];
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

const HOST_STATE_WORDS = {
  online: 'hostStateOnline',
  connecting: 'hostStateConnecting',
  offline: 'hostStateOffline',
  rejected: 'hostStateRejected',
} as const;

// 下拉最下面「新增主机…」的 id：主机的 id 不会长这样
const ADD_HOST = 'add-host';

/** 主机下拉的几项（需求 0303，设置稿第 4.6.3 节）：每台一行，选中的打勾；最下面「新增主机…」，现在灰着。 */
function hostMenuEntries(
  text: ReturnType<typeof messages.pick>,
  choices: readonly SettingsHostChoice[],
  selected: HostId | null,
): PopupMenuEntry[] {
  const hosts = choices.map((choice): PopupMenuEntry => {
    const state = text[HOST_STATE_WORDS[choice.state ?? 'connecting']];
    return {
      kind: 'item',
      id: choice.hostId,
      label: choice.name ?? text.localHost,
      icon: HOST_ICON,
      hint: choice.isLocal ? formatMessage(text.hostChoiceLocal, { state }) : state,
      isChecked: choice.hostId === selected,
    };
  });
  const addHost: PopupMenuEntry = {
    kind: 'item',
    id: ADD_HOST,
    label: text.addHost,
    hint: text.addHostLater,
    isDisabled: true,
  };
  return [...hosts, { kind: 'separator' }, addHost];
}

/**
 * 主机那组的组名「主机 · 机器名 ●」（需求 0301）：点了出下拉换主机（需求 0303），选一台就换成它、开到主机组的总览页；悬停写选中那台
 * 连接怎样。还没连上过、不知道机器名时写「主机 · 本机」。
 */
function HostSwitcher(props: {
  readonly isCurrent: boolean;
  readonly onOpenOverview: () => void;
}): ReactNode {
  const { host } = useSettingsRuntime();
  const text = useText(messages);
  const { name, state, choices } = useSelectedHost();
  const hostName = name ?? text.localHost;
  const title = formatMessage(text.hostCrumb, { host: hostName });
  const choose = (id: string): void => {
    const choice = choices.find(({ hostId }) => hostId === id);
    if (choice === undefined) {
      return;
    }
    host.select(choice.hostId);
    props.onOpenOverview();
  };
  return (
    <MenuButton
      label={title}
      menuLabel={text.hostMenu}
      className={styles.groupTitle}
      title={formatMessage(text[HOST_STATE_TIPS[state ?? 'connecting']], { host: hostName })}
      entries={hostMenuEntries(text, choices, host.selected())}
      onChoose={choose}
      isCurrent={props.isCurrent}
    >
      <span className={styles.groupName}>{title}</span>
      <HostDot state={state} />
    </MenuButton>
  );
}

/** 组名：点了进这一组的总览页；主机那组是换主机的下拉。 */
function GroupTitle(props: {
  readonly group: (typeof GROUPS)[number];
  readonly isCurrent: boolean;
  readonly onClick: () => void;
}): ReactNode {
  const { group, isCurrent, onClick } = props;
  const text = useText(messages);
  if (group.group === 'host') {
    return <HostSwitcher isCurrent={isCurrent} onOpenOverview={onClick} />;
  }
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.groupTitle}
      aria-current={isCurrent ? 'page' : undefined}
      onClick={onClick}
    >
      <span className={styles.groupName}>{text[group.title]}</span>
    </button>
  );
}

/**
 * 一组：组名（点了进总览页）、这一组的页。一页都没有的组整组不画（需求 0301：组件组空着时连组名都不出）；还没做的东西不在这里
 * 占位置，做出来再列。
 */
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
  if (pages.length === 0) {
    return null;
  }
  return (
    <section className={styles.navGroup} aria-label={text[group.title]}>
      <GroupTitle
        group={group}
        isCurrent={isCurrent && !search.isSearching}
        onClick={() => {
          search.setQuery('');
          page.openOverview(group.group);
        }}
      />
      {pages.map((entry) => (
        <PageBranch key={entry.id} entry={entry} state={state} search={search} />
      ))}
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
  // 键写在悬停提示里，用户改了「打开设置」的键跟着变（需求 0301）
  const backTip = useShortcutTip(text.backToCanvas, useShellShortcutLabel(TOGGLE_SETTINGS_COMMAND));
  useRegistryRevision();
  return (
    <div className={styles.nav}>
      <button
        type={PLAIN_BUTTON}
        className={styles.backToCanvas}
        title={backTip}
        onClick={() => page.close()}
      >
        <Icon name={BACK_ICON} size={ITEM_ICON_SIZE} />
        <span className={styles.navTitle}>{text.backToCanvas}</span>
      </button>
      <SearchBox search={search} inputRef={props.inputRef} onKeyDown={props.onSearchKeyDown} />
      <nav
        className={joinClassNames(styles.tree, subtleScrollbar)}
        style={NAV_SIZES}
        aria-label={text.settingsTree}
      >
        {GROUPS.map((group) => (
          <GroupBlock key={group.group} group={group} state={state} search={search} />
        ))}
      </nav>
    </div>
  );
}
