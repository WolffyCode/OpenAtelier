import {
  AGENT_SCENE,
  agentIdSchema,
  clipboardFailureOf,
  defineModel,
  RemoteError,
  hostIdSchema,
  workspaceIdSchema,
  z,
  type CommandContext,
  type CommandImplementations,
  type CommandSpecs,
  type Context,
  type CancelSignal,
  type ClipboardErrorCode,
  type ConversationLease,
  type HostConnections,
  type SharedConversations,
  type AgentId,
  type HostId,
  type NewDraftInput,
  type Locale,
  LOCALES,
} from '@openatelier/sdk';
import { treeMessages } from '../../../i18n/tree-messages.ts';
import { ARCHIVED_PAGE_SIZE, visibleRowsOf, type ArchivedView } from './tree-archived.ts';
import type { TreeBackend } from './tree-backend.ts';
import { isNavigable, neighborKey } from './tree-navigation.ts';
import {
  pressedSelection,
  selectionKeysIn,
  startedSelection,
  type TreeSelection,
} from './tree-selection.ts';
import { connectTreeSources } from './tree-sources.ts';
import { exportConversation, type ExportRequest } from './tree-export.ts';
import { isUnread, conversationState } from './conversation-state.ts';
import {
  conversationKeyOf,
  EMPTY_TREE_DATA,
  projectKeyOf,
  SECTION_KEYS,
  type TreeData,
  type TreeProject,
  type TreeRow,
} from './tree-rows.ts';

const projectSchema = z.object({
  hostId: hostIdSchema,
  workspaceId: workspaceIdSchema,
  path: z.string().min(1),
});

const workspaceRefSchema = projectSchema.pick({ hostId: true, workspaceId: true });
const conversationRefSchema = z.object({ hostId: hostIdSchema, agentId: agentIdSchema });
const openConversationSchema = conversationRefSchema.extend({
  placement: z.enum(['rule', 'new-card']).optional(),
});
/** 新对话放进哪个项目；空对象是不放项目。 */
const newConversationSchema = z.union([workspaceRefSchema, z.strictObject({})]);

type NewConversationInput = z.output<typeof newConversationSchema>;

/**
 * 一棵树存下来的东西：加了哪些项目和先后、收起了哪些、哪几处点过「显示更多」、在不在搜索和搜什么、
 * 在不在已归档视图和只看哪一处、置顶了哪些对话和先后。
 */
const persistedSchema = z.object({
  projects: z.array(projectSchema),
  collapsedKeys: z.array(z.string()),
  expandedKeys: z.array(z.string()),
  searchQuery: z.string().nullable(),
  archivedView: z.object({ scope: z.string().min(1).nullable() }).nullable(),
  pinnedKeys: z.array(z.string()),
});

type TreePersisted = z.output<typeof persistedSchema>;

const PERSISTED_VERSION = 3;
const FIRST_VERSION = 1;
const SECOND_VERSION = 2;

// 第 2 版还没有置顶，第 1 版连已归档视图也没有
const secondVersionSchema = persistedSchema.omit({ pinnedKeys: true });
const firstVersionSchema = secondVersionSchema.omit({ archivedView: true });

/**
 * 把旧版存下来的内容升到当前版本。
 * @throws 认不出的版本、内容不合那一版时
 */
function migratePersisted(raw: unknown, fromVersion: number): TreePersisted {
  if (fromVersion === FIRST_VERSION) {
    return { ...firstVersionSchema.parse(raw), archivedView: null, pinnedKeys: [] };
  }
  if (fromVersion === SECOND_VERSION) {
    return { ...secondVersionSchema.parse(raw), pinnedKeys: [] };
  }
  throw new Error(`认不出第 ${fromVersion} 版的 agent对话树内容`);
}

/** 树顶上的提示：哪件事没成、原因；拷不进剪贴板时是剪贴板的失败码。 */
export type TreeNotice =
  | {
      readonly kind:
        | 'addProjectFailed'
        | 'renameFailed'
        | 'archiveFailed'
        | 'unarchiveFailed'
        | 'markReadFailed'
        | 'markUnreadFailed'
        | 'forkFailed'
        | 'revealFailed'
        | 'exportFailed';
      readonly reason: string;
    }
  | { readonly kind: 'copyFailed'; readonly failure: ClipboardErrorCode }
  /** 导出为 Markdown（需求 0160）：写好了在哪；对话太长、一次写不下。 */
  | { readonly kind: 'exported'; readonly path: string }
  | { readonly kind: 'exportTooLong' };

/** 哪台 host 上的哪个对话。 */
interface ConversationRef {
  readonly hostId: HostId;
  readonly agentId: AgentId;
}

/** 刚归档、还能撤销的那个对话，连同归档时的标题（归档后它就不在列表里了）。 */
interface ArchivedConversation extends ConversationRef {
  readonly title: string | null;
}

/** agent对话树的状态。 */
export interface TreeState {
  readonly projects: readonly TreeProject[];
  readonly collapsedKeys: readonly string[];
  readonly expandedKeys: readonly string[];
  /** 搜索框里的字；不在搜索时为 `null`。 */
  readonly searchQuery: string | null;
  /** 选中的那一行：点开、新建、键盘走到哪就是哪；搜索时是选中的那个结果。 */
  readonly selectedKey: string | null;
  /** 刚加进来、要闪一下的项目。 */
  readonly flashKey: string | null;
  /** 正在改名的那一行（对话的 key）；没在改名时为 `null`。 */
  readonly renamingKey: string | null;
  /** 顶上的提示：上一次添加项目、改名、归档为什么没成；没有、或者用户点了「知道了」时为 `null`。 */
  readonly notice: TreeNotice | null;
  /** 选择模式：选上了哪些对话；不在选择模式时为 `null`。 */
  readonly selection: TreeSelection | null;
  /** 要归档、里面有在跑的、要先确认的那一批对话；没在等确认时为 `null`。 */
  readonly pendingArchive: readonly ConversationRef[] | null;
  /** 刚归档、底部还能撤销的那一批（归档成了的）；撤销、过时或者关掉后为 `null`。 */
  readonly lastArchived: readonly ArchivedConversation[] | null;
  /** 已归档视图：只看哪一处、列到第几个；不在已归档视图时为 `null`。 */
  readonly archivedView: ArchivedView | null;
  /** 从这棵树开出去、还没建出来的新对话；建出来时看它的目录要不要加进树。 */
  readonly openedDraftKeys: readonly string[];
  /** 置顶的对话的 key，按置顶的先后。 */
  readonly pinnedKeys: readonly string[];
  readonly data: TreeData;
  readonly backend: TreeBackend;
}

