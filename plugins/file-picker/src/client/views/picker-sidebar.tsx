// 左栏：电脑（两台以上才出）、最近使用、个人收藏、位置、标签（Mac 上跟访达侧栏一样，需求 0060）；点一项进那个目录、
// 点标签列带它的项，正看着的那一项高亮
import type { FsTag, Place } from '@openatelier/sdk';
import { joinClassNames, subtleScrollbar } from '@openatelier/ui';
import type { MouseEvent, ReactNode } from 'react';
import type { PickerHost } from '../models/picker-session.ts';
import { useTextContext, type PickerViewProps } from './picker-hooks.ts';
import { Glyph, type GlyphName } from './picker-icons.tsx';
import styles from './picker.module.css';

const NAV_ROLE = 'navigation';
const BUTTON_TYPE = 'button';
// 照界面设计第 3 节：连了两台以上才出「电脑」一节
const MIN_HOSTS_TO_LIST = 2;

const PLACE_GLYPHS: Readonly<Record<Place['kind'], GlyphName>> = {
  home: 'home',
  desktop: 'desktop',
  documents: 'doc',
  downloads: 'download',
  applications: 'app',
  folder: 'folder',
  volume: 'disk',
  drive: 'disk',
  cloud: 'cloud',
  recent: 'clock',
};
const RECENT_GLYPH: GlyphName = 'clock';

// 左栏的项不拿焦点（也不在 Tab 顺序里）：点完以后键盘接着在目录内容、标签的列表上用
function keepFocus(event: MouseEvent): void {
  event.preventDefault();
}

function SidebarItem(props: {
  readonly icon: ReactNode;
  readonly label: string;
  readonly note?: string | undefined;
  readonly isCurrent: boolean;
  readonly isDisabled?: boolean | undefined;
  readonly title?: string | undefined;
  readonly className?: string | undefined;
  readonly onSelect: () => void;
}): ReactNode {
  return (
    <button
      type={BUTTON_TYPE}
      tabIndex={-1}
      className={joinClassNames(styles.sidebarItem, props.className)}
      aria-current={props.isCurrent}
      disabled={props.isDisabled}
      title={props.title ?? props.label}
      onMouseDown={keepFocus}
      onClick={props.onSelect}
    >
      {props.icon}
      <span className={styles.sidebarLabel}>{props.label}</span>
      {props.note === undefined ? null : <span className={styles.sidebarNote}>{props.note}</span>}
    </button>
  );
}

function Section(props: { readonly heading: string; readonly children: ReactNode }): ReactNode {
  return (
    <>
      <div className={styles.sidebarHeading}>{props.heading}</div>
      {props.children}
    </>
  );
}

function hostNote(host: PickerHost, text: ReturnType<typeof useTextContext>['text']): string {
  if (!host.isReachable) {
    return text.unreachableHost;
  }
  return host.isLocal ? text.localHost : text.remoteHost;
}

function Computers(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  if (state.hosts.length < MIN_HOSTS_TO_LIST) {
    return null;
  }
  const isLocked = state.options.lockHost === true;
  return (
    <Section heading={text.computers}>
      {state.hosts.map((host) => {
        const isOther = host.hostId !== state.hostId;
        return (
          <SidebarItem
            key={host.hostId}
            icon={<Glyph name={host.isLocal ? 'laptop' : 'desktop'} />}
            label={host.hostId}
            note={hostNote(host, text)}
            isCurrent={!isOther}
            isDisabled={isLocked && isOther}
            title={isLocked && isOther ? text.lockedHost : undefined}
            className={host.isReachable ? undefined : styles.offline}
            onSelect={() => void model.dispatch('switchHost', { hostId: host.hostId })}
          />
        );
      })}
    </Section>
  );
}

function PlaceList(
  props: PickerViewProps & { readonly heading: string; readonly places: readonly Place[] },
): ReactNode {
  const { model, state, places } = props;
  if (places.length === 0) {
    return null;
  }
  return (
    <Section heading={props.heading}>
      {places.map((place) => (
        <SidebarItem
          key={place.path}
          icon={<Glyph name={PLACE_GLYPHS[place.kind]} />}
          label={place.label}
          isCurrent={state.tagged === null && place.path === state.listing.path}
          onSelect={() => void model.dispatch('enter', { path: place.path })}
        />
      ))}
    </Section>
  );
}

function TagList(props: PickerViewProps & { readonly tags: readonly FsTag[] }): ReactNode {
  const { model, state, tags } = props;
  const { text } = useTextContext();
  if (tags.length === 0) {
    return null;
  }
  return (
    <Section heading={text.tags}>
      {tags.map((tag) => (
        <SidebarItem
          key={tag.name}
          icon={<span className={styles.tagDot} data-color={tag.color} />}
          label={tag.name}
          isCurrent={state.tagged?.tag === tag.name}
          onSelect={() => void model.dispatch('showTag', { tag: tag.name })}
        />
      ))}
    </Section>
  );
}

/** 左栏。 */
export function PickerSidebar(props: PickerViewProps): ReactNode {
  const { model, state } = props;
  const { text } = useTextContext();
  return (
    <nav
      role={NAV_ROLE}
      aria-label={text.favorites}
      className={joinClassNames(styles.sidebar, subtleScrollbar)}
    >
      <Computers model={model} state={state} />
      {state.recents.length === 0 ? null : (
        <Section heading={text.recents}>
          {state.recents.map((recent) => (
            <SidebarItem
              key={recent.path}
              icon={<Glyph name={RECENT_GLYPH} />}
              label={recent.name}
              title={recent.path}
              isCurrent={state.tagged === null && recent.path === state.listing.path}
              onSelect={() => void model.dispatch('enter', { path: recent.path })}
            />
          ))}
        </Section>
      )}
      <PlaceList
        model={model}
        state={state}
        heading={text.favorites}
        places={state.places?.favorites ?? []}
      />
      <PlaceList
        model={model}
        state={state}
        heading={text.locations}
        places={state.places?.locations ?? []}
      />
      <TagList model={model} state={state} tags={state.places?.tags ?? []} />
    </nav>
  );
}
