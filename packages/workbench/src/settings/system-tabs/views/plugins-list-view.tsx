import type { MarketPlugin, PluginList } from '@openatelier/protocol';
import { MARKET_CATEGORIES } from '@openatelier/protocol';
import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import {
  joinClassNames,
  SettingsNotice,
  subtleScrollbar,
  useIsOpenNext,
  useModelState,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { PluginCardAction, PluginCardView } from '../models/plugin-cards.ts';
import {
  noticesOf,
  updateCountOf,
  type NoticeAction,
  type NoticeView,
} from '../models/plugin-notices.ts';
import {
  installedPageOf,
  marketPageOf,
  type DisplayOf,
  type InstalledFilters,
  type InstalledPage,
  type MarketStatusFilter,
  type PluginFilters,
} from '../models/plugin-pages.ts';
import { PLUGIN_DETAIL_KIND, type pluginsListModel } from '../models/plugins.ts';
import { PluginCard } from './plugin-card.tsx';
import { usePluginText } from './plugin-text.ts';
import styles from './plugins-view.module.css';

type ListHandle = ModelHandleOf<typeof pluginsListModel>;
type Text = ReturnType<typeof usePluginText>;

const PLAIN_BUTTON = 'button';
const SEARCH_INPUT = 'search';
const ROLE_STATUS = 'status';
const DANGER = 'danger';
const CLOSE_MARK = '×';
const MINUTE_MS = 60_000;
const KINDS = ['all', 'system', 'official', 'personal'] as const;
const INSTALLED_STATUSES = ['all', 'enabled', 'disabled', 'updates', 'problems'] as const;
const MARKET_STATUSES = ['all', 'not-installed', 'installed', 'updates'] as const;
const SORTS = ['updates-first', 'name'] as const;

function ignore(): void {
  // 只是写出来的主操作：点了什么都不做
}

// 卡上主操作对应的命令；只是写出来的（在做的、已装、一直开着、要先更新软件）什么都不做
function cardCommandsOf(
  model: ListHandle,
  id: string,
): Readonly<Record<PluginCardAction['kind'], (isOn: boolean) => void>> {
  return {
    update: () => void model.dispatch('update', { ids: [id] }),
    install: () => void model.dispatch('install', { ids: [id] }),
    retry: () => void model.dispatch('reload', { id }),
    rollback: () => void model.dispatch('rollback', { id }),
    logs: () => void model.dispatch('openLog', { id }),
    toggle: (isOn) => void model.dispatch('setEnabled', { id, isEnabled: isOn }),
    import: () => void model.dispatch('openImport', {}),
    details: () => void model.dispatch('openDetail', { id }),
    progress: ignore,
    installed: ignore,
    locked: ignore,
    'needs-app': ignore,
  };
}

function dispatchNoticeAction(model: ListHandle, notice: NoticeView, action: NoticeAction): void {
  const id = notice.pluginId ?? '';
  const commands: Readonly<Record<NoticeAction, () => void>> = {
    details: () => void model.dispatch('openDetail', { id }),
    logs: () => void model.dispatch('openLog', { id }),
    reload: () => void model.dispatch('reload', { id }),
    rollback: () => void model.dispatch('rollback', { id }),
    'update-all': () => void model.dispatch('update', { ids: [] }),
    check: () => void model.dispatch('check', {}),
  };
  commands[action]();
}

const NOTICE_ACTION_KEYS = {
  details: 'actionDetails',
  logs: 'actionLogs',
  reload: 'actionReload',
  rollback: 'rollbackTo',
  'update-all': 'actionUpdate',
  check: 'actionCheckAgain',
} as const;

/** 顶上的一条提示：一句话、出路按钮、能关的带「×」。 */
export function NoticeLine(props: {
  readonly notice: NoticeView;
  readonly list: PluginList;
  readonly onAction: (action: NoticeAction) => void;
  readonly onDismiss: (noticeId: string) => void;
}): ReactNode {
  const { notice, list, onAction, onDismiss } = props;
  const text = usePluginText();
  const nameOf = (id: string) => list.plugins.find((plugin) => plugin.id === id)?.name;
  const toneClass = { bad: styles.noticeBad, warn: styles.noticeWarn, info: undefined }[
    notice.tone
  ];
  const { id } = notice;
  return (
    <div
      className={joinClassNames(styles.notice, toneClass)}
      role={ROLE_STATUS}
      data-notice={notice.code}
    >
      <span className={styles.noticeText}>{text.notice(notice, nameOf)}</span>
      {notice.actions.map((action) => (
        <button
          key={action}
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => onAction(action)}
        >
          {formatMessage(text.texts[NOTICE_ACTION_KEYS[action]], { version: '' }).trim()}
        </button>
      ))}
      {id === undefined ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.close}
          aria-label={text.texts.dismiss}
          onClick={() => onDismiss(id)}
        >
          {CLOSE_MARK}
        </button>
      )}
    </div>
  );
}