// 选择器按它记「添加项目」上次停在哪个目录，每台电脑分开记
const ADD_PROJECT_MEMORY_KEY = 'openatelier.agent-tree/add-project';

const emptyInput = z.object({});
const emptyOutput = z.object({});

/**
 * 本机 host 的 id：不放项目的新对话、添加项目都用本机 host（第一版只有本机一台）。
 * @throws 本机 host 还没连上过（还不知道它的 hostId）时
 */
function requireLocalHostId(hosts: HostConnections): HostId {
  const localHostId = hosts.local()?.hostId ?? null;
  if (localHostId === null) {
    throw new Error('本机 host 还没连上过，还不知道它是哪台');
  }
  return localHostId;
}

/** 新对话的草稿建在哪：给了项目就是那台 host 上的那个目录；没给就是本机 host、不放项目。 */
function draftInputOf(input: NewConversationInput, hosts: HostConnections): NewDraftInput {
  if ('workspaceId' in input) {
    return { hostId: input.hostId, workspaceId: input.workspaceId };
  }
  return { hostId: requireLocalHostId(hosts) };
}

/** 一个目录加进这棵树以后的样子：加到最后（已经在就不重复加），展开它和「项目」分区，选中并闪一下。 */
export function withProjectAdded(state: TreeState, project: TreeProject): TreeState {
  const key = projectKeyOf(project);
  const isAlreadyAdded = state.projects.some((each) => projectKeyOf(each) === key);
  return {
    ...state,
    projects: isAlreadyAdded ? state.projects : [...state.projects, project],
    collapsedKeys: state.collapsedKeys.filter(
      (collapsedKey) => collapsedKey !== key && collapsedKey !== SECTION_KEYS.projects,
    ),
    selectedKey: key,
    flashKey: key,
  };
}

/**
 * 从这棵树开出去的新对话建出来了：它的项目目录不在这棵树里就加上，不然对话在树上看不见。目录是在 agent对话框里选的，
 * 等发出第一条才加，只选了没发的不会留在树里。目录列表还没推到时先留着，下一次再看；选中的还是那个对话。
 */
