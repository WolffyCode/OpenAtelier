import {
  formatMessage,
  type Agent,
  type BackgroundWorkItem,
  type Subagent,
  type ChatRenderScope,
  type ChatSessionInfo,
  type ProviderChoice,
  type ProviderInfo,
  type QueueState,
  type UploadedFileAttachment,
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
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import { cliReadinessOf } from '../models/chat-choice.ts';
import { composerKeyAction } from '../models/chat-keys.ts';
import type { UploadedImages } from '../models/chat-attachments.ts';
import type { ChatPlace, ForkNotice } from '../models/chat-view-model.ts';
import { ROLES } from './aria.ts';
import { AttachButton } from './attach-button.tsx';
import { AttachmentChips } from './attachment-chips.tsx';
import { FixedPlace, PlaceStrip } from './chat-place.tsx';
import { ChatStarters } from './chat-starters.tsx';
import styles from './composer.module.css';
import { ComposerTracks } from './composer-tracks.tsx';
import { ContextRing } from './context-ring.tsx';
import { readPastedImages, type ClientFile } from './client-files.ts';
import { ForkNoticeView } from './fork-notice.tsx';
import { SuggestMenu } from './suggest-menu.tsx';
import { useSuggest, type Suggest, type SuggestSource } from './use-suggest.ts';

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
  readonly recallChoice: (providerId: string) => ProviderChoice | null;
  readonly recallCli: (cli: string) => ProviderChoice | null;
  readonly isRunning: boolean;
  readonly hasPending: boolean;
  /** 只读的页面、连不上后台时：能看不能发。 */
  readonly isDisabled: boolean;
  /** 这张卡里自己发过的消息，最新的在后。 */
  readonly sentTexts: readonly string[];
  /** 还没发过第一条：输入框上沿能换电脑和目录，下面有几个常用的开头。 */
  readonly isEmptyDraft: boolean;
  /** 现在该把焦点放进输入框：刚打开一个新对话时。 */
  readonly shouldTakeFocus: boolean;
  readonly onFocusTaken: () => void;
  readonly place: ChatPlace;
  /** 对话本身，用量圈从它取；新对话为 `null`。 */
  readonly agent: Agent | null;
  readonly backgroundWork: readonly BackgroundWorkItem[];
  readonly onStopWork: (itemId: string) => void;
  /** 这个对话的子 agent，收走了的不算。 */
  readonly subagents: readonly Subagent[];
  readonly onDismissSubagents: (subagentIds: readonly string[]) => void;
  /** 输入框里 `@`、`/` 的菜单要的。 */
  readonly suggest: SuggestSource;
  readonly queue: QueueState | null;
  /** 暂存的换 CLI 换成了什么（写在提示里）；没有时为 `null`。 */
  readonly switchTarget: string | null;
  /** 上一次没成的提示；没有时为 `null`。 */
  readonly error: ComposerError | null;
  readonly onTextChange: (text: string) => void;
  readonly onSend: (whileRunning: 'steer' | 'queue') => void;
  readonly onStop: () => void;
  /** 输入框空着、有请求等着时按的键先交给它；接了返回真。 */
  readonly onRequestKey: (key: string) => boolean;
  readonly onChoice: (choice: ProviderChoice) => void;
  readonly onCancelSwitch: () => void;
  /** 换目录；`null` 是不放项目。 */
  readonly onWorkspace: (workspaceId: WorkspaceId | null) => void;
  /** 经文件选择器选别的目录。 */
  readonly onPickWorkspace: () => void;
  /** 草稿上带着的那段历史（分叉来的）；没带时为 `null`。 */
  readonly forkSource: ForkNotice | null;
  /** 草稿上挑好的图片和文件，按挑的先后。 */
  readonly attachments: readonly UploadedFileAttachment[];
  /** 已经从 host 上读回来的图片。 */
  readonly images: UploadedImages;
  /** 经文件选择器挑图片（`true`）或文件（`false`）。 */
  readonly onAttach: (isImage: boolean) => void;
  /** 粘贴进来的图片：读完一次交上去。 */
  readonly onAttachData: (reading: Promise<readonly ClientFile[]>) => void;
  readonly onReadImage: (path: string) => void;
  readonly onDropAttachment: (id: string) => void;
  /** 不带那段历史了。 */
  readonly onDropForkHistory: () => void;
  /** 撤回一条排队的消息，文字放回输入框。 */
  readonly onEditQueued: (messageId: string) => void;
  /** 现在就发这一条和排在它前面的。 */
  readonly onPromoteQueued: (messageId: string) => void;
  readonly onCancelQueued: (messageId: string) => void;
}