function Select<Value extends string>(props: {
  readonly label: string;
  readonly value: Value;
  readonly options: readonly Value[];
  readonly labelOf: (value: Value) => string;
  readonly onChange: (value: Value) => void;
}): ReactNode {
  const { options, onChange } = props;
  return (
    <select
      className={styles.select}
      aria-label={props.label}
      value={props.value}
      onChange={(event) => {
        const picked = options.find((option) => option === event.target.value);
        if (picked !== undefined) {
          onChange(picked);
        }
      }}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {props.labelOf(option)}
        </option>
      ))}
    </select>
  );
}

function CommonFilters<Status extends string>(props: {
  readonly filters: PluginFilters<Status>;
  readonly placeholder: string;
  readonly statuses: readonly Status[];
  readonly onChange: (filters: PluginFilters<Status>) => void;
  readonly children?: ReactNode;
}): ReactNode {
  const { filters, onChange } = props;
  const text = usePluginText();
  const categories = ['all', ...MARKET_CATEGORIES] as const;
  return (
    <div className={styles.filters}>
      <input
        className={styles.search}
        type={SEARCH_INPUT}
        aria-label={props.placeholder}
        placeholder={props.placeholder}
        value={filters.query}
        onChange={(event) => onChange({ ...filters, query: event.target.value })}
      />
      <Select
        label={text.texts.categoryAll}
        value={filters.category}
        options={categories}
        labelOf={(value) => text.pick(`category:${value}`, text.texts.categoryAll)}
        onChange={(category) => onChange({ ...filters, category })}
      />
      <Select
        label={text.texts['kind:system']}
        value={filters.kind}
        options={KINDS}
        labelOf={(value) => text.pick(`kind:${value}`, text.texts.kindAll)}
        onChange={(kind) => onChange({ ...filters, kind })}
      />
      <Select
        label={text.texts['status:all']}
        value={filters.status}
        options={props.statuses}
        labelOf={(value) => text.pick(`status:${value}`, value)}
        onChange={(status) => onChange({ ...filters, status })}
      />
      {props.children}
    </div>
  );
}

function CardGrid(props: {
  readonly cards: readonly PluginCardView[];
  readonly model: ListHandle;
  readonly onDismiss?: (id: string) => void;
}): ReactNode {
  const { model, onDismiss } = props;
  const isOpenNext = useIsOpenNext();
  return (
    <div className={styles.grid}>
      {props.cards.map((card) => (
        <PluginCard
          key={card.id}
          card={card}
          isCurrent={isOpenNext(PLUGIN_DETAIL_KIND, { id: card.id })}
          onOpen={() => void model.dispatch('openDetail', { id: card.id })}
          onAction={(action, isOn) => cardCommandsOf(model, card.id)[action.kind](isOn ?? true)}
          onDismiss={
            onDismiss !== undefined &&
            card.status === 'formerly-installed' &&
            card.action.kind === 'import'
              ? () => onDismiss(card.id)
              : undefined
          }
        />
      ))}
    </div>
  );
}

