import {
  formatMessage,
  type ChatRenderScope,
  type ChatSessionInfo,
  type ProviderChoice,
  type ProviderInfo,
  type QueueState,
  type Workspace,
  type WorkspaceId,
} from '@openatelier/sdk';
import {
  ComposerControls,
  Icon,
  IconButton,
  joinClassNames,
  subtleScrollbar,
  useShortcut,
  useShortcutLabel,
  useText,
} from '@openatelier/ui';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { composerKeyAction } from '../models/chat-keys.ts';
import { ChatPopover } from './chat-popover.tsx';
import styles from './chat.module.css';
import { ROLES } from './aria.ts';

/** 输入框上方的红字。`canRetry` 为真时右边有「重试」：只有发送失败能原样再发一次。 */
export interface ComposerError {
  readonly text: string;
  readonly canRetry: boolean;
}

/** 输入区要的东西和能做的事。 */
export interface ComposerProps {
  readonly scope: ChatRenderScope;
  readonly session: ChatSessionInfo;
  readonly draftText: string;
  readonly choice: ProviderChoice | null;
  readonly providers: readonly ProviderInfo[] | null;
  readonly isRunning: boolean;
  readonly hasPending: boolean;
  /** 只读的页面、连不上后台时：能看不能发。 */
  readonly isDisabled: boolean;
  /** 这张卡里自己发过的消息，最新的在后。 */
  readonly sentTexts: readonly string[];
  readonly workspaces: readonly Workspace[];
  readonly workspaceId: WorkspaceId | null;
  readonly queue: QueueState | null;
  /** 暂存的换 CLI 换成了什么（写在提示里）；没有时为 `null`。 */
  readonly switchTarget: string | null;
  /** 上一次没成的提示；没有时为 `null`。 */
  readonly error: ComposerError | null;
  readonly onTextChange: (text: string) => void;
  readonly onSend: (whileRunning: 'steer' | 'queue') => void;
  readonly onStop: () => void;
  readonly onChoice: (choice: ProviderChoice) => void;
  readonly onCancelSwitch: () => void;
  /** 换位置；`null` 是不放项目。 */
  readonly onWorkspace: (workspaceId: WorkspaceId | null) => void;
  /** 撤回一条排队的消息，文字放回输入框。 */
  readonly onEditQueued: (messageId: string) => void;
  /** 现在就发这一条和排在它前面的。 */
  readonly onPromoteQueued: (messageId: string) => void;
  readonly onCancelQueued: (messageId: string) => void;
}

const TOOLBAR = 'toolbar';
const ABOVE_INPUT = 'above-input';
const ATTACHMENTS = 'attachments';
const SETTINGS_ICON = 'settings';
const SEND_ICON = 'arrow-up';
const STOP_ICON = 'square';
const FOLDER_ICON = 'folder';
const NO_PROJECT_ICON = 'minus';
const NO_PROJECT_KEY = 'no-project';
const CHEVRON_ICON = 'chevron-down';
const ICON_SIZE = 14;
const SMALL_ICON = 12;
const PLAIN_BUTTON = 'button';
const STEER = 'steer';
const QUEUE = 'queue';
// 对话卡声明的「排队」快捷键的 id（components.ts）
const QUEUE_SHORTCUT = 'queue';

/**
 * 输入框的文字：打字时先改自己这份，再交给共享的草稿；草稿那边变了（别处的输入框改了、没发出去被放回来）才跟过来。
 * 自己交出去的那几份回来时认得出来，不会把刚打的字盖回去。发出去时自己先清空，这次清空也算交出去的一份：
 * 「改成刚打的字」和「发出去被清空」常常在同一刻到，界面只看得到后一个。
 */
function useDraftText(draftText: string, onTextChange: (text: string) => void) {
  const [text, setText] = useState(draftText);
  const sentRef = useRef<string[]>([]);
  useEffect(() => {
    const echoAt = sentRef.current.indexOf(draftText);
    if (echoAt >= 0) {
      sentRef.current.splice(0, echoAt + 1);
      return;
    }
    sentRef.current = [];
    setText(draftText);
  }, [draftText]);
  const change = useCallback(
    (next: string) => {
      setText(next);
      sentRef.current.push(next);
      onTextChange(next);
    },
    [onTextChange],
  );
  const clearForSend = useCallback(() => {
    setText('');
    sentRef.current.push('');
  }, []);
  const resync = useCallback((next: string) => {
    sentRef.current = [];
    setText(next);
  }, []);
  return { text, change, clearForSend, resync };
}

