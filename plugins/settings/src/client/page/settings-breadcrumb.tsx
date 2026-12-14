import { formatMessage } from '@openatelier/sdk';
import { Icon, IconButton, prefersReducedMotion, useDisplayText, useText } from '@openatelier/ui';
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { SettingsLayer, SettingsPageState } from '../registry/settings-page.ts';
import { useLayerTitle } from './content-title.ts';
import { HostDot } from './host-dot.tsx';
import { messages } from './messages.ts';
import { useSelectedHost } from './settings-hooks.ts';
import { GROUPS } from './settings-nav.tsx';
import { useSettingsRuntime } from './settings-runtime.ts';
import styles from './settings.module.css';

const PLAIN_BUTTON = 'button';
const ELLIPSIS = '…';
const CURRENT_LOCATION = 'location';
const GROUP_ICON_SIZE = 15;
const CLEAR_ICON = 'x';
const CLEAR_ICON_SIZE = 12;
// 整条最多露几节：多了中间的收成「…」，第一节、上一层、当前这层永远露着
const MAX_SHOWN = 4;
const SHAKE_MS = 260;
const SHAKE_PX = 6;
const SHAKE_HALF_PX = 3;
const SHAKE_STEPS = [0, -SHAKE_PX, SHAKE_PX, -SHAKE_HALF_PX, 0];

/** 目录条上的一节：组（`layer` 不写），或者一层。`depth` 是点了退到只剩几层，0 是组的总览页。 */
interface Crumb {
  readonly key: string;
  readonly depth: number;
  readonly layer?: SettingsLayer | undefined;
}

/** 组那一节的名字和图标：主机组写是哪台主机。 */
function useGroupCrumb(state: SettingsPageState): { readonly name: string; readonly icon: string } {
  const { registry } = useSettingsRuntime();
  const text = useText(messages);
  const host = useSelectedHost();
  const groupId =
    state.where.kind === 'overview'
      ? state.where.group
      : (registry.groupOf(state.where.pageId) ?? 'system');
  const group = GROUPS.find((each) => each.group === groupId);
  if (group === undefined) {
    return { name: '', icon: 'gear' };
  }
  const name =
    group.group === 'host'
      ? formatMessage(text.hostCrumb, { host: host.name ?? text.localHost })
      : text[group.title];
  return { name, icon: group.icon };
}

function CrumbLabel(props: {
  readonly crumb: Crumb;
  readonly state: SettingsPageState;
}): ReactNode {
  const { crumb } = props;
  return crumb.layer === undefined ? (
    <GroupLabel state={props.state} />
  ) : (
    <LayerLabel layer={crumb.layer} />
  );
}

function GroupLabel(props: { readonly state: SettingsPageState }): ReactNode {
  const { name, icon } = useGroupCrumb(props.state);
  return (
    <>
      <Icon name={icon} size={GROUP_ICON_SIZE} />
      {name}
    </>
  );
}

function LayerLabel(props: { readonly layer: SettingsLayer }): ReactNode {
  const display = useDisplayText();
  return display(useLayerTitle(props.layer));
}

/** 能点的一节：悬停写回到哪；上一节另写 Esc、⌘[ 也行。 */
function CrumbButton(props: {
  readonly crumb: Crumb;
  readonly state: SettingsPageState;
  readonly isPrevious: boolean;
  readonly onBack: (depth: number) => void;
}): ReactNode {
  const { crumb, state, isPrevious } = props;
  const text = useText(messages);
  const display = useDisplayText();
  const group = useGroupCrumb(state);
  const layerTitle = useLayerTitle(crumb.layer ?? EMPTY_LAYER);
  const place = crumb.layer === undefined ? group.name : display(layerTitle);
  const tip = formatMessage(isPrevious ? text.backToPrevious : text.backTo, { place });
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.crumb}
      title={tip}
      aria-label={tip}
      onClick={() => props.onBack(crumb.depth)}
    >
      <CrumbLabel crumb={crumb} state={state} />
    </button>
  );
}

const EMPTY_LAYER: SettingsLayer = {
  id: '',
  entryId: undefined,
  contents: [],
  isWaitingForHost: false,
};

/** 目录条右头：这一页跟谁走，悬停写存在哪（需求 0270）。总览页、搜索时不出。 */
function FollowsTag(props: { readonly pageId: string }): ReactNode {
  const { registry } = useSettingsRuntime();
  const text = useText(messages);
  const host = useSelectedHost();
  const follows = registry.followsOf(props.pageId);
  if (follows === undefined) {
    return null;
  }
  const isHost = follows === 'host';
  const tip = isHost
    ? formatMessage(text.followsHostTip, { host: host.name ?? text.localHost })
    : text.followsDeviceTip;
  return (
    <span className={styles.followsTag} title={tip}>
      {isHost ? <HostDot state={host.state} /> : null}
      {isHost ? text.followsHost : text.followsDevice}
    </span>
  );
}

