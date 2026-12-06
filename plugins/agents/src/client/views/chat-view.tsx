import { formatMessage, type ModelHandleOf } from '@openatelier/sdk';
import { useModelState, useText, type ViewProps } from '@openatelier/ui';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { chatMessages } from '../../../i18n/chat-messages.ts';
import type { chatModel, ChatState } from '../models/chat.ts';
import { currentChoiceOf } from '../models/chat-choice.ts';
import { sentTextsOf, sessionInfoOf } from '../models/chat-session.ts';
import { timelineRowsOf } from '../models/chat-timeline.ts';
import {
  chatFrameOf,
  choiceLabelOf,
  composerDataOf,
  type ChatFrame,
} from '../models/chat-view-model.ts';
import { ChatBannerView } from './chat-banner.tsx';
import { ChatComposer } from './chat-composer.tsx';
import { ChatDock, type RequestHandlers } from './chat-dock.tsx';
import { ChatTimeline } from './chat-timeline.tsx';
import type { RowContext } from './chat-timeline-rows.tsx';
import styles from './chat.module.css';

type ChatHandle = ModelHandleOf<typeof chatModel>;

type Run = (action: Promise<unknown>) => void;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const PROVIDER_RETRY_MS = 2000;
const LOADING = 'loading';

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

/** 调命令：失败的原因写在输入框上方，下一次操作时清掉。 */
function useCommands(model: ChatHandle) {
  const [actionError, setActionError] = useState<string | null>(null);
  const run: Run = (action) => {
    setActionError(null);
    action.catch((error: unknown) => setActionError(errorText(error)));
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
  return { actionError, run, handlers };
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
  const rows = useMemo(
    () => timelineRowsOf({ items: items ?? [], isRunning, expandedKeys }),
    [items, isRunning, expandedKeys],
  );
  return (
    <ChatTimeline
      rows={rows}
      context={props.context}
      hasOlder={state.conversation?.window.hasOlder ?? false}
      isLoadingOlder={state.conversation?.window.isLoadingOlder ?? false}
      isWaitingBelow={frame.pending.length > 0}
      isDimmed={frame.isTimelineDimmed}
      onLoadOlder={props.onLoadOlder}
    />
  );
}

function Composer(props: {
  readonly state: ChatState;
  readonly frame: ChatFrame;
  readonly actionError: string | null;
  readonly run: Run;
  readonly model: ChatHandle;
}): ReactNode {
  const text = useText(chatMessages);
  const { state, frame, model, run } = props;
  const data = composerDataOf(state);
  const { providers, workspaces } = state.sources;
  const template = frame.agent === null ? text.createFailed : text.sendFailed;
  const sendError =
    state.sendError === null ? null : formatMessage(template, { reason: state.sendError });
  return (
    <ChatComposer
      scope={state.renderScope}
      session={sessionInfoOf(state)}
      draftText={data.draftText}
      choice={data.choice}
      providers={providers}
      isRunning={frame.isRunning}
      hasPending={frame.pending.length > 0}
      isDisabled={frame.isInputDisabled}
      sentTexts={sentTextsOf(state)}
      workspaces={workspaces}
      workspaceId={data.workspaceId}
      queue={data.queue}
      switchTarget={data.stagedSwitch === null ? null : choiceLabelOf(data.stagedSwitch, providers)}
      error={props.actionError ?? sendError}
      onTextChange={(draftText) => run(model.dispatch('setDraftText', { text: draftText }))}
      onSend={(whileRunning) => run(model.dispatch('send', { whileRunning }))}
      onStop={() => run(model.dispatch('stop', {}))}
      onChoice={(choice) => run(model.dispatch('setChoice', choice))}
      onCancelSwitch={() => run(model.dispatch('cancelSwitch', {}))}
      onWorkspace={(workspaceId) => run(model.dispatch('setDraftWorkspace', { workspaceId }))}
    />
  );
}

function rowContextOf(state: ChatState, model: ChatHandle, run: Run): RowContext {
  return {
    scope: state.renderScope,
    session: sessionInfoOf(state),
    provider: currentChoiceOf(state.conversation)?.provider ?? '',
    expandedKeys: state.expandedKeys,
    steeredMessageIds: state.steeredMessageIds,
    onExpand: (key, isExpanded) => run(model.dispatch('setExpanded', { key, isExpanded })),
    onCopy: (copied) => run(navigator.clipboard.writeText(copied)),
    onStop: () => run(model.dispatch('stop', {})),
  };
}

/** 对话卡：顶上的横幅、时间线（草稿时是一句「要做点什么？」）、要你处理的请求、输入区。 */
export function ChatView(props: ViewProps<ChatHandle>): ReactNode {
  const text = useText(chatMessages);
  const { model } = props;
  const state = useModelState(model);
  const frame = chatFrameOf(state, props.isReadOnly);
  const { actionError, run, handlers } = useCommands(model);
  useProviderRefresh(state.sources.providers, () => run(model.dispatch('refreshProviders', {})));
  const context = rowContextOf(state, model, run);
  return (
    <div className={styles.chat}>
      <ChatBannerView
        banner={frame.banner}
        onRetry={() => run(model.dispatch('retryConnection', {}))}
      />
      {frame.isArchived ? <div className={styles.archived}>{text.archived}</div> : null}
      {frame.isEmptyDraft ? (
        <div className={styles.empty}>{text.emptyDraft}</div>
      ) : (
        <Timeline
          state={state}
          frame={frame}
          context={context}
          onLoadOlder={() => run(model.dispatch('loadOlder', {}))}
        />
      )}
      <ChatDock
        requests={frame.pending}
        scope={state.renderScope}
        session={context.session}
        handlers={handlers}
      />
      {frame.isArchived ? null : (
        <Composer state={state} frame={frame} actionError={actionError} run={run} model={model} />
      )}
    </div>
  );
}
