import {
  formatMessage,
  type BackgroundWorkItem,
  type ClipboardErrorCode,
  type ModelHandleOf,
} from '@openatelier/sdk';
import {
  Button,
  Icon,
  joinClassNames,
  useModelState,
  useText,
  type ViewProps,
} from '@openatelier/ui';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { chatMessages, type ChatText } from '../../../i18n/chat-messages.ts';
import { uploadedFilesOf } from '../models/chat-attachments.ts';
import type { ForkFailure } from '../models/chat-fork.ts';
import type { chatModel, ChatState } from '../models/chat.ts';
import { completeChoice, currentChoiceOf, recallCliChoice } from '../models/chat-choice.ts';
import { sentTextsOf, sessionInfoOf } from '../models/chat-session.ts';
import { timelineRowsOf } from '../models/chat-timeline.ts';
import { workspaceIdOf } from '../models/composer-lookups.ts';
import { rewindOptionsOf } from '../models/rewind.ts';
import {
  chatFrameOf,
  chatPlaceOf,
  choiceLabelOf,
  composerDataOf,
  forkNoticeOf,
  hasTimelineItems,
  type ChatFrame,
} from '../models/chat-view-model.ts';
import { ChatBannerView } from './chat-banner.tsx';
import { ChatComposer, type ComposerError } from './chat-composer.tsx';
import { ChatDock, useRequestKeys, type RequestHandlers } from './chat-dock.tsx';
import { ChatRenameBar } from './chat-rename.tsx';
import { ChatTimeline } from './chat-timeline.tsx';
import type { ClientFile } from './client-files.ts';
import { FileDropBackdrop, useFileDrop } from './file-drop.tsx';
import type { RowContext } from './chat-timeline-rows.tsx';
import styles from './chat.module.css';
import { useSlideOnLayoutChange } from './use-slide.ts';
import type { SuggestSource } from './use-suggest.ts';
import { errorTextOf } from '../models/error-text.ts';

type ChatHandle = ModelHandleOf<typeof chatModel>;

type Run = (action: Promise<unknown>) => void;

/** 加附件失败时，原因前面写明是加附件没成。 */
function explainAttachFailure(action: Promise<unknown>, text: ChatText): Promise<unknown> {
  return action.catch((error: unknown) => {
    throw new Error(formatMessage(text.attachmentFailed, { reason: errorTextOf(error) }));
  });
}

/** 粘贴、拖进来的文件读完以后一次交上去；一个都没读到（只拖了文件夹、空文件）就不交。 */
function attachReadFiles(
  model: ChatHandle,
  reading: Promise<readonly ClientFile[]>,
): Promise<unknown> {
  return reading.then((files) =>
    files.length === 0 ? undefined : model.dispatch('attachData', { files: [...files] }),
  );
}

const PROVIDER_RETRY_MS = 2000;
const LOADING = 'loading';
const EMPTY_LAYOUT = 'empty';
const TALK_LAYOUT = 'talk';
const ARCHIVE_ICON = 'archive';
const ICON_SIZE = 15;
const NO_WORK: readonly BackgroundWorkItem[] = [];

/** CLI 列表里还有在加载的（刚启动时探测没做完），隔一会儿重新取一次，直到都加载完。 */
function useProviderRefresh(
  providers: ChatState['sources']['providers'],
  refresh: () => void,
): void {
  // 每次取回来都是新的一份：还在加载就再约下一次
  useEffect(() => {
    const isLoading = providers?.some((provider) => provider.status === LOADING) === true;
    if (!isLoading) {
      return undefined;
    }
    const timer = setTimeout(refresh, PROVIDER_RETRY_MS);
    return () => clearTimeout(timer);
  }, [providers, refresh]);
}

/** 拷贝没写进剪贴板时输入框上方那句：按失败码各说各的。 */
function copyFailureText(failure: ClipboardErrorCode, text: ChatText): string {
  const texts: Readonly<Record<ClipboardErrorCode, string>> = {
    UNAVAILABLE: text.copyUnavailable,
    PERMISSION_DENIED: text.copyDenied,
    INTERNAL: text.copyFailed,
  };
  return texts[failure];
}