function useShake(barRef: RefObject<HTMLElement | null>, shakeCount: number): void {
  useLayoutEffect(() => {
    const bar = barRef.current;
    if (shakeCount === 0 || bar === null || prefersReducedMotion()) {
      return;
    }
    const frames = SHAKE_STEPS.map((x) => ({ transform: `translateX(${String(x)}px)` }));
    bar.animate(frames, { duration: SHAKE_MS });
  }, [barRef, shakeCount]);
}

/** 中间收起来的那几节：点「…」列出来。 */
function ExpandButton(props: { readonly onExpand: () => void }): ReactNode {
  const text = useText(messages);
  return (
    <button
      type={PLAIN_BUTTON}
      className={styles.crumb}
      title={text.collapsedCrumbs}
      aria-label={text.collapsedCrumbs}
      onClick={props.onExpand}
    >
      {ELLIPSIS}
    </button>
  );
}

/** 搜索那一节说什么；不在搜时是 `null`。 */
export interface SearchCrumb {
  readonly query: string;
  readonly hitCount: number;
}

/** 搜索那一节：「搜索「x」 n 项」，后面一个 ×，点了清掉搜索（一审 S3）。 */
function SearchCrumbLabel(props: {
  readonly search: SearchCrumb;
  readonly onClear: () => void;
}): ReactNode {
  const { search } = props;
  const text = useText(messages);
  return (
    <>
      {formatMessage(text.searchCrumb, { query: search.query, n: search.hitCount })}
      <IconButton
        icon={CLEAR_ICON}
        iconSize={CLEAR_ICON_SIZE}
        label={text.clearSearch}
        className={styles.clearSearch}
        onClick={props.onClear}
      />
    </>
  );
}

/**
 * 目录条（需求 0270）：它就是这一层的标题，从组起每层一节；当前这节不能点，前面的点了退回那一层。太长时中间收成「…」，点它
 * 列出来，换了一层、换了页就收回去。搜索时最后多一节「搜索「x」 n 项 ×」，点 × 或前面任意一节都清掉搜索。`shakeCount` 变了
 * 晃一下（在总览页按 ⌘[）。
 */
export function SettingsBreadcrumb(props: {
  readonly state: SettingsPageState;
  readonly search: SearchCrumb | null;
  readonly shakeCount: number;
  readonly onBack: (depth: number) => void;
  readonly onClearSearch: () => void;
}): ReactNode {
  const { state, search, onBack } = props;
  const text = useText(messages);
  const barRef = useRef<HTMLElement>(null);
  useShake(barRef, props.shakeCount);
  const crumbs: Crumb[] = [
    { key: 'group', depth: 0 },
    ...state.layers.map((layer, index) => ({ key: layer.id, depth: index + 1, layer })),
  ];
  // 点开「…」时记下是对哪一串层点开的：换了一层、换了页，这一串就变了，自然收回去（一审 S4）
  const path = crumbs.map(({ key }) => key).join('/');
  const [expandedPath, setExpandedPath] = useState<string | null>(null);
  const isExpanded = expandedPath === path;
  const current = search === null ? crumbs.at(-1) : undefined;
  const clickable = search === null ? crumbs.slice(0, -1) : crumbs;
  const isCollapsed = !isExpanded && clickable.length + 1 > MAX_SHOWN;
  const hidden = isCollapsed ? clickable.slice(1, -1) : [];
  const pageId = state.where.kind === 'page' ? state.where.pageId : null;
  return (
    <nav
      ref={barRef}
      className={styles.breadcrumb}
      aria-label={text.breadcrumb}
      data-shake-count={props.shakeCount}
    >
      <ol className={styles.crumbs}>
        {clickable
          .filter((crumb) => !hidden.includes(crumb))
          .map((crumb, index) => (
            <li key={crumb.key}>
              {isCollapsed && index === 1 ? (
                <ExpandButton onExpand={() => setExpandedPath(path)} />
              ) : null}
              <CrumbButton
                crumb={crumb}
                state={state}
                isPrevious={crumb === clickable.at(-1)}
                onBack={onBack}
              />
            </li>
          ))}
        <li>
          <span className={styles.currentCrumb} aria-current={CURRENT_LOCATION}>
            {search === null ? null : (
              <SearchCrumbLabel search={search} onClear={props.onClearSearch} />
            )}
            {current === undefined ? null : <CrumbLabel crumb={current} state={state} />}
          </span>
        </li>
      </ol>
      {pageId === null || search !== null ? null : <FollowsTag pageId={pageId} />}
    </nav>
  );
}