interface LocationProps {
  readonly isDraft: boolean;
  readonly workspaces: readonly Workspace[];
  readonly workspaceId: WorkspaceId | null;
  readonly cwd: string | null;
  readonly isDisabled: boolean;
  readonly onWorkspace: (workspaceId: WorkspaceId | null) => void;
}

/** 位置下拉里的一项：一个项目目录，或者「不放项目」（`id` 为 `null`）。 */
interface LocationItem {
  readonly id: WorkspaceId | null;
  readonly name: string;
  readonly path: string | undefined;
}

// 「不放项目」排在最前：跟选目录对称，放不放都在同一个下拉里
function locationItemsOf(workspaces: readonly Workspace[], noProject: string): LocationItem[] {
  const projects = workspaces.map((workspace) => ({
    id: workspace.id,
    name: workspace.name,
    path: workspace.path,
  }));
  return [{ id: null, name: noProject, path: undefined }, ...projects];
}

function LocationPicker(props: LocationProps): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const current = props.workspaces.find((workspace) => workspace.id === props.workspaceId);
  const label = current?.name ?? props.cwd?.split('/').at(-1) ?? text.noProject;
  if (!props.isDraft) {
    return (
      <span className={styles.location} title={text.locationLocked}>
        <Icon name={FOLDER_ICON} size={SMALL_ICON} />
        {label}
      </span>
    );
  }
  return (
    <span className={styles.anchor}>
      <button
        type={PLAIN_BUTTON}
        className={joinClassNames(styles.location, styles.locationButton)}
        aria-label={text.location}
        aria-expanded={isOpen}
        disabled={props.isDisabled}
        onClick={() => setOpen(!isOpen)}
      >
        <Icon name={FOLDER_ICON} size={SMALL_ICON} />
        {label}
        <Icon name={CHEVRON_ICON} size={SMALL_ICON} />
      </button>
      <ChatPopover isOpen={isOpen} onClose={close} label={text.location} className={styles.menu}>
        {locationItemsOf(props.workspaces, text.noProject).map((item) => (
          <button
            key={item.id ?? NO_PROJECT_KEY}
            type={PLAIN_BUTTON}
            role={ROLES.menuItemRadio}
            aria-checked={item.id === props.workspaceId}
            className={joinClassNames(styles.menuItem, item.id === props.workspaceId && styles.on)}
            title={item.path}
            onClick={() => {
              props.onWorkspace(item.id);
              close();
            }}
          >
            <Icon name={item.id === null ? NO_PROJECT_ICON : FOLDER_ICON} size={SMALL_ICON} />
            {item.name}
          </button>
        ))}
      </ChatPopover>
    </span>
  );
}