function countText(text: Text, shown: number, total: number): string {
  return shown === total
    ? formatMessage(text.texts.countAll, { count: total })
    : formatMessage(text.texts.countFiltered, { shown, total });
}

function InstalledGroups(props: {
  readonly groups: InstalledPage['groups'];
  readonly model: ListHandle;
}): ReactNode {
  const text = usePluginText();
  return (
    <>
      {props.groups.map((group) => (
        <section
          key={group.kind}
          className={styles.group}
          aria-label={text.texts[`kind:${group.kind}`]}
        >
          <h3 className={styles.groupTitle}>
            {text.texts[`kind:${group.kind}`]}
            <span className={styles.groupCount}>
              {group.totalCount === null
                ? group.installedCount
                : formatMessage(text.texts.systemCount, {
                    installed: group.installedCount,
                    total: group.totalCount,
                  })}
            </span>
          </h3>
          <CardGrid cards={group.cards} model={props.model} />
        </section>
      ))}
    </>
  );
}

function InstalledPageView(props: {
  readonly list: PluginList;
  readonly filters: InstalledFilters;
  readonly displayOf: DisplayOf;
  readonly model: ListHandle;
}): ReactNode {
  const { list, filters, displayOf, model } = props;
  const text = usePluginText();
  const page = useMemo(() => installedPageOf(list, filters, displayOf), [list, filters, displayOf]);
  return (
    <>
      <CommonFilters
        filters={filters}
        placeholder={text.texts.searchInstalled}
        statuses={INSTALLED_STATUSES}
        onChange={(next) => void model.dispatch('setInstalledFilters', { ...filters, ...next })}
      >
        <Select
          label={text.texts['sort:name']}
          value={filters.sort}
          options={SORTS}
          labelOf={(value) => text.texts[`sort:${value}`]}
          onChange={(sort) => void model.dispatch('setInstalledFilters', { ...filters, sort })}
        />
        <span className={styles.muted}>{countText(text, page.shown, page.total)}</span>
      </CommonFilters>
      {page.attention.length === 0 ? null : (
        <section className={styles.group} aria-label={text.texts.attention}>
          <h3 className={styles.groupTitle}>
            {text.texts.attention}
            <span className={styles.groupCount}>
              {formatMessage(text.texts.attentionMore, { count: page.attentionCount })}
            </span>
          </h3>
          <CardGrid cards={page.attention} model={model} />
        </section>
      )}
      {page.total === 0 && page.groups.every((group) => group.cards.length === 0) ? (
        <p className={styles.empty}>{text.texts.noInstalled}</p>
      ) : null}
      <InstalledGroups groups={page.groups} model={model} />
      <div className={styles.note}>
        <button
          type={PLAIN_BUTTON}
          className={styles.button}
          onClick={() => void model.dispatch('openImport', {})}
        >
          {text.texts.importLocal}
        </button>
      </div>
    </>
  );
}

function MarketPageView(props: {
  readonly list: PluginList;
  readonly filters: PluginFilters<MarketStatusFilter>;
  readonly displayOf: DisplayOf;
  readonly model: ListHandle;
}): ReactNode {
  const { list, filters, displayOf, model } = props;
  const text = usePluginText();
  const page = useMemo(() => marketPageOf(list, filters, displayOf), [list, filters, displayOf]);
  return (
    <>
      <CommonFilters
        filters={filters}
        placeholder={text.texts.searchMarket}
        statuses={MARKET_STATUSES}
        onChange={(next) => void model.dispatch('setMarketFilters', next)}
      >
        <span className={styles.muted}>{countText(text, page.shown, page.total)}</span>
      </CommonFilters>
      {page.isPersonalNote ? (
        <div className={styles.note}>
          <span className={styles.noticeText}>{text.texts.personalNote}</span>
          <button
            type={PLAIN_BUTTON}
            className={styles.button}
            onClick={() => void model.dispatch('openImport', {})}
          >
            {text.texts.importLocal}
          </button>
        </div>
      ) : null}
      {page.isIndexMissing ? <p className={styles.empty}>{text.texts.indexMissing}</p> : null}
      {page.cards.length === 0 && !page.isIndexMissing ? (
        <p className={styles.empty}>{text.texts.noneMatched}</p>
      ) : null}
      <section className={styles.group}>
        <CardGrid
          cards={page.cards}
          model={model}
          onDismiss={(id) => void model.dispatch('dismissUninstalled', { id })}
        />
      </section>
    </>
  );
}