/** 调命令：失败的原因写在输入框上方，下一次操作时清掉；拷贝没写进剪贴板、分叉没成也写在这里。 */
function useCommands(model: ChatHandle, text: ChatText, forkFailure: ForkFailure | null) {
  const [actionError, setActionError] = useState<string | null>(null);
  // 分叉命令只发起、不等分完，没成的原因由模型记下；新的一次才写，卡重新画出来时不把旧的再翻出来
  const shownForkFailureRef = useRef(forkFailure?.count ?? 0);
  useEffect(() => {
    if (forkFailure === null || forkFailure.count === shownForkFailureRef.current) {
      return;
    }
    shownForkFailureRef.current = forkFailure.count;
    setActionError(forkFailure.reason);
  }, [forkFailure]);
  const run: Run = (action) => {
    setActionError(null);
    action.catch((error: unknown) => setActionError(errorTextOf(error)));
  };
  const copy = (copied: string) => {
    setActionError(null);
    // 写成了什么都不动：拷贝可能排在一条后来没成的命令后面，那条的原因不能被抹掉（原来写剪贴板成了也不碰它）
    void model.dispatch('copyText', { text: copied }).then(
      ({ failure }) => {
        if (failure !== null) {
          setActionError(copyFailureText(failure, text));
        }
      },
      (error: unknown) => setActionError(errorTextOf(error)),
    );
  };
  const handlers: RequestHandlers = {
    approve: (requestId, actionId) =>
      run(
        model.dispatch('approve', actionId === undefined ? { requestId } : { requestId, actionId }),
      ),
    deny: (requestId, reason) =>
      run(model.dispatch('deny', reason === undefined ? { requestId } : { requestId, reason })),
    answer: (requestId, input) => run(model.dispatch('answer', { requestId, input: { ...input } })),
  };
  return { actionError, run, copy, handlers };
}

function Timeline(props: {
  readonly state: ChatState;
  readonly frame: ChatFrame;
  readonly context: RowContext;
  readonly onLoadOlder: () => void;
}): ReactNode {
  const { state, frame } = props;
  const items = state.conversation?.window.items;
  const { expandedKeys } = state;
  const { isRunning } = frame;
  const isWaitingForUser = frame.pending.length > 0;
  const startedAt = frame.agent?.activeTurn?.startedAt ?? null;
  const rows = useMemo(
    () =>
      timelineRowsOf({
        items: items ?? [],
        isRunning,
        isWaitingForUser,
        runningSince: startedAt === null ? null : Date.parse(startedAt),
        expandedKeys,
      }),
    [items, isRunning, isWaitingForUser, startedAt, expandedKeys],
  );
  return (
    <ChatTimeline
      rows={rows}
      context={props.context}
      hasOlder={state.conversation?.window.hasOlder ?? false}
      isLoadingOlder={state.conversation?.window.isLoadingOlder ?? false}
      isDimmed={frame.isTimelineDimmed}
      onLoadOlder={props.onLoadOlder}
    />
  );
}

interface ComposerOwnProps {
  readonly state: ChatState;
  readonly frame: ChatFrame;
  readonly actionError: string | null;
  readonly run: Run;
  readonly model: ChatHandle;
  readonly onRequestKey: (key: string) => boolean;
}

/** 输入框上方的红字：命令没成只写原因，发送失败还能原样再发一次。 */
function composerErrorOf(props: ComposerOwnProps, text: ChatText): ComposerError | null {
  if (props.actionError !== null) {
    return { text: props.actionError, canRetry: false };
  }
  const { sendError } = props.state;
  if (sendError === null) {
    return null;
  }
  const template = props.frame.agent === null ? text.createFailed : text.sendFailed;
  return { text: formatMessage(template, { reason: sendError }), canRetry: true };
}

/** `@`、`/` 的菜单要的：发起查询的两个函数不变，免得每次重画都重新查。 */
function useSuggestSource(state: ChatState, model: ChatHandle): SuggestSource {
  const actions = useMemo(
    () => ({
      onSearchFiles: (query: string) => void model.dispatch('searchFiles', { query }),
      onLoadCommands: (isRetry: boolean) => void model.dispatch('loadCommands', { isRetry }),
    }),
    [model],
  );
  return {
    lookups: state.lookups,
    hasWorkspace: workspaceIdOf(state) !== null,
    hasCli: currentChoiceOf(state.conversation) !== null,
    isLive: (state.conversation?.agent ?? null) !== null,
    ...actions,
  };
}