function SettingsButton(props: { readonly isDisabled: boolean }): ReactNode {
  const text = useText(chatMessages);
  const [isOpen, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  return (
    <span className={styles.anchor}>
      <IconButton
        icon={SETTINGS_ICON}
        label={text.settings}
        iconSize={ICON_SIZE}
        disabled={props.isDisabled}
        onClick={() => setOpen(!isOpen)}
      />
      <ChatPopover isOpen={isOpen} onClose={close} label={text.settings}>
        <div className={styles.popoverNote}>{text.settingsLater}</div>
      </ChatPopover>
    </span>
  );
}

/** 排队的消息：每条右边「编辑 · 立即发 · 取消」。 */
function QueueNotice(props: {
  readonly queue: QueueState;
  readonly onEdit: (messageId: string) => void;
  readonly onPromote: (messageId: string) => void;
  readonly onCancel: (messageId: string) => void;
}): ReactNode {
  const text = useText(chatMessages);
  const { items } = props.queue;
  const actions = [
    { id: 'edit', label: text.queueEdit, run: props.onEdit },
    { id: 'promote', label: text.queuePromote, run: props.onPromote },
    { id: 'cancel', label: text.queueCancel, run: props.onCancel },
  ];
  return (
    <div className={joinClassNames(styles.queue, subtleScrollbar)}>
      <div className={styles.queueTitle}>{formatMessage(text.queueTitle, { n: items.length })}</div>
      {props.queue.held ? <div className={styles.queueHeld}>{text.queueHeld}</div> : null}
      {items.map((item) => (
        <div key={item.id} className={styles.queueItem}>
          <span className={styles.queueText}>{item.text}</span>
          <span className={styles.queueActions}>
            {actions.map((action) => (
              <button
                key={action.id}
                type={PLAIN_BUTTON}
                className={styles.linkButton}
                onClick={() => action.run(item.id)}
              >
                {action.label}
              </button>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

function Notices(props: ComposerProps): ReactNode {
  const text = useText(chatMessages);
  const { queue, switchTarget, error } = props;
  return (
    <>
      {switchTarget === null ? null : (
        <div className={styles.switchNotice}>
          <span>{formatMessage(text.switchNotice, { target: switchTarget })}</span>
          <button type={PLAIN_BUTTON} className={styles.linkButton} onClick={props.onCancelSwitch}>
            {text.cancelSwitch}
          </button>
        </div>
      )}
      {queue === null || queue.items.length === 0 ? null : (
        <QueueNotice
          queue={queue}
          onEdit={props.onEditQueued}
          onPromote={props.onPromoteQueued}
          onCancel={props.onCancelQueued}
        />
      )}
      {error === null ? null : (
        <div className={styles.sendError} role={ROLES.alert}>
          <span>{error.text}</span>
          {error.canRetry ? (
            <button
              type={PLAIN_BUTTON}
              className={styles.linkButton}
              onClick={() => props.onSend(STEER)}
            >
              {text.retry}
            </button>
          ) : null}
        </div>
      )}
    </>
  );
}

/** 输入框下面那行右边的一句；运行中那句里「排队」的键从快捷键模型取，用户设成不用了就不提它。 */
function useHint(props: ComposerProps, text: ReturnType<typeof chatMessages.pick>): string {
  const queueKey = useShortcutLabel(QUEUE_SHORTCUT);
  if (props.session.isDraft) {
    return text.draftHint;
  }
  if (props.hasPending) {
    return text.pendingHint;
  }
  if (!props.isRunning) {
    return '';
  }
  return queueKey === undefined
    ? text.runningHintWithoutQueue
    : formatMessage(text.runningHint, { queue: queueKey });
}

function placeholderOf(props: ComposerProps, text: ReturnType<typeof chatMessages.pick>): string {
  if (props.session.isDraft) {
    return text.placeholderDraft;
  }
  return props.hasPending ? text.placeholderPending : text.placeholderLive;
}

/** 输入框自己的按键对应的事：发、停止、离开输入框、翻出上一条；排队是声明的快捷键，在 ChatComposer 里接。 */
function useComposerKeys(props: ComposerProps, draft: string, setDraft: (text: string) => void) {
  const { isRunning, onSend, onStop } = props;
  const isEmpty = draft.trim() === '';
  return (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const action = composerKeyAction({
      key: event.key,
      isShift: event.shiftKey,
      isControl: event.ctrlKey,
      isMeta: event.metaKey,
      isAlt: event.altKey,
      isComposing: event.nativeEvent.isComposing,
      isRunning,
      isTextEmpty: draft === '',
      hasPopover: false,
    });
    if (action === null) {
      return;
    }
    // 处理了的键不往外传：Esc 不会还原放大的卡，↩ 不会被卡片的快捷键接走
    event.preventDefault();
    event.stopPropagation();
    const effects: Record<NonNullable<typeof action>, () => void> = {
      send: () => (isEmpty ? undefined : onSend(STEER)),
      stop: onStop,
      blur: () => event.currentTarget.blur(),
      recallLast: () => setDraft(props.sentTexts.at(-1) ?? ''),
      closePopover: () => undefined,
    };
    effects[action]();
  };
}

function SendButton(props: {
  readonly isRunning: boolean;
  readonly isEmpty: boolean;
  readonly isDisabled: boolean;
  readonly onSend: () => void;
  readonly onStop: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  if (props.isRunning && props.isEmpty) {
    return (
      <IconButton icon={STOP_ICON} label={text.stop} iconSize={ICON_SIZE} onClick={props.onStop} />
    );
  }
  return (
    <IconButton
      icon={SEND_ICON}
      label={text.send}
      iconSize={ICON_SIZE}
      className={styles.send}
      disabled={props.isDisabled || props.isEmpty}
      onClick={props.onSend}
    />
  );
}

/**
 * 输入区：输入框上方的提示（暂存的切换、排队的消息、没发出去），输入框，下面一排（插件控件、⚙、发送或停止），
 * 再下面一行（位置、当前该知道的一句话）。
 */
/**
 * 没发出去：文字已经放回共享的草稿，可「清空」和「放回」常在同一刻到，输入框看不到变化。出现失败提示的那一刻，
 * 输入框是空的就从草稿把字拿回来；同一次失败只拿一次，免得盖掉用户之后自己清空的。
 */
function useRestoreOnError(
  error: string | null,
  draftText: string,
  draft: ReturnType<typeof useDraftText>,
) {
  const handledErrorRef = useRef<string | null>(null);
  const { text, resync } = draft;
  useEffect(() => {
    if (error === handledErrorRef.current) {
      return;
    }
    handledErrorRef.current = error;
    if (error !== null && text.length === 0) {
      resync(draftText);
    }
  }, [error, draftText, text, resync]);
}

export function ChatComposer(props: ComposerProps): ReactNode {
  const draft = useDraftText(props.draftText, props.onTextChange);
  useRestoreOnError(props.error?.text ?? null, props.draftText, draft);
  const send = (whileRunning: 'steer' | 'queue') => {
    if (draft.text.trim().length === 0) {
      return;
    }
    draft.clearForSend();
    props.onSend(whileRunning);
  };
  // ⌃↩：运行中排到这一轮之后，没在跑时就是发；焦点在对话卡里哪儿都算（需求 0045）
  const { isRunning } = props;
  useShortcut(QUEUE_SHORTCUT, props.isDisabled ? undefined : () => send(isRunning ? QUEUE : STEER));
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const insertText = (inserted: string) => {
    const start = inputRef.current?.selectionStart ?? draft.text.length;
    const end = inputRef.current?.selectionEnd ?? draft.text.length;
    draft.change(draft.text.slice(0, start) + inserted + draft.text.slice(end));
  };
  const controlProps = {
    scope: props.scope,
    session: props.session,
    draftText: draft.text,
    choice: props.choice,
    providers: props.providers,
    actions: { insertText, setChoice: props.onChoice },
  };
  return (
    <div className={styles.composer}>
      <Notices {...props} onSend={send} />
      <ComposerControls slot={ABOVE_INPUT} {...controlProps} />
      <InputBox
        composer={{ ...props, onSend: send }}
        draft={draft}
        inputRef={inputRef}
        controlProps={controlProps}
      />
      <BelowRow {...props} />
    </div>
  );
}

type ControlProps = Omit<ComponentProps<typeof ComposerControls>, 'slot'>;

/** 输入框本身：附件区、文字、下面一排（插件控件、⚙、发送或停止）。 */
function InputBox(props: {
  readonly composer: ComposerProps;
  readonly draft: ReturnType<typeof useDraftText>;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly controlProps: ControlProps;
}): ReactNode {
  const text = useText(chatMessages);
  const { composer, draft, controlProps } = props;
  const { isDisabled } = composer;
  const onKeyDown = useComposerKeys(composer, draft.text, draft.change);
  const placeholder = placeholderOf(composer, text);
  return (
    <div className={joinClassNames(styles.inputBox, isDisabled && styles.disabled)}>
      <div className={styles.attachments}>
        <ComposerControls slot={ATTACHMENTS} {...controlProps} />
      </div>
      <textarea
        ref={props.inputRef}
        className={joinClassNames(styles.input, subtleScrollbar)}
        value={draft.text}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={isDisabled}
        rows={2}
        onChange={(event) => draft.change(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <div className={styles.toolbar}>
        <ComposerControls slot={TOOLBAR} {...controlProps} />
        <SettingsButton isDisabled={isDisabled} />
        <span className={styles.toolbarGap} />
        <SendButton
          isRunning={composer.isRunning}
          isEmpty={draft.text.trim().length === 0}
          isDisabled={isDisabled}
          onSend={() => composer.onSend(STEER)}
          onStop={composer.onStop}
        />
      </div>
    </div>
  );
}

function BelowRow(props: ComposerProps): ReactNode {
  const text = useText(chatMessages);
  const hint = useHint(props, text);
  return (
    <div className={styles.below}>
      <LocationPicker
        isDraft={props.session.isDraft}
        workspaces={props.workspaces}
        workspaceId={props.workspaceId}
        cwd={props.session.cwd}
        isDisabled={props.isDisabled}
        onWorkspace={props.onWorkspace}
      />
      <span className={styles.hint}>{hint}</span>
    </div>
  );
}