export function withSentDraftsPlaced(state: TreeState): TreeState {
  let next = state;
  for (const { hostId, agent } of state.data.conversations) {
    const key = conversationKeyOf(hostId, agent.id);
    const workspaceKey = projectKeyOf({ hostId, workspaceId: agent.workspaceId });
    const workspace = state.data.workspaces[workspaceKey];
    if (!state.openedDraftKeys.includes(key) || workspace === undefined) {
      continue;
    }
    const openedDraftKeys = next.openedDraftKeys.filter((each) => each !== key);
    const isKnownPlace =
      state.data.chatWorkspaceKeys.includes(workspaceKey) ||
      next.projects.some((project) => projectKeyOf(project) === workspaceKey);
    const project = { hostId, workspaceId: agent.workspaceId, path: workspace.path };
    next = isKnownPlace ? next : withProjectAdded(next, project);
    next = { ...next, openedDraftKeys, selectedKey: state.selectedKey };
  }
  return next;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function withKey(keys: readonly string[], key: string, isIncluded: boolean): string[] {
  const others = keys.filter((each) => each !== key);
  return isIncluded ? [...others, key] : others;
}

const TREE_COMMANDS = {
  // 风险按「只读窗口里做了、没存下来，用户会不会以为丢了东西」定（技术方案 9.4、需求 0122、0123）：只动怎么看的是 read，
  // 只读窗口里也能用；收起展开、搜索词、已归档视图顺手存进了页签内容也算怎么看。改名、归档这种分几步的，进流程和落定的那一步
  // 是 safe，流程中间只收起输入框、确认条的取消是 read
  addProject: {
    input: z.object({ path: z.string().min(1).optional() }),
    output: emptyOutput,
    describe:
      '把一个目录加成这棵树的项目：给了路径就在本机按路径打开，没给就弹文件选择器选（取消就什么都不变）；同一个路径只有一个目录。打开失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  dismissNotice: {
    input: emptyInput,
    output: emptyOutput,
    describe: '关掉顶上「没能添加这个目录」「没能改名」这类提示',
    visibility: 'internal',
    risk: 'read',
  },
  removeProject: {
    input: workspaceRefSchema,
    output: emptyOutput,
    describe: '把一个项目从这棵树移除；目录和它的对话都还在，别的树不受影响',
    visibility: 'public',
    risk: 'safe',
  },
  setCollapsed: {
    input: z.object({ key: z.string().min(1), isCollapsed: z.boolean() }),
    output: emptyOutput,
    describe: '收起或展开一个分区、一个项目',
    visibility: 'internal',
    risk: 'read',
  },
  setProjectsCollapsed: {
    input: z.object({ isCollapsed: z.boolean() }),
    output: emptyOutput,
    describe: '全部收起或全部展开这棵树的项目',
    visibility: 'internal',
    risk: 'read',
  },
  setExpanded: {
    input: z.object({ key: z.string().min(1), isExpanded: z.boolean() }),
    output: emptyOutput,
    describe: '一处对话多时点「显示更多」全部列出，或者「收起」回到只列最新的几个',
    visibility: 'internal',
    risk: 'read',
  },
  select: {
    input: z.object({ key: z.string().min(1).nullable() }),
    output: emptyOutput,
    describe: '选中一行；null 是不选',
    visibility: 'internal',
    risk: 'read',
  },
  moveSelection: {
    input: z.object({ direction: z.enum(['previous', 'next']) }),
    output: emptyOutput,
    describe: '选中上一行、下一行，到头就停',
    visibility: 'internal',
    risk: 'read',
  },
  openSearch: {
    input: emptyInput,
    output: emptyOutput,
    describe: '打开搜索框',
    visibility: 'internal',
    risk: 'read',
  },
  setSearchQuery: {
    input: z.object({ query: z.string() }),
    output: emptyOutput,
    describe: '改搜索词',
    visibility: 'internal',
    risk: 'read',
  },
  closeSearch: {
    input: emptyInput,
    output: emptyOutput,
    describe: '退出搜索，回到原来的列表',
    visibility: 'internal',
    risk: 'read',
  },
  openConversation: {
    input: openConversationSchema,
    output: emptyOutput,
    describe:
      '在 agent对话框里打开一个对话：按这棵树的跳转规则，placement 为 new-card 时新开一张卡',
    visibility: 'public',
    risk: 'safe',
  },
  startRename: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe: '让这个对话的标题原地变成输入框，选中这一行',
    visibility: 'internal',
    risk: 'safe',
  },
  cancelRename: {
    input: emptyInput,
    output: emptyOutput,
    describe: '不改名了，输入框变回标题',
    visibility: 'internal',
    risk: 'read',
  },
  renameConversation: {
    input: conversationRefSchema.extend({ title: z.string() }),
    output: emptyOutput,
    describe:
      '给对话改名：去掉首尾空白后是空的、或者跟原来一样就不改；改名经后台，所有树、agent对话框一起变。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  archiveConversation: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe:
      '归档一个对话：在跑的先等确认（归档会打断这一轮）；归档后底部能撤销。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  startSelection: {
    input: z.object({ key: z.string().min(1) }),
    output: emptyOutput,
    describe: '进选择模式，只选上这一个对话',
    visibility: 'internal',
    risk: 'read',
  },
  pressInSelection: {
    input: z.object({ key: z.string().min(1), isRange: z.boolean() }),
    output: emptyOutput,
    describe:
      '选择模式里点一个对话：不按 ⇧ 是加上或去掉，按着 ⇧ 是从起点连选看得见的对话；不在选择模式时进选择模式、只选上它',
    visibility: 'internal',
    risk: 'read',
  },
  exitSelection: {
    input: emptyInput,
    output: emptyOutput,
    describe: '退出选择模式，选的都不动',
    visibility: 'internal',
    risk: 'read',
  },
  archiveSelected: {
    input: emptyInput,
    output: emptyOutput,
    describe:
      '归档选择模式里选上的、还在列表上的对话：有在跑的先等确认；归档一开始就退出选择模式，归档后底部能一起撤销',
    visibility: 'internal',
    risk: 'safe',
  },
  confirmArchive: {
    input: emptyInput,
    output: emptyOutput,
    describe: '确认「停止并归档」等着的那一批对话',
    visibility: 'internal',
    risk: 'safe',
  },
  cancelArchive: {
    input: emptyInput,
    output: emptyOutput,
    describe: '不归档等着确认的那一批；在选择模式里的话选的不动',
    visibility: 'internal',
    risk: 'read',
  },
  undoArchive: {
    input: emptyInput,
    output: emptyOutput,
    describe: '撤销刚才的归档：恢复那一批对话',
    visibility: 'internal',
    risk: 'safe',
  },
  dismissUndo: {
    input: z.object({ agentIds: z.array(agentIdSchema) }),
    output: emptyOutput,
    describe: '底部的「撤销」过时了：只关掉还是这一批对话的那一条',
    visibility: 'internal',
    risk: 'read',
  },
  openArchived: {
    input: z.object({ scope: z.string().min(1).nullable() }),
    output: emptyOutput,
    describe:
      '进已归档视图：scope 是项目或「对话」分区的 key 时只看那一处，null 看这棵树的全部；先列 12 个',
    visibility: 'internal',
    risk: 'read',
  },
  closeArchived: {
    input: emptyInput,
    output: emptyOutput,
    describe: '退出已归档视图，回到原来的列表，选中进来的那个项目或分区',
    visibility: 'internal',
    risk: 'read',
  },
  showMoreArchived: {
    input: emptyInput,
    output: emptyOutput,
    describe: '已归档视图里再多列 12 个',
    visibility: 'internal',
    risk: 'read',
  },
  unarchiveConversation: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe: '恢复一个归档了的对话：回到列表原来的位置。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  stopConversation: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe: '停掉这个对话正在跑的这一回合；排队的消息留着，等下一条消息时一起发',
    visibility: 'public',
    risk: 'safe',
  },
  retryConnection: {
    input: emptyInput,
    output: emptyOutput,
    describe: '连不上本机后台时马上重连，不等下一次自动重试',
    visibility: 'internal',
    risk: 'read',
  },
  newConversation: {
    input: newConversationSchema,
    output: emptyOutput,
    describe:
      '开一个新对话：在客户端建一份草稿，按这棵树的跳转规则在 agent对话框里打开；给了项目就放进这个目录。后台这时什么都不建',
    visibility: 'public',
    risk: 'safe',
  },
  forkConversation: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe:
      '从一个对话分叉：到此刻为止的历史带进一份新草稿（同一台 host、同一个目录），在 agent对话框里打开。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  setPinned: {
    input: conversationRefSchema.extend({ isPinned: z.boolean() }),
    output: emptyOutput,
    describe:
      '置顶或取消置顶一个对话：置顶的放在这棵树最上面的「置顶」一组，按置顶的先后；只记在这棵树里',
    visibility: 'public',
    risk: 'safe',
  },
  unpinAll: {
    input: emptyInput,
    output: emptyOutput,
    describe: '这棵树的对话全部取消置顶，回到原来的位置',
    visibility: 'public',
    risk: 'safe',
  },
  markRead: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe:
      '把一个对话标为已读：清掉「待查看」「失败」的提醒，所有客户端一起变。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  markUnread: {
    input: conversationRefSchema,
    output: emptyOutput,
    describe:
      '把看过的对话标回未读（需求 0159）：所有客户端一起出蓝点，打开看过、再跑起来就没了。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  markProjectRead: {
    input: workspaceRefSchema,
    output: emptyOutput,
    describe: '把一个项目里跑完了没看、出错了没看的对话全部标为已读。失败时树上提示原因',
    visibility: 'public',
    risk: 'safe',
  },
  revealFolder: {
    input: z.object({ hostId: hostIdSchema, path: z.string().min(1) }),
    output: emptyOutput,
    describe: '在访达里打开并选中一个目录（项目、对话的工作目录）。失败时树上提示原因',
    visibility: 'internal',
    risk: 'read',
  },
  exportMarkdown: {
    input: conversationRefSchema.extend({ locale: z.enum(LOCALES) }),
    output: emptyOutput,
    describe:
      '把一个对话导出为 Markdown 文件（需求 0160）：先选目录，写成「标题.md」，重名时换个名字、不覆盖已有的文件；locale 是文件里的字用哪种语言。写好了、没成都在树上提示',
    visibility: 'internal',
    risk: 'privileged',
  },
  copyText: {
    input: z.object({ text: z.string() }),
    output: emptyOutput,
    describe:
      '把一段字（对话标题、对话 ID、目录路径、项目路径）拷到系统剪贴板；写不进去时树上按原因提示',
    visibility: 'internal',
    risk: 'read',
  },
} as const satisfies CommandSpecs;