// 「几分钟前查过」要的此刻：每分钟换一次
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), MINUTE_MS);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function TopBar(props: {
  readonly list: PluginList;
  readonly page: 'installed' | 'market';
  readonly model: ListHandle;
}): ReactNode {
  const { list, page, model } = props;
  const text = usePluginText();
  const now = useNow();
  const updates = updateCountOf(list);
  return (
    <div className={styles.top}>
      <div className={styles.segments}>
        {(['installed', 'market'] as const).map((each) => (
          <button
            key={each}
            type={PLAIN_BUTTON}
            className={styles.segment}
            aria-pressed={page === each}
            onClick={() => void model.dispatch('setPage', { page: each })}
          >
            {each === 'installed' ? text.texts.pageInstalled : text.texts.pageMarket}
          </button>
        ))}
      </div>
      <span className={styles.spacer} />
      <span className={styles.muted}>
        {list.index.isChecking ? text.texts.checking : text.checked(list.index.fetchedAt, now)}
      </span>
      <button
        type={PLAIN_BUTTON}
        className={styles.button}
        disabled={list.index.isChecking}
        onClick={() => void model.dispatch('check', {})}
      >
        {text.texts.checkUpdates}
      </button>
      {updates === 0 ? null : (
        <button
          type={PLAIN_BUTTON}
          className={styles.primary}
          onClick={() => void model.dispatch('update', { ids: [] })}
        >
          {formatMessage(text.texts.updateAll, { count: updates })}
        </button>
      )}
      <button
        type={PLAIN_BUTTON}
        className={styles.button}
        onClick={() => void model.dispatch('openImport', {})}
      >
        {text.texts.importLocal}
      </button>
    </div>
  );
}

function useDisplayOf(text: Text): DisplayOf {
  const { display } = text;
  return useMemo(
    () => (plugin: MarketPlugin) => ({
      name: display(plugin.name),
      description: plugin.description === undefined ? '' : display(plugin.description),
    }),
    [display],
  );
}

/** 「插件」页签起始那张卡：顶上一条、提示、已安装和插件市场两页。 */
export function PluginsListView(props: ViewProps<ListHandle>): ReactNode {
  const { model } = props;
  const state = useModelState(model);
  const text = usePluginText();
  const displayOf = useDisplayOf(text);
  const { list } = state.market;
  if (list === undefined) {
    return <p className={styles.empty}>{text.texts['failure:UNAVAILABLE']}</p>;
  }
  return (
    <div className={subtleScrollbar} data-plugins-page={state.page}>
      <TopBar list={list} page={state.page} model={model} />
      <div className={styles.notices}>
        {noticesOf(list).map((notice, index) => (
          <NoticeLine
            key={notice.id ?? `${notice.code}-${index}`}
            notice={notice}
            list={list}
            onAction={(action) => dispatchNoticeAction(model, notice, action)}
            onDismiss={(noticeId) => void model.dispatch('dismissNotice', { noticeId })}
          />
        ))}
      </div>
      {state.failure === null ? null : (
        <div className={styles.failure}>
          <SettingsNotice tone={DANGER} text={text.failure(state.failure)} />
        </div>
      )}
      {state.page === 'installed' ? (
        <InstalledPageView
          list={list}
          filters={state.installedFilters}
          displayOf={displayOf}
          model={model}
        />
      ) : (
        <MarketPageView
          list={list}
          filters={state.marketFilters}
          displayOf={displayOf}
          model={model}
        />
      )}
    </div>
  );
}
