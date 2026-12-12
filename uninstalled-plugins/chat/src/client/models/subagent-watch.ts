import {
  z,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type SubagentTimeline,
  type SubagentTimelineLease,
} from '@openatelier/sdk';
import type { ChatState } from './chat.ts';

/** 展开着的子 agent 各自的过程；没展开的不在里面。 */
export type SubagentTimelines = Readonly<Record<string, SubagentTimeline>>;

/** 还没展开过任何一个。 */
export const NO_TIMELINES: SubagentTimelines = {};

/** 把拿到的过程写进状态；实例 `start` 以前、销毁以后什么都不做。 */
export interface SubagentLink {
  show: (change: (last: SubagentTimelines) => SubagentTimelines) => void;
}

/** 展开、收起一个子 agent，收走干完的。 */
export const SUBAGENT_COMMANDS = {
  watchSubagent: {
    input: z.object({ subagentId: z.string().min(1), isWatched: z.boolean() }),
    output: z.object({}),
    describe: '展开或收起一个子 agent 自己的过程；展开时才订，收起就放手',
    visibility: 'internal',
    risk: 'read',
  },
  dismissSubagents: {
    input: z.object({ subagentIds: z.array(z.string().min(1)).min(1) }),
    output: z.object({}),
    describe: '把干完的子 agent 从输入框上沿的列表里收走；只记在这张卡上，时间线里照旧画',
    visibility: 'internal',
    // 只动「怎么看」：只记在这张卡上，时间线里照旧画
    risk: 'read',
  },
} as const satisfies CommandSpecs;

/** 实例销毁时把还开着的订阅都放手。 */
export interface SubagentWatches {
  readonly commands: CommandImplementations<ChatState, typeof SUBAGENT_COMMANDS>;
  readonly releaseAll: () => void;
}

/** 一处正在看的子 agent：订阅和引用，收起时两样都放。 */
interface Watch {
  readonly stop: () => void;
  readonly release: () => void;
}

/** 展开、收起的实现：展开时拿一份引用、把过程写进状态，收起时放手并从状态里去掉。 */
export function subagentWatches(ctx: Context, link: SubagentLink): SubagentWatches {
  const watches = new Map<string, Watch>();
  const forget = (subagentId: string) => {
    const watch = watches.get(subagentId);
    watch?.stop();
    watch?.release();
    watches.delete(subagentId);
    link.show((last) => {
      const { [subagentId]: _gone, ...rest } = last;
      return rest;
    });
  };
  const watch = (subagentId: string, key: ChatState['key']) => {
    const lease: SubagentTimelineLease = ctx.conversations.watchSubagent(key, subagentId);
    const publish = () => link.show((last) => ({ ...last, [subagentId]: lease.current() }));
    watches.set(subagentId, { stop: lease.subscribe(publish), release: () => lease.release() });
    publish();
  };
  return {
    commands: {
      watchSubagent: ({ subagentId, isWatched }, { getState }) => {
        if (!isWatched) {
          forget(subagentId);
        } else if (!watches.has(subagentId)) {
          watch(subagentId, getState().key);
        }
        return {};
      },
      dismissSubagents: ({ subagentIds }, { getState, setState }) => {
        const state = getState();
        const dismissed = new Set([...state.dismissedSubagentIds, ...subagentIds]);
        setState({ ...state, dismissedSubagentIds: [...dismissed] });
        return {};
      },
    },
    releaseAll: () => {
      for (const subagentId of Array.from(watches.keys())) {
        forget(subagentId);
      }
    },
  };
}