type TreeCommands = CommandImplementations<TreeState, typeof TREE_COMMANDS>;

/** 命令里读、改树状态的那两样。 */
type StateAccess = Pick<CommandContext<TreeState>, 'getState' | 'setState'>;

/** 收起展开、「显示更多」、选中和键盘走动：只改这棵树自己的样子。 */
function layoutCommands(): Pick<
  TreeCommands,
  'setCollapsed' | 'setProjectsCollapsed' | 'setExpanded' | 'select' | 'moveSelection'
> {
  return {
    setCollapsed: ({ key, isCollapsed }, { getState, setState }) => {
      const state = getState();
      setState({ ...state, collapsedKeys: withKey(state.collapsedKeys, key, isCollapsed) });
      return {};
    },
    setProjectsCollapsed: ({ isCollapsed }, { getState, setState }) => {
      const state = getState();
      const projectKeys = new Set(state.projects.map(projectKeyOf));
      const others = state.collapsedKeys.filter((key) => !projectKeys.has(key));
      const collapsedKeys = isCollapsed ? [...others, ...projectKeys] : others;
      setState({ ...state, collapsedKeys: withKey(collapsedKeys, SECTION_KEYS.projects, false) });
      return {};
    },
    setExpanded: ({ key, isExpanded }, { getState, setState }) => {
      const state = getState();
      setState({ ...state, expandedKeys: withKey(state.expandedKeys, key, isExpanded) });
      return {};
    },
    select: ({ key }, { getState, setState }) => {
      setState({ ...getState(), selectedKey: key });
      return {};
    },
    moveSelection: ({ direction }, { getState, setState }) => {
      const state = getState();
      const rows = visibleRowsOf(state, state.data);
      setState({ ...state, selectedKey: neighborKey(rows, state.selectedKey, direction) });
      return {};
    },
  };
}

/** 搜索框：打开、改搜索词、退出。搜索和已归档视图都换掉整块正文，一次只开一个。 */
function searchCommands(): Pick<TreeCommands, 'openSearch' | 'setSearchQuery' | 'closeSearch'> {
  return {
    openSearch: (_input, { getState, setState }) => {
      const state = getState();
      setState({
        ...state,
        searchQuery: state.searchQuery ?? '',
        archivedView: null,
        selection: null,
      });
      return {};
    },
    setSearchQuery: ({ query }, { getState, setState }) => {
      setState({ ...getState(), searchQuery: query });
      return {};
    },
    closeSearch: (_input, { getState, setState }) => {
      setState({ ...getState(), searchQuery: null });
      return {};
    },
  };
}

/** 选中一份刚从这棵树开出去的草稿，按跳转规则在 agent对话框里打开它；打开以后放手。 */
async function openDraft(ctx: Context, draft: ConversationLease, self: StateAccess): Promise<void> {
  const { hostId, agentId } = draft.key;
  const key = conversationKeyOf(hostId, agentId);
  const { openedDraftKeys } = self.getState();
  self.setState({
    ...self.getState(),
    selectedKey: key,
    openedDraftKeys: [...openedDraftKeys, key],
  });
  try {
    await ctx.open.request({ kind: AGENT_SCENE, target: { hostId, agentId } });
  } finally {
    // agent对话框建好时自己 acquire 这份草稿，树手里的引用只撑到打开为止
    draft.release();
  }
}

/** 对一个对话做的事：打开到 agent对话框、开新对话、停掉正在跑的回合。 */
function conversationCommands(
  ctx: Context,
): Pick<TreeCommands, 'openConversation' | 'newConversation' | 'stopConversation'> {
  return {
    openConversation: async ({ hostId, agentId, placement }, { getState, setState }) => {
      setState({ ...getState(), selectedKey: conversationKeyOf(hostId, agentId) });
      await ctx.open.request({ kind: AGENT_SCENE, target: { hostId, agentId }, placement });
      return {};
    },
    newConversation: async (input, self) => {
      const draft = ctx.conversations.createDraft(draftInputOf(input, ctx.hosts));
      await openDraft(ctx, draft, self);
      return {};
    },
    stopConversation: async (ref) => {
      await ctx.agents.call('cancel', ref);
      return {};
    },
  };
}