function Composer(props: ComposerOwnProps): ReactNode {
  const text = useText(chatMessages);
  const { state, frame, model, run } = props;
  const data = composerDataOf(state);
  const suggest = useSuggestSource(state, model);
  const { providers, recentAgents } = state.sources;
  return (
    <ChatComposer
      scope={state.renderScope}
      session={sessionInfoOf(state)}
      draftText={data.draftText}
      choice={data.choice}
      providers={providers}
      recallChoice={(provider) => completeChoice({ provider }, providers, recentAgents)}
      recallCli={(cli) => recallCliChoice(cli, providers, recentAgents)}
      isRunning={frame.isRunning}
      hasPending={frame.pending.length > 0}
      isDisabled={frame.isInputDisabled}
      sentTexts={sentTextsOf(state)}
      isEmptyDraft={frame.isEmptyDraft}
      shouldTakeFocus={state.isInputWanted && !frame.isInputDisabled}
      onFocusTaken={() => run(model.dispatch('settleInputFocus', {}))}
      place={chatPlaceOf(state)}
      agent={frame.agent}
      backgroundWork={state.conversation?.backgroundWork ?? NO_WORK}
      onStopWork={(itemId) => run(model.dispatch('stopBackgroundWork', { itemId }))}
      subagents={data.subagents}
      onDismissSubagents={(subagentIds) =>
        run(model.dispatch('dismissSubagents', { subagentIds: [...subagentIds] }))
      }
      suggest={suggest}
      queue={data.queue}
      switchTarget={data.stagedSwitch === null ? null : choiceLabelOf(data.stagedSwitch, providers)}
      error={composerErrorOf(props, text)}
      onTextChange={(draftText) => run(model.dispatch('setDraftText', { text: draftText }))}
      onSend={(whileRunning) => run(model.dispatch('send', { whileRunning }))}
      onStop={() => run(model.dispatch('stop', {}))}
      onRequestKey={props.onRequestKey}
      onChoice={(choice) => run(model.dispatch('setChoice', choice))}
      onCancelSwitch={() => run(model.dispatch('cancelSwitch', {}))}
      onWorkspace={(workspaceId) => run(model.dispatch('setDraftWorkspace', { workspaceId }))}
      onPickWorkspace={() => run(model.dispatch('pickDraftWorkspace', {}))}
      forkSource={forkNoticeOf(state)}
      attachments={uploadedFilesOf(state.conversation?.draft.attachments ?? [])}
      images={state.images}
      onAttach={(isImage) =>
        run(explainAttachFailure(model.dispatch('attachFiles', { isImage }), text))
      }
      onAttachData={(reading) => run(explainAttachFailure(attachReadFiles(model, reading), text))}
      onReadImage={(path) => run(model.dispatch('readImage', { path }))}
      onDropAttachment={(id) => run(model.dispatch('dropAttachment', { id }))}
      onDropForkHistory={() => run(model.dispatch('dropForkHistory', {}))}
      onEditQueued={(messageId) => run(model.dispatch('editQueued', { messageId }))}
      onPromoteQueued={(messageId) => run(model.dispatch('promoteQueued', { messageId }))}
      onCancelQueued={(messageId) => run(model.dispatch('cancelQueued', { messageId }))}
    />
  );
}

/** 归档的对话：输入框的位置说明只能看，右边一个「恢复」。 */
function ArchivedBar(props: { readonly onUnarchive: () => void }): ReactNode {
  const text = useText(chatMessages);
  return (
    <div className={styles.archived}>
      <Icon name={ARCHIVE_ICON} size={ICON_SIZE} />
      <span>{text.archived}</span>
      <Button onClick={props.onUnarchive}>{text.unarchive}</Button>
    </div>
  );
}

function rowContextOf(view: {
  readonly state: ChatState;
  readonly model: ChatHandle;
  readonly run: Run;
  readonly copy: (copied: string) => void;
  /** 已归档、只读、连不上时不出分叉。 */
  readonly canFork: boolean;
}): RowContext {
  const { state, model, run } = view;
  return {
    scope: state.renderScope,
    session: sessionInfoOf(state),
    provider: currentChoiceOf(state.conversation)?.provider ?? '',
    expandedKeys: state.expandedKeys,
    steeredMessageIds: state.steeredMessageIds,
    onExpand: (key, isExpanded) => run(model.dispatch('setExpanded', { key, isExpanded })),
    onCopy: view.copy,
    onStop: () => run(model.dispatch('stop', {})),
    rewind: rewindOptionsOf(
      state.conversation?.agent ?? null,
      state.conversation?.window.items ?? [],
    ),
    onRewind: (messageId, mode) => run(model.dispatch('rewind', { messageId, mode })),
    subagents: state.conversation?.subagents ?? null,
    watchedSubagentIds: Object.keys(state.subagentTimelines),
    subagentTimelines: state.subagentTimelines,
    onWatchSubagent: (subagentId, isWatched) =>
      run(model.dispatch('watchSubagent', { subagentId, isWatched })),
    canFork: view.canFork,
    images: state.images,
    onReadImage: (path) => run(model.dispatch('readImage', { path })),
    forkingBoundaries: state.forkingBoundaries,
    onFork: (boundary, isNewCard) => {
      const forking = model.dispatch('fork', { boundary, isNewCard });
      run(forking);
      // 失败的原因 run 已经写到输入框上方；交回去的只告诉按钮「命令回来了」
      return forking.then(
        () => undefined,
        () => undefined,
      );
    },
  };
}

