import {
  agentIdSchema,
  workspaceIdSchema,
  type Agent,
  type AgentId,
  type ChatItem,
  type Cursor,
  type QueueState,
  type TimelinePage,
} from '@openatelier/protocol';
import { createTestHosts, type TestHosts } from '../hosts/testing.ts';
import { ConversationsService } from './conversations-service.ts';

/** 测试里条目流的 `epoch`。 */
export const TEST_EPOCH = 'timeline-1';

/** 测试里的目录。 */
export const TEST_WORKSPACE = workspaceIdSchema.parse('workspace-1');

const HEX_RADIX = 16;
const UUID_TAIL_DIGITS = 12;

/** 按序号造一个对话 id（合法的 UUID）。 */
export function agentIdOf(index: number): AgentId {
  const hex = index.toString(HEX_RADIX).padStart(UUID_TAIL_DIGITS, '0');
  return agentIdSchema.parse(`00000000-0000-4000-8000-${hex}`);
}

/** 一个空闲的对话，可以改其中几项。 */
export function agentOf(agentId: AgentId, overrides: Partial<Agent> = {}): Agent {
  return {
    id: agentId,
    workspaceId: TEST_WORKSPACE,
    cwd: '/work/project',
    provider: 'claude',
    model: null,
    thinkingOptionId: null,
    currentModeId: null,
    availableModes: [],
    status: 'idle',
    title: null,
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
    lastUserMessageAt: null,
    archivedAt: null,
    requiresAttention: false,
    attentionReason: null,
    attentionTimestamp: null,
    pendingPermissions: [],
    lastError: null,
    activeTurn: null,
    usage: null,
    sessionMetrics: [],
    backgroundWork: null,
    rewind: { conversation: false, files: false, both: false },
    cliSession: null,
    ...overrides,
  };
}

function positionOf(seqStart: number, seqEnd: number) {
  return { epoch: TEST_EPOCH, seqStart, seqEnd };
}

/** 一条回复：id 按 `seq:<seqStart>`。 */
export function assistantItem(seqStart: number, text: string, seqEnd = seqStart): ChatItem {
  return {
    id: `seq:${seqStart}`,
    kind: 'message.assistant',
    provider: 'claude',
    turnId: null,
    at: '2026-12-04T00:00:00.000Z',
    position: positionOf(seqStart, seqEnd),
    data: { text },
  };
}

/** 一条自己发的消息的回声。 */
export function userItem(seqStart: number, text: string, messageId: string | null): ChatItem {
  return {
    id: `seq:${seqStart}`,
    kind: 'message.user',
    provider: 'claude',
    turnId: null,
    at: '2026-12-04T00:00:00.000Z',
    position: positionOf(seqStart, seqStart),
    data: { text, messageId },
  };
}

/** 测试条目流上的一个游标。 */
export function cursorOf(seq: number): Cursor {
  return { epoch: TEST_EPOCH, seq };
}

/** 一页条目：两头的游标按第一条的 `seqStart` 和最后一条的 `seqEnd` 算。 */
export function pageOf(
  items: readonly ChatItem[],
  options: {
    readonly hasOlder?: boolean;
    readonly isReset?: boolean;
    readonly epoch?: string;
  } = {},
): TimelinePage {
  const first = items.at(0);
  const last = items.at(-1);
  const epoch = options.epoch ?? TEST_EPOCH;
  return {
    epoch,
    items: [...items],
    start: first === undefined ? null : { epoch, seq: first.position.seqStart },
    end: last === undefined ? null : { epoch, seq: last.position.seqEnd },
    hasOlder: options.hasOlder ?? false,
    hasNewer: false,
    reset: options.isReset ?? false,
  };
}

/** 空的排队。 */
export const EMPTY_QUEUE: QueueState = { held: false, items: [] };

/** 一套连着假 host 的 `ctx.hosts` 加上 `ctx.conversations`；UUID 按顺序生成，可以预知。 */
export interface TestConversations extends TestHosts {
  readonly conversations: ConversationsService;
}

const FIRST_GENERATED_ID = 100;

/** 建 {@link TestConversations}，已经握过手、`host.status` 开过场。 */
export function createTestConversations(): TestConversations {
  const testHosts = createTestHosts();
  let nextId = FIRST_GENERATED_ID;
  const conversations = new ConversationsService(testHosts.root, {
    hosts: testHosts.hosts,
    randomUUID: () => {
      nextId += 1;
      return agentIdOf(nextId);
    },
  });
  testHosts.peer.accept();
  return { ...testHosts, conversations };
}