/**
 * 经文件选择器选一个目录：从本机 host 开始，这棵树已有的目录看得见、选不了；同一种用法记住上次停在哪。
 * 取消时为 `null`。选择器里换了电脑的话，以选好的那台为准。
 */
async function pickProjectFolder(
  ctx: Context,
  projects: readonly TreeProject[],
): Promise<{ hostId: HostId; path: string } | null> {
  const result = await ctx.filePicker.pick({
    hostId: requireLocalHostId(ctx.hosts),
    mode: 'directory',
    title: treeMessages.ref('pickProjectTitle'),
    confirmLabel: treeMessages.ref('pickProjectConfirm'),
    rememberKey: ADD_PROJECT_MEMORY_KEY,
    disabled: projects.map((project) => ({
      hostId: project.hostId,
      path: project.path,
      reason: treeMessages.ref('alreadyInTree'),
    })),
  });
  const picked = result?.paths[0];
  return result === null || picked === undefined ? null : { hostId: result.hostId, path: picked };
}

function titleOf(data: TreeData, key: string): string | null {
  const conversation = data.conversations.find(
    ({ hostId, agent }) => conversationKeyOf(hostId, agent.id) === key,
  );
  return conversation?.agent.title ?? null;
}

/** 改名：原地进、出输入框，交出去时经后台改。 */
function renameCommands(
  ctx: Context,
): Pick<TreeCommands, 'startRename' | 'cancelRename' | 'renameConversation'> {
  return {
    startRename: ({ hostId, agentId }, { getState, setState }) => {
      const key = conversationKeyOf(hostId, agentId);
      setState({ ...getState(), renamingKey: key, selectedKey: key });
      return {};
    },
    cancelRename: (_input, { getState, setState }) => {
      setState({ ...getState(), renamingKey: null });
      return {};
    },
    renameConversation: async ({ hostId, agentId, title }, { getState, setState }) => {
      const state = getState();
      setState({ ...state, renamingKey: null });
      const trimmed = title.trim();
      const isUnchanged = trimmed === titleOf(state.data, conversationKeyOf(hostId, agentId));
      if (trimmed === '' || isUnchanged) {
        return {};
      }
      try {
        await ctx.agents.call('rename', { hostId, agentId, title: trimmed });
      } catch (error) {
        setState({ ...getState(), notice: { kind: 'renameFailed', reason: messageOf(error) } });
      }
      return {};
    },
  };
}

// 几行（归档、恢复后）从正文里拿掉以后，选中挪到它们之外的下一行，没有就上一行；选中的不在里面时不动
function selectionAfterRemoving(state: TreeState, keys: readonly string[]): string | null {
  const { selectedKey } = state;
  if (selectedKey === null || !keys.includes(selectedKey)) {
    return selectedKey;
  }
  const rows = visibleRowsOf(state, state.data).filter(isNavigable);
  const index = rows.findIndex((row) => row.key === selectedKey);
  const isKept = (row: TreeRow): boolean => !keys.includes(row.key);
  const after = rows.slice(index + 1).find(isKept);
  const before = rows.slice(0, index).toReversed().find(isKept);
  return (after ?? before)?.key ?? null;
}

function isRunning(data: TreeData, ref: ConversationRef): boolean {
  const conversation = data.conversations.find(
    ({ hostId, agent }) => hostId === ref.hostId && agent.id === ref.agentId,
  );
  return conversation?.agent.status === 'running';
}

/** 一个个经后台归档；没成的在树上提示原因、其余照归档。底部的撤销只管归档成了的。 */
async function archiveNow(
  ctx: Context,
  refs: readonly ConversationRef[],
  self: StateAccess,
): Promise<void> {
  const before = self.getState();
  self.setState({ ...before, pendingArchive: null, selection: null });
  const archived: ArchivedConversation[] = [];
  for (const ref of refs) {
    try {
      await ctx.agents.call('archive', ref);
      const title = titleOf(before.data, conversationKeyOf(ref.hostId, ref.agentId));
      archived.push({ hostId: ref.hostId, agentId: ref.agentId, title });
    } catch (error) {
      self.setState({
        ...self.getState(),
        notice: { kind: 'archiveFailed', reason: messageOf(error) },
      });
    }
  }
  if (archived.length === 0) {
    return;
  }
  const archivedKeys = archived.map((each) => conversationKeyOf(each.hostId, each.agentId));
  const selectedKey = selectionAfterRemoving(before, archivedKeys);
  self.setState({ ...self.getState(), lastArchived: archived, selectedKey });
}

/** 归档一批：里面有在跑的先等确认（归档会打断它们这一轮），都没在跑就直接归档。 */
async function requestArchive(
  ctx: Context,
  refs: readonly ConversationRef[],
  self: StateAccess,
): Promise<void> {
  const state = self.getState();
  if (refs.some((ref) => isRunning(state.data, ref))) {
    self.setState({ ...state, pendingArchive: refs });
    return;
  }
  await archiveNow(ctx, refs, self);
}

/** 经后台恢复一个对话；失败时树上提示原因。回成没成。 */
async function unarchiveNow(
  ctx: Context,
  ref: ConversationRef,
  self: StateAccess,
): Promise<boolean> {
  try {
    await ctx.agents.call('unarchive', ref);
    return true;
  } catch (error) {
    self.setState({
      ...self.getState(),
      notice: { kind: 'unarchiveFailed', reason: messageOf(error) },
    });
    return false;
  }
}

function isSameBatch(
  archived: readonly ArchivedConversation[],
  agentIds: readonly AgentId[],
): boolean {
  const isSameLength = archived.length === agentIds.length;
  return isSameLength && archived.every((each, index) => each.agentId === agentIds[index]);
}