const TOOLBAR = 'toolbar';
const ABOVE_INPUT = 'above-input';
const ATTACHMENTS = 'attachments';
const ADVANCED_ICON = 'sliders-horizontal';
const SEND_ICON = 'arrow-up';
const STOP_ICON = 'square';
const ICON_SIZE = 15;
const STOP_SIZE = 12;
const PLAIN_BUTTON = 'button';
const STEER = 'steer';
const QUEUE = 'queue';
// agent对话框声明的「排队」快捷键的 id（components.ts）
const QUEUE_SHORTCUT = 'queue';
// 控件按它找到输入框，量还剩多宽
const INPUT_BOX = { 'data-chat-input': '' };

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
          {item.attachments === undefined || item.attachments.length === 0 ? null : (
            <span className={styles.queueFiles}>
              {formatMessage(text.queueAttachments, { n: item.attachments.length })}
            </span>
          )}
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
      <ComposerTracks
        subagents={props.subagents}
        onDismissSubagents={props.onDismissSubagents}
        backgroundWork={props.backgroundWork}
        onStopWork={props.onStopWork}
      />
      <ForkNoticeView notice={props.forkSource} onDrop={props.onDropForkHistory} />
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
  if (props.isEmptyDraft) {
    const hints = {
      ready: text.draftHint,
      loading: text.providersLoadingHint,
      none: text.noCliAvailableHint,
    };
    return hints[cliReadinessOf(props.choice, props.providers)];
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
    const hasModifier = event.shiftKey || event.ctrlKey || event.metaKey || event.altKey;
    const isForRequest = props.hasPending && draft === '' && !hasModifier;
    if (isForRequest && !event.nativeEvent.isComposing && props.onRequestKey(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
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
      <IconButton
        icon={STOP_ICON}
        label={text.stop}
        iconSize={STOP_SIZE}
        className={joinClassNames(styles.send, styles.stop)}
        onClick={props.onStop}
      />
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

/** 刚打开新对话时把焦点放进输入框，放好了说一声。 */
function useWantedFocus(
  inputRef: RefObject<HTMLTextAreaElement | null>,
  shouldTakeFocus: boolean,
  onFocusTaken: () => void,
): void {
  useEffect(() => {
    if (shouldTakeFocus) {
      inputRef.current?.focus({ preventScroll: true });
      onFocusTaken();
    }
  }, [inputRef, shouldTakeFocus, onFocusTaken]);
}

/** 从外面往输入框里放字：控件在光标处插一段，点开头整句换上。 */
function useInputText(
  inputRef: RefObject<HTMLTextAreaElement | null>,
  draft: ReturnType<typeof useDraftText>,
) {
  return {
    insertText: (inserted: string) => {
      const start = inputRef.current?.selectionStart ?? draft.text.length;
      const end = inputRef.current?.selectionEnd ?? draft.text.length;
      draft.change(draft.text.slice(0, start) + inserted + draft.text.slice(end));
    },
    replaceText: (next: string) => {
      draft.change(next);
      inputRef.current?.focus({ preventScroll: true });
    },
  };
}

/**
 * 输入区：输入框上方的提示（暂存的切换、排队的消息、没发出去），输入框，下面一排（插件控件、高级配置、发送或停止），
 * 再下面一行（当前该知道的一句话）。还没发过第一条时输入框上沿是电脑和目录，发出以后缩到下面那行左边，只显示。
 */
export function ChatComposer(props: ComposerProps): ReactNode {
  const draft = useDraftText(props.draftText, props.onTextChange);
  useRestoreOnError(props.error?.text ?? null, props.draftText, draft);
  const send = (whileRunning: 'steer' | 'queue') => {
    // 新对话还没有能用的 CLI 时发不出去：字留在输入框里，下面那行写着为什么
    const canSend = cliReadinessOf(props.choice, props.providers) === 'ready';
    const isEmpty = draft.text.trim().length === 0 && props.attachments.length === 0;
    if (isEmpty || !canSend) {
      return;
    }
    draft.clearForSend();
    props.onSend(whileRunning);
  };
  // ⌃↩：运行中排到这一轮之后，没在跑时就是发；焦点在 agent对话框里哪儿都算（需求 0045）
  const { isRunning } = props;
  useShortcut(QUEUE_SHORTCUT, props.isDisabled ? undefined : () => send(isRunning ? QUEUE : STEER));
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useWantedFocus(inputRef, props.shouldTakeFocus, props.onFocusTaken);
  const { insertText, replaceText } = useInputText(inputRef, draft);
  const controlProps = {
    scope: props.scope,
    session: props.session,
    draftText: draft.text,
    choice: props.choice,
    isSwitchStaged: props.switchTarget !== null,
    providers: props.providers,
    recallChoice: props.recallChoice,
    recallCli: props.recallCli,
    actions: { insertText, setChoice: props.onChoice },
  };
  return (
    <div className={styles.composer}>
      <Notices {...props} onSend={send} />
      <ComposerControls slot={ABOVE_INPUT} {...controlProps} />
      <Tray
        composer={{ ...props, onSend: send }}
        draft={draft}
        inputRef={inputRef}
        controlProps={controlProps}
      />
      <BelowRow {...props} />
      {props.isEmptyDraft ? (
        <ChatStarters
          isHidden={props.place.workspaceId === null || draft.text !== ''}
          isDisabled={props.isDisabled}
          onPick={replaceText}
        />
      ) : null}
    </div>
  );
}

type ControlProps = Omit<ComponentProps<typeof ComposerControls>, 'slot'>;

/** 高级配置：先占位，有图标和字，点了没反应；放什么以后再定。 */
function AdvancedPlaceholder(): ReactNode {
  const text = useText(chatMessages);
  return (
    <span className={styles.advanced} title={text.advancedSettingsLater}>
      <Icon name={ADVANCED_ICON} size={ICON_SIZE} />
      <span className={styles.advancedName}>{text.advancedSettings}</span>
    </span>
  );
}

/** 输入框那一块：还没发过第一条时上沿是电脑和目录，下面是输入框本身。 */
function Tray(props: {
  readonly composer: ComposerProps;
  readonly draft: ReturnType<typeof useDraftText>;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly controlProps: ControlProps;
}): ReactNode {
  const { composer, inputRef } = props;
  return (
    <div className={joinClassNames(styles.tray, composer.isEmptyDraft && styles.trayOpen)}>
      {composer.isEmptyDraft ? (
        <PlaceStrip
          place={composer.place}
          isDisabled={composer.isDisabled}
          onPick={(workspaceId) => {
            composer.onWorkspace(workspaceId);
            // 选完目录接着打字
            inputRef.current?.focus({ preventScroll: true });
          }}
          onPickOther={composer.onPickWorkspace}
        />
      ) : null}
      <InputBox {...props} />
    </div>
  );
}

/** 在输入框里用 `@`、`/`：选了一项就换好文字，光标放到它后面。 */
function useSuggestInInput(
  draft: ReturnType<typeof useDraftText>,
  inputRef: RefObject<HTMLTextAreaElement | null>,
  source: SuggestSource,
): Suggest {
  const wantedCursorRef = useRef<number | null>(null);
  // 文字画进输入框以后光标才放得准
  useLayoutEffect(() => {
    const cursor = wantedCursorRef.current;
    if (cursor !== null) {
      wantedCursorRef.current = null;
      inputRef.current?.setSelectionRange(cursor, cursor);
    }
  });
  return useSuggest(draft.text, source, (next) => {
    wantedCursorRef.current = next.cursor;
    draft.change(next.text);
  });
}

/** 输入框本身：附件区、文字、下面一排（插件控件、高级配置、发送或停止）。 */
function InputBox(props: {
  readonly composer: ComposerProps;
  readonly draft: ReturnType<typeof useDraftText>;
  readonly inputRef: RefObject<HTMLTextAreaElement | null>;
  readonly controlProps: ControlProps;
}): ReactNode {
  const text = useText(chatMessages);
  const { composer, draft, controlProps } = props;
  const { isDisabled } = composer;
  const suggest = useSuggestInInput(draft, props.inputRef, composer.suggest);
  const onComposerKey = useComposerKeys(composer, draft.text, draft.change);
  const placeholder = placeholderOf(composer, text);
  return (
    <div
      className={joinClassNames(
        styles.inputBox,
        isDisabled && styles.disabled,
        composer.isRunning && !composer.hasPending && styles.running,
      )}
      {...INPUT_BOX}
    >
      <div className={styles.attachments}>
        <AttachmentChips
          files={composer.attachments}
          images={composer.images}
          onRead={composer.onReadImage}
          onDrop={composer.onDropAttachment}
        />
        <ComposerControls slot={ATTACHMENTS} {...controlProps} />
      </div>
      <textarea
        ref={props.inputRef}
        className={joinClassNames(styles.input, props.composer.isEmptyDraft && styles.roomy)}
        value={draft.text}
        placeholder={placeholder}
        aria-label={placeholder}
        disabled={isDisabled}
        rows={1}
        onChange={(event) => {
          draft.change(event.target.value);
          suggest.setCursor(event.target.selectionStart);
        }}
        onSelect={(event) => suggest.setCursor(event.currentTarget.selectionStart)}
        onKeyDown={(event) => (suggest.press(event) ? undefined : onComposerKey(event))}
        onPaste={(event) => {
          const reading = readPastedImages(event);
          if (reading !== null) {
            composer.onAttachData(reading);
          }
        }}
      />
      <SuggestMenu
        suggest={suggest}
        onRetry={() => composer.suggest.onLoadCommands(true)}
        onPickFolder={composer.onPickWorkspace}
      />
      <Toolbar composer={composer} draft={draft} controlProps={controlProps} />
    </div>
  );
}

/** 输入框下面那一排：附件、插件控件、高级配置、上下文圈、发送或停止。 */
function Toolbar(props: {
  readonly composer: ComposerProps;
  readonly draft: ReturnType<typeof useDraftText>;
  readonly controlProps: ControlProps;
}): ReactNode {
  const { composer, draft } = props;
  const { isDisabled } = composer;
  return (
    <div className={styles.toolbar}>
      <AttachButton isDisabled={isDisabled} onAttach={composer.onAttach} />
      <ComposerControls slot={TOOLBAR} {...props.controlProps} />
      <AdvancedPlaceholder />
      <span className={styles.toolbarGap} />
      <ContextRing agent={composer.agent} />
      <SendButton
        isRunning={composer.isRunning}
        isEmpty={draft.text.trim().length === 0 && composer.attachments.length === 0}
        isDisabled={isDisabled || composer.choice === null}
        onSend={() => composer.onSend(STEER)}
        onStop={composer.onStop}
      />
    </div>
  );
}

function BelowRow(props: ComposerProps): ReactNode {
  const text = useText(chatMessages);
  const hint = useHint(props, text);
  return (
    <div className={styles.below}>
      {props.isEmptyDraft ? null : <FixedPlace place={props.place} />}
      <span className={styles.hint}>{hint}</span>
    </div>
  );
}