/**
 * 中间那一块：空对话是一句标题，发过以后是时间线；对话不在了、又没有时间线时写为什么、怎么办（需求 0136），
 * 不摆空对话的样子。
 */
function Body(props: {
  readonly state: ChatState;
  readonly frame: ChatFrame;
  readonly context: RowContext;
  readonly onLoadOlder: () => void;
}): ReactNode {
  const text = useText(chatMessages);
  if (props.frame.isMissing && !hasTimelineItems(props.state)) {
    return <p className={styles.missingHint}>{text.missingHint}</p>;
  }
  if (!props.frame.isEmptyDraft) {
    return <Timeline {...props} />;
  }
  return (
    <div className={styles.hero}>
      <h1>{text.emptyDraft}</h1>
    </div>
  );
}

/** 底下的输入那一格：对话不在了什么都不放（发不了，放着只会误导），归档了是取消归档那一条，平时是输入区。 */
function InputArea(props: ComposerOwnProps): ReactNode {
  const { frame, model, run } = props;
  if (frame.isMissing) {
    return null;
  }
  if (frame.isArchived) {
    return <ArchivedBar onUnarchive={() => run(model.dispatch('unarchive', {}))} />;
  }
  return <Composer {...props} />;
}

/** 顶上临时出来的：连接和服务的横幅、改名输入框。 */
function TopBars(props: {
  readonly state: ChatState;
  readonly frame: ChatFrame;
  readonly model: ChatHandle;
  readonly run: Run;
}): ReactNode {
  const { state, frame, model, run } = props;
  return (
    <>
      <ChatBannerView
        banner={frame.banner}
        onRetry={() => run(model.dispatch('retryConnection', {}))}
      />
      {state.isRenaming ? (
        <ChatRenameBar
          title={frame.agent?.title ?? ''}
          onRename={(title) => run(model.dispatch('rename', { title }))}
          onCancel={() => run(model.dispatch('cancelRename', {}))}
        />
      ) : null}
    </>
  );
}

/**
 * agent对话框：顶上的横幅、时间线（还没发过时是一句标题）、要你处理的请求、输入区。空对话时标题和输入区在正中间，
 * 发出第一条后输入区滑到底部，从头到尾是同一个输入框。
 */
export function ChatView(props: ViewProps<ChatHandle>): ReactNode {
  const { model } = props;
  const text = useText(chatMessages);
  const state = useModelState(model);
  const frame = chatFrameOf(state, props.isReadOnly);
  const { actionError, run, copy, handlers } = useCommands(model, text, state.forkFailure);
  const drop = useFileDrop(frame.isInputDisabled, (reading) =>
    run(explainAttachFailure(attachReadFiles(model, reading), text)),
  );
  useProviderRefresh(state.sources.providers, () => run(model.dispatch('refreshProviders', {})));
  const context = rowContextOf({
    state,
    model,
    run,
    copy,
    canFork: !frame.isArchived && !frame.isInputDisabled,
  });
  const { isEmptyDraft } = frame;
  const bottomRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const onRequestKey = useRequestKeys(dockRef, frame.pending[0]?.id);
  useSlideOnLayoutChange(bottomRef, isEmptyDraft ? EMPTY_LAYOUT : TALK_LAYOUT);
  return (
    <div className={joinClassNames(styles.chat, isEmptyDraft && styles.isEmpty)} {...drop.handlers}>
      <div className={styles.aurora} aria-hidden />
      <TopBars state={state} frame={frame} model={model} run={run} />
      <Body
        state={state}
        frame={frame}
        context={context}
        onLoadOlder={() => run(model.dispatch('loadOlder', {}))}
      />
      <div ref={bottomRef} className={styles.bottom}>
        <ChatDock
          dockRef={dockRef}
          requests={frame.pending}
          scope={state.renderScope}
          session={context.session}
          handlers={handlers}
        />
        <InputArea
          state={state}
          frame={frame}
          actionError={actionError}
          run={run}
          model={model}
          onRequestKey={onRequestKey}
        />
      </div>
      {isEmptyDraft ? <div className={styles.heroBelow} /> : null}
      <FileDropBackdrop isShown={drop.isOver} />
    </div>
  );
}