/** 归档：一个或者一批，在跑的先确认；归档后底部能撤销一会儿。 */
function archiveCommands(
  ctx: Context,
): Pick<
  TreeCommands,
  'archiveConversation' | 'confirmArchive' | 'cancelArchive' | 'undoArchive' | 'dismissUndo'
> {
  return {
    archiveConversation: async (ref, self) => {
      await requestArchive(ctx, [{ hostId: ref.hostId, agentId: ref.agentId }], self);
      return {};
    },
    confirmArchive: async (_input, self) => {
      const { pendingArchive } = self.getState();
      if (pendingArchive !== null) {
        await archiveNow(ctx, pendingArchive, self);
      }
      return {};
    },
    cancelArchive: (_input, { getState, setState }) => {
      setState({ ...getState(), pendingArchive: null });
      return {};
    },
    undoArchive: async (_input, self) => {
      const { lastArchived } = self.getState();
      if (lastArchived === null) {
        return {};
      }
      self.setState({ ...self.getState(), lastArchived: null });
      for (const { hostId, agentId } of lastArchived) {
        await unarchiveNow(ctx, { hostId, agentId }, self);
      }
      return {};
    },
    dismissUndo: ({ agentIds }, { getState, setState }) => {
      const state = getState();
      if (state.lastArchived !== null && isSameBatch(state.lastArchived, agentIds)) {
        setState({ ...state, lastArchived: null });
      }
      return {};
    },
  };
}

/** 树上列着的对话的 key：先是看得见的、按从上到下，再是收起、藏在「显示更多」里的。 */
function listedConversationKeys(state: TreeState): string[] {
  const shown = visibleConversationKeys(state);
  const all = state.data.conversations.map(({ hostId, agent }) =>
    conversationKeyOf(hostId, agent.id),
  );
  return [...shown, ...all.filter((key) => !shown.includes(key))];
}

function visibleConversationKeys(state: TreeState): string[] {
  const rows = visibleRowsOf(state, state.data);
  return rows.filter((row) => row.kind === 'conversation').map((row) => row.key);
}

function refOfKey(data: TreeData, key: string): ConversationRef | undefined {
  const conversation = data.conversations.find(
    ({ hostId, agent }) => conversationKeyOf(hostId, agent.id) === key,
  );
  return conversation === undefined
    ? undefined
    : { hostId: conversation.hostId, agentId: conversation.agent.id };
}

/** 选择模式：进、点、退出，归档选上的（照内部引擎客户端侧栏的选择，需求 0088）。 */
function selectionCommands(
  ctx: Context,
): Pick<TreeCommands, 'startSelection' | 'pressInSelection' | 'exitSelection' | 'archiveSelected'> {
  return {
    startSelection: ({ key }, { getState, setState }) => {
      setState({ ...getState(), selection: startedSelection(key), renamingKey: null });
      return {};
    },
    pressInSelection: ({ key, isRange }, { getState, setState }) => {
      const state = getState();
      const selection =
        state.selection === null
          ? startedSelection(key)
          : pressedSelection(state.selection, key, {
              isRange,
              visibleKeys: visibleConversationKeys(state),
            });
      setState({ ...state, selection, renamingKey: null });
      return {};
    },
    exitSelection: (_input, { getState, setState }) => {
      setState({ ...getState(), selection: null });
      return {};
    },
    // 选上的都不在列表上了（别处归档了）：没有可归档的，退出选择模式（照内部引擎的客户端）
    archiveSelected: async (_input, self) => {
      const state = self.getState();
      if (state.selection === null) {
        return {};
      }
      const keys = selectionKeysIn(state.selection, listedConversationKeys(state));
      const refs = keys.map((key) => refOfKey(state.data, key)).filter((ref) => ref !== undefined);
      if (refs.length === 0) {
        self.setState({ ...state, selection: null });
        return {};
      }
      await requestArchive(ctx, refs, self);
      return {};
    },
  };
}

/**
 * 等刚拿着的对话取到对话本身（分叉要从它取 CLI、模型、目录）。
 * @throws （Promise 失败）后台说没有这个对话时；agent对话树关掉时
 */
function untilLoaded(
  conversations: SharedConversations,
  ref: ConversationRef,
  signal: CancelSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const settle = (): boolean => {
      const conversation = conversations.get(ref);
      if (conversation?.phase === 'missing') {
        reject(new Error('这个对话已经不在了'));
        return true;
      }
      const isLoaded = conversation?.agent !== null && conversation?.agent !== undefined;
      if (isLoaded) {
        resolve();
      }
      return isLoaded;
    };
    if (settle()) {
      return;
    }
    const stopWatching = conversations.subscribe(ref, () => {
      if (settle()) {
        stopWatching();
        stopCancel();
      }
    });
    const stopCancel = signal.onCancel(() => {
      stopWatching();
      reject(new Error('agent对话树已经关掉了'));
    });
  });
}

/**
 * 从这个对话分叉出一份草稿：分叉要这个对话有使用者、已经取到，先拿着它等取到，分完就放。没分成时树上提示原因，回 `null`。
 */
async function forkDraftOf(
  ctx: Context,
  ref: ConversationRef,
  self: StateAccess & Pick<CommandContext<TreeState>, 'signal'>,
): Promise<ConversationLease | null> {
  const source = ctx.conversations.acquire(ref, { isFull: false });
  try {
    await untilLoaded(ctx.conversations, ref, self.signal);
    return await ctx.conversations.fork(ref, undefined);
  } catch (error) {
    self.setState({ ...self.getState(), notice: { kind: 'forkFailed', reason: messageOf(error) } });
    return null;
  } finally {
    source.release();
  }
}

