import {
  z,
  type AgentCommand,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type ConversationKey,
  type WorkspaceFile,
  type WorkspaceId,
} from '@openatelier/sdk';
import { currentChoiceOf } from './chat-choice.ts';
import type { ChatState } from './chat.ts';
import { errorTextOf } from './error-text.ts';

/** 查一次的结果。正在查时 `items` 还是上一次的，菜单不会闪空。 */
export interface Lookup<Item> {
  readonly items: readonly Item[];
  readonly status: 'loading' | 'ready' | 'failed';
  /** 没查成的原因；别的时候为 `null`。 */
  readonly error: string | null;
}

/** 输入框里 `@`、`/` 查到的东西；没查过为 `null`。 */
export interface ComposerLookups {
  readonly files: Lookup<WorkspaceFile> | null;
  readonly commands: Lookup<AgentCommand> | null;
}

/** 还什么都没查过。 */
export const NO_LOOKUPS: ComposerLookups = { files: null, commands: null };

/**
 * 查文件、取命令的命令：只发起，不等结果，结果回来写进状态的 `lookups`。同一张卡的命令是一个接一个执行的，
 * 草稿取命令要临时起一次 CLI，等在这里会堵住打字和发送。
 */
export const LOOKUP_COMMANDS = {
  searchFiles: {
    input: z.object({ query: z.string() }),
    output: z.object({}),
    describe: '在对话的目录里找文件，给输入框的 @ 用；对话没有目录时什么都不做',
    visibility: 'internal',
    // 只是找文件，结果只给这张卡的 @ 菜单
    risk: 'read',
  },
  loadCommands: {
    input: z.object({ isRetry: z.boolean() }),
    output: z.object({}),
    describe:
      '取这个对话（草稿按现在的选择）能用的命令和 skill，给输入框的 / 用；已有对话取到过的十分钟内直接用，草稿每次都问后台',
    visibility: 'internal',
    // 只是列出（后台的 listCommands、listDraftCommands 也是 read）
    risk: 'read',
  },
} as const satisfies CommandSpecs;

// 已有对话的命令表在这张卡里记这么久，跟内部引擎的客户端一样（后台的 listCommands 不缓存）。草稿的命令表由后台
// 那层按选择和目录缓存（需求 0144），这里不再按时间记：两层叠起来，新装的技能要等两轮才出来
const LIVE_COMMANDS_FRESH_MS = 600_000;

/** 对话在哪个目录：建出来的看对话，草稿看选的；没有返回 `null`。 */
export function workspaceIdOf(state: ChatState): WorkspaceId | null {
  const { conversation } = state;
  return conversation?.agent?.workspaceId ?? conversation?.draft.workspaceId ?? null;
}

type ShowLookup<Item> = (change: (last: Lookup<Item> | null) => Lookup<Item>) => void;

/** 只认最后发起的那一次查询：后发的先回来，前一次的结果就不要了；查的时候留着上一次的结果。 */
export function createLatestLookup<Item>(show: ShowLookup<Item>) {
  let latest = 0;
  return (load: () => Promise<readonly Item[]>): void => {
    latest += 1;
    const turn = latest;
    const finish = (lookup: Lookup<Item>) => {
      if (turn === latest) {
        show(() => lookup);
      }
    };
    show((last) => ({ items: last?.items ?? [], status: 'loading', error: null }));
    load().then(
      (items) => finish({ items, status: 'ready', error: null }),
      (error: unknown) => finish({ items: [], status: 'failed', error: errorTextOf(error) }),
    );
  };
}

// 已有对话的命令表按对话和它的 CLI 记，换了 CLI 就重取；草稿不记，为 `null`
function liveCommandsKeyOf(state: ChatState): string | null {
  const agent = state.conversation?.agent;
  return agent === null || agent === undefined ? null : JSON.stringify([agent.id, agent.provider]);
}

function fetchCommands(
  ctx: Context,
  key: ConversationKey,
  state: ChatState,
): Promise<{ commands: AgentCommand[] }> {
  const choice = currentChoiceOf(state.conversation);
  if (state.conversation?.phase !== 'draft' || choice === null) {
    return ctx.agents.call('listCommands', { hostId: key.hostId, agentId: key.agentId });
  }
  const workspaceId = workspaceIdOf(state);
  const place = workspaceId === null ? {} : { workspaceId };
  return ctx.agents.call('listDraftCommands', { hostId: key.hostId, ...choice, ...place });
}

/** 把查到的写进状态；实例 `start` 以前、销毁以后什么都不做。 */
export interface LookupLink {
  show: (change: (last: ComposerLookups) => ComposerLookups) => void;
}

/**
 * 查文件、取命令的实现。`link.show` 在实例 `start` 时接上，把结果写进状态。
 */
export function lookupCommands(
  ctx: Context,
  link: LookupLink,
): CommandImplementations<ChatState, typeof LOOKUP_COMMANDS> {
  const commandsByKey = new Map<string, { at: number; commands: readonly AgentCommand[] }>();
  const lookUpFiles = createLatestLookup<WorkspaceFile>((change) =>
    link.show((last) => ({ ...last, files: change(last.files) })),
  );
  const lookUpCommands = createLatestLookup<AgentCommand>((change) =>
    link.show((last) => ({ ...last, commands: change(last.commands) })),
  );
  return {
    searchFiles: ({ query }, { getState }) => {
      const workspaceId = workspaceIdOf(getState());
      if (workspaceId !== null) {
        const { hostId } = getState().key;
        lookUpFiles(async () => {
          const found = await ctx.workspaces.call('searchFiles', { hostId, workspaceId, query });
          return found.items;
        });
      }
      return {};
    },
    loadCommands: ({ isRetry }, { getState }) => {
      const state = getState();
      const cacheKey = liveCommandsKeyOf(state);
      const cached = cacheKey === null ? undefined : commandsByKey.get(cacheKey);
      const isFresh = cached !== undefined && Date.now() - cached.at < LIVE_COMMANDS_FRESH_MS;
      if (isFresh && !isRetry) {
        link.show((last) => ({
          ...last,
          commands: { items: cached.commands, status: 'ready', error: null },
        }));
        return {};
      }
      // 取的时候菜单先摆着上一次的（createLatestLookup），不闪空
      lookUpCommands(async () => {
        const { commands } = await fetchCommands(ctx, state.key, state);
        if (cacheKey !== null) {
          commandsByKey.set(cacheKey, { at: Date.now(), commands });
        }
        return commands;
      });
      return {};
    },
  };
}
