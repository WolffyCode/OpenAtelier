import { formatMessage, shortPathOf, type WorkspaceId } from '@openatelier/sdk';
import { Icon, joinClassNames, useText } from '@openatelier/ui';
import { useCallback, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import type { ChatPlace } from '../models/chat-view-model.ts';
import { placeGroupsOf } from '../models/place-groups.ts';
import { ROLES } from './aria.ts';
import { ChatPopover } from './chat-popover.tsx';
import styles from './composer.module.css';
import { PickerColumns, type PickerColumn, type PickerItem } from './picker-columns.tsx';
import pickerStyles from './picker.module.css';

const PLAIN_BUTTON = 'button';
const HOST_ICON = 'laptop';
const FOLDER_ICON = 'folder';
const CHAT_ICON = 'messages-square';
const CHEVRON = 'chevron-down';
const ADD_ICON = 'plus';
const ICON_SIZE = 15;
const FIXED_ICON = 12;
const SMALL_ICON = 11;
const SEPARATOR = '/';
const HOST_COLUMN = 'host';
const FOLDER_COLUMN = 'folder';
const CHAT_ONLY = 'chat-only';

type PlaceColumn = typeof HOST_COLUMN | typeof FOLDER_COLUMN;

/** 目录的名字：认得的用它自己的名字，不带目录的对话写「不放项目」，列表还没到时取路径最后一段。 */
function folderNameOf(place: ChatPlace, text: ChatText): string {
  const { cwd } = place;
  const workspace = place.workspaces.find((each) =>
    cwd === null ? each.id === place.workspaceId : each.path === cwd,
  );
  if (workspace !== undefined) {
    return workspace.kind === 'private' ? text.noProject : workspace.name;
  }
  return cwd?.split(SEPARATOR).at(-1) ?? text.noProject;
}

/** 对话开始以后：只显示在哪，不能换。 */
export function FixedPlace(props: { readonly place: ChatPlace }): ReactNode {
  const text = useText(chatMessages);
  const { place } = props;
  return (
    <span className={styles.fixedPlace} title={text.locationLocked}>
      <Icon name={HOST_ICON} size={FIXED_ICON} />
      <span>{place.hostName ?? text.localHost}</span>
      <span className={styles.slash}>{SEPARATOR}</span>
      <span className={styles.placeName}>{folderNameOf(place, text)}</span>
    </span>
  );
}

function folderItems(place: ChatPlace, query: string, text: ChatText): PickerItem[] {
  const groups = placeGroupsOf(place.workspaces, { query, homePath: place.homePath });
  const folders = groups.flatMap((group) =>
    group.workspaces.map((workspace, index) => ({
      id: workspace.id,
      label: workspace.name,
      isSelected: workspace.id === place.workspaceId,
      title: workspace.path,
      heading: index === 0 ? group.parent : undefined,
      lead: <Icon name={FOLDER_ICON} size={ICON_SIZE} />,
    })),
  );
  return [
    ...folders,
    {
      id: CHAT_ONLY,
      label: text.noProject,
      isSelected: place.workspaceId === null,
      heading: text.placeChatOnly,
      lead: <Icon name={CHAT_ICON} size={ICON_SIZE} />,
    },
  ];
}

function placeColumnsOf(
  place: ChatPlace,
  search: { readonly query: string; readonly onChange: (query: string) => void },
  text: ChatText,
): readonly PickerColumn[] {
  const host = {
    id: HOST_COLUMN,
    label: place.hostName ?? text.localHost,
    isSelected: true,
    lead: <Icon name={HOST_ICON} size={ICON_SIZE} />,
    tail: (
      <span
        className={joinClassNames(pickerStyles.online, !place.isHostOnline && pickerStyles.offline)}
      />
    ),
  };
  return [
    { id: HOST_COLUMN, title: text.placeHost, items: [host] },
    {
      id: FOLDER_COLUMN,
      title: text.placeFolder,
      items: folderItems(place, search.query, text),
      search: { value: search.query, placeholder: text.placeSearch, onChange: search.onChange },
    },
  ];
}

interface PlaceActions {
  /** 换目录；`null` 是不放项目。 */
  readonly onPick: (workspaceId: WorkspaceId | null) => void;
  readonly onPickOther: () => void;
}

/** 弹层里的内容：先电脑、再目录，底下是「选别的目录」。选了目录就关。 */
function PlaceBody(
  props: PlaceActions & {
    readonly place: ChatPlace;
    readonly column: PlaceColumn;
    readonly onColumn: (column: PlaceColumn) => void;
    readonly onClose: () => void;
  },
): ReactNode {
  const text = useText(chatMessages);
  const { place, onClose } = props;
  const [query, setQuery] = useState('');
  const pick = (columnId: string, itemId: string) => {
    if (columnId === HOST_COLUMN) {
      props.onColumn(FOLDER_COLUMN);
      return;
    }
    props.onPick(place.workspaces.find((workspace) => workspace.id === itemId)?.id ?? null);
    onClose();
  };
  const pickOther = () => {
    onClose();
    props.onPickOther();
  };
  return (
    <>
      <PickerColumns
        columns={placeColumnsOf(place, { query, onChange: setQuery }, text)}
        activeId={props.column}
        isSingle={false}
        className={pickerStyles.placeColumns}
        onPick={pick}
      />
      <div className={pickerStyles.footer}>
        <button type={PLAIN_BUTTON} className={pickerStyles.footerButton} onClick={pickOther}>
          <Icon name={ADD_ICON} size={ICON_SIZE} />
          {formatMessage(text.placeOther, { host: place.hostName ?? text.localHost })}
        </button>
      </div>
    </>
  );
}

/**
 * 草稿时输入框上沿的一条：哪台电脑的哪个目录，后面是完整路径。点开两栏，先电脑、再这台电脑上的目录；
 * 要的不在里面，经文件选择器选别的。
 */
export function PlaceStrip(
  props: PlaceActions & { readonly place: ChatPlace; readonly isDisabled: boolean },
): ReactNode {
  const text = useText(chatMessages);
  const { place } = props;
  const [column, setColumn] = useState<PlaceColumn | null>(null);
  const close = useCallback(() => setColumn(null), []);
  const folderIcon = place.workspaceId === null ? CHAT_ICON : FOLDER_ICON;
  const hostName = place.hostName ?? text.localHost;
  const segments = [
    { id: HOST_COLUMN, icon: HOST_ICON, label: hostName, title: text.placeHost },
    {
      id: FOLDER_COLUMN,
      icon: folderIcon,
      label: folderNameOf(place, text),
      title: text.placeFolder,
    },
  ] as const;
  return (
    <div className={styles.place}>
      <div role={ROLES.group} aria-label={text.placePicker} className={styles.placeButtons}>
        {segments.map((segment) => (
          <button
            key={segment.id}
            type={PLAIN_BUTTON}
            className={styles.placeButton}
            title={segment.title}
            aria-expanded={column === segment.id}
            disabled={props.isDisabled}
            onClick={() => setColumn(column === segment.id ? null : segment.id)}
          >
            <Icon name={segment.icon} size={ICON_SIZE} />
            <span className={styles.placeName}>{segment.label}</span>
            <Icon name={CHEVRON} size={SMALL_ICON} />
          </button>
        ))}
        <ChatPopover isOpen={column !== null} onClose={close} label={text.placePicker}>
          <PlaceBody
            place={place}
            column={column ?? FOLDER_COLUMN}
            onColumn={setColumn}
            onClose={close}
            onPick={props.onPick}
            onPickOther={props.onPickOther}
          />
        </ChatPopover>
      </div>
      <span className={styles.placePath}>
        {place.cwd === null
          ? null
          : shortPathOf(place.cwd, { cwd: null, homePath: place.homePath })}
      </span>
    </div>
  );
}