/** 置顶、取消置顶：只改这棵树自己记的，不经后台。 */
function pinCommands(): Pick<TreeCommands, 'setPinned' | 'unpinAll'> {
  return {
    setPinned: ({ hostId, agentId, isPinned }, { getState, setState }) => {
      const state = getState();
      const key = conversationKeyOf(hostId, agentId);
      const isAlreadyPinned = state.pinnedKeys.includes(key);
      if (isPinned && isAlreadyPinned) {
        return {};
      }
      setState({ ...state, pinnedKeys: withKey(state.pinnedKeys, key, isPinned) });
      return {};
    },
    unpinAll: (_input, { getState, setState }) => {
      setState({ ...getState(), pinnedKeys: [] });
      return {};
    },
  };
}

/** 经后台清掉一个对话的未读；失败时树上提示原因。回成没成。 */
async function clearAttentionOf(
  ctx: Context,
  ref: ConversationRef,
  self: StateAccess,
): Promise<boolean> {
  try {
    await ctx.agents.call('clearAttention', ref);
    return true;
  } catch (error) {
    self.setState({
      ...self.getState(),
      notice: { kind: 'markReadFailed', reason: messageOf(error) },
    });
    return false;
  }
}

/** 标为已读（一个对话，或者一个项目里跑完了没看、出错了没看的全部，一个没成就停下）、标回未读。 */
function readCommands(
  ctx: Context,
): Pick<TreeCommands, 'markRead' | 'markUnread' | 'markProjectRead'> {
  return {
    markRead: async (ref, self) => {
      await clearAttentionOf(ctx, ref, self);
      return {};
    },
    markUnread: async (ref, { getState, setState }) => {
      try {
        await ctx.agents.call('markUnread', ref);
      } catch (error) {
        setState({ ...getState(), notice: { kind: 'markUnreadFailed', reason: messageOf(error) } });
      }
      return {};
    },
    markProjectRead: async ({ hostId, workspaceId }, self) => {
      const unread = self
        .getState()
        .data.conversations.filter(
          ({ hostId: each, agent }) =>
            each === hostId &&
            agent.workspaceId === workspaceId &&
            isUnread(conversationState(agent)),
        );
      for (const { agent } of unread) {
        if (!(await clearAttentionOf(ctx, { hostId, agentId: agent.id }, self))) {
          break;
        }
      }
      return {};
    },
  };
}

/** 分叉、在访达中显示、拷到系统剪贴板。 */
function outsideCommands(
  ctx: Context,
): Pick<TreeCommands, 'forkConversation' | 'revealFolder' | 'copyText'> {
  return {
    forkConversation: async (ref, self) => {
      const draft = await forkDraftOf(ctx, ref, self);
      if (draft !== null) {
        await openDraft(ctx, draft, self);
      }
      return {};
    },
    revealFolder: async (input, { getState, setState }) => {
      try {
        await ctx.fs.call('reveal', input);
      } catch (error) {
        setState({ ...getState(), notice: { kind: 'revealFailed', reason: messageOf(error) } });
      }
      return {};
    },
    // 写系统剪贴板要赶在用户这次点击、按键的激活还在时，所以第一个 await 就是它（需求 0113）
    copyText: async ({ text }, { getState, setState }) => {
      try {
        await ctx.clipboard.writeText(text);
      } catch (error) {
        if (!(error instanceof RemoteError)) {
          throw error;
        }
        setState({
          ...getState(),
          notice: { kind: 'copyFailed', failure: clipboardFailureOf(error) },
        });
      }
      return {};
    },
  };
}

/** 导出为 Markdown 文件（需求 0160）：写好了说写在哪，太长、出错也在树上说。 */
function exportCommands(ctx: Context): Pick<TreeCommands, 'exportMarkdown'> {
  return {
    exportMarkdown: async ({ hostId, agentId, locale }, { getState, setState }) => {
      try {
        const outcome = await exportConversation(
          ctx,
          exportRequestOf(getState(), { hostId, agentId, locale }),
        );
        if (outcome.kind === 'exported') {
          setState({ ...getState(), notice: { kind: 'exported', path: outcome.path } });
        }
        if (outcome.kind === 'tooLong') {
          setState({ ...getState(), notice: { kind: 'exportTooLong' } });
        }
      } catch (error) {
        setState({ ...getState(), notice: { kind: 'exportFailed', reason: messageOf(error) } });
      }
      return {};
    },
  };
}

// 树上有的对话才能导：要它的标题、模型；在项目里的写目录，不带目录的（私有目录里的）不写
function exportRequestOf(
  state: TreeState,
  input: ConversationRef & { readonly locale: Locale },
): ExportRequest {
  const conversation = state.data.conversations.find(
    ({ hostId, agent }) => hostId === input.hostId && agent.id === input.agentId,
  );
  if (conversation === undefined) {
    throw new Error(`树上没有这个对话了：${input.agentId}`);
  }
  const { agent } = conversation;
  const key = projectKeyOf({ hostId: input.hostId, workspaceId: agent.workspaceId });
  const folderPath = state.data.chatWorkspaceKeys.includes(key) ? null : agent.cwd;
  return { hostId: input.hostId, agent, folderPath, locale: input.locale };
}

/** 已归档视图：进、出、加载更多，在里面恢复对话。 */
function archivedViewCommands(
  ctx: Context,
): Pick<
  TreeCommands,
  'openArchived' | 'closeArchived' | 'showMoreArchived' | 'unarchiveConversation'
> {
  return {
    openArchived: ({ scope }, { getState, setState }) => {
      const archivedView = { scope, shownCount: ARCHIVED_PAGE_SIZE };
      setState({
        ...getState(),
        archivedView,
        searchQuery: null,
        renamingKey: null,
        selection: null,
      });
      return {};
    },
    closeArchived: (_input, { getState, setState }) => {
      const state = getState();
      // 从顶上那一行进来的（看全部）没有进来的那一行，不选
      const selectedKey = state.archivedView?.scope ?? null;
      setState({ ...state, archivedView: null, selectedKey });
      return {};
    },
    showMoreArchived: (_input, { getState, setState }) => {
      const { archivedView } = getState();
      if (archivedView !== null) {
        const shownCount = archivedView.shownCount + ARCHIVED_PAGE_SIZE;
        setState({ ...getState(), archivedView: { ...archivedView, shownCount } });
      }
      return {};
    },
    unarchiveConversation: async (ref, self) => {
      const selectedKey = selectionAfterRemoving(self.getState(), [
        conversationKeyOf(ref.hostId, ref.agentId),
      ]);
      if (await unarchiveNow(ctx, ref, self)) {
        const state = self.getState();
        // 底部「撤销」那一批里有这个对话的话，它已经恢复了，从那一批里拿掉；拿空了撤销就没意思了
        const rest = (state.lastArchived ?? []).filter((each) => each.agentId !== ref.agentId);
        const lastArchived = rest.length === 0 ? null : rest;
        self.setState({ ...state, selectedKey, lastArchived });
      }
      return {};
    },
  };
}

/** 这棵树的项目：添加（按路径或者经文件选择器）、移除、关掉添加失败的提示。 */
function projectCommands(
  ctx: Context,
): Pick<TreeCommands, 'addProject' | 'removeProject' | 'dismissNotice'> {
  return {
    addProject: async ({ path }, { getState, setState }) => {
      const folder =
        path === undefined
          ? await pickProjectFolder(ctx, getState().projects)
          : { hostId: requireLocalHostId(ctx.hosts), path };
      if (folder === null) {
        return {};
      }
      setState({ ...getState(), notice: null });
      try {
        const workspace = await ctx.workspaces.call('open', folder);
        const project = { hostId: folder.hostId, workspaceId: workspace.id, path: workspace.path };
        setState(withProjectAdded(getState(), project));
      } catch (error) {
        setState({ ...getState(), notice: { kind: 'addProjectFailed', reason: messageOf(error) } });
      }
      return {};
    },
    removeProject: (ref, { getState, setState }) => {
      const state = getState();
      const key = projectKeyOf(ref);
      setState({
        ...state,
        projects: state.projects.filter((project) => projectKeyOf(project) !== key),
        collapsedKeys: withKey(state.collapsedKeys, key, false),
        expandedKeys: withKey(state.expandedKeys, key, false),
        flashKey: state.flashKey === key ? null : state.flashKey,
        archivedView: state.archivedView?.scope === key ? null : state.archivedView,
      });
      return {};
    },
    dismissNotice: (_input, { getState, setState }) => {
      setState({ ...getState(), notice: null });
      return {};
    },
  };
}

// 存下来的只有在不在、只看哪一处；列到第几个不存，重开时从头列
function restoredArchivedView(persisted: TreePersisted): ArchivedView | null {
  const saved = persisted.archivedView;
  return saved === null ? null : { scope: saved.scope, shownCount: ARCHIVED_PAGE_SIZE };
}

/** 新建的树存下来的样子：没有项目、都展开、不在搜索也不在已归档视图、没有置顶。 */
const NEW_TREE: TreePersisted = {
  projects: [],
  collapsedKeys: [],
  expandedKeys: [],
  searchQuery: null,
  archivedView: null,
  pinnedKeys: [],
};

/** agent对话树打开时的状态：存下来的照着恢复，新建的树是空的；后台数据等接上再来。 */
function initialStateOf(persisted: TreePersisted | undefined): TreeState {
  const saved = persisted ?? NEW_TREE;
  return {
    projects: saved.projects,
    collapsedKeys: saved.collapsedKeys,
    expandedKeys: saved.expandedKeys,
    searchQuery: saved.searchQuery,
    selectedKey: null,
    flashKey: null,
    renamingKey: null,
    notice: null,
    selection: null,
    pendingArchive: null,
    lastArchived: null,
    archivedView: restoredArchivedView(saved),
    openedDraftKeys: [],
    pinnedKeys: saved.pinnedKeys,
    data: EMPTY_TREE_DATA,
    backend: { phase: 'starting' },
  };
}

/** agent对话树：列出这棵树加的项目和项目里的对话、不带目录的对话；打开对话、开新对话、加项目都从这里走。 */
export const treeModel = defineModel({
  type: 'openatelier.agent-tree/tree',
  params: z.object({}),
  persisted: persistedSchema,
  persistedVersion: PERSISTED_VERSION,
  migrate: migratePersisted,
  commands: TREE_COMMANDS,
  create(ctx: Context, _params: Record<string, never>, persisted: TreePersisted | undefined) {
    return {
      state: initialStateOf(persisted),
      // 卡片滚出视野、切到别的页签时也接着订：列表是共享的、很便宜，树上的状态点要一直是新的
      start: (self: CommandContext<TreeState>) => {
        const disconnect = connectTreeSources(ctx, ({ backend, data }) => {
          self.setState(withSentDraftsPlaced({ ...self.getState(), backend, data }));
        });
        self.signal.onCancel(disconnect);
      },
      snapshot: (state: TreeState): TreePersisted => ({
        projects: [...state.projects],
        collapsedKeys: [...state.collapsedKeys],
        expandedKeys: [...state.expandedKeys],
        searchQuery: state.searchQuery,
        archivedView: state.archivedView === null ? null : { scope: state.archivedView.scope },
        pinnedKeys: [...state.pinnedKeys],
      }),
      commands: {
        ...layoutCommands(),
        ...searchCommands(),
        ...conversationCommands(ctx),
        ...projectCommands(ctx),
        ...renameCommands(ctx),
        ...archiveCommands(ctx),
        ...selectionCommands(ctx),
        ...archivedViewCommands(ctx),
        ...pinCommands(),
        ...readCommands(ctx),
        ...outsideCommands(ctx),
        ...exportCommands(ctx),
        retryConnection: () => {
          const local = ctx.hosts.local();
          if (local !== undefined) {
            ctx.hosts.retryNow(local.address);
          }
          return {};
        },
      },
    };
  },
});
