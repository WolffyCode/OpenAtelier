import type { Agent, AgentId, HostId, WorkspaceId } from '@openatelier/sdk';
import {
  conversationState,
  isUnread,
  mostUrgentState,
  type ConversationState,
} from './conversation-state.ts';

/** 树里加的一个项目：哪台 host 上的哪个目录。路径也存一份，目录记录对不上时还能显示是哪个目录。 */
export interface TreeProject {
  readonly hostId: HostId;
  readonly workspaceId: WorkspaceId;
  readonly path: string;
}

/** 一个对话，连同它在哪台 host 上。 */
export interface TreeConversation {
  readonly hostId: HostId;
  readonly agent: Agent;
}

/** 三个分区：「置顶」放置顶的对话（有才出），「项目」放这棵树加的目录，「对话」放不带目录的对话。 */
type TreeSection = 'pinned' | 'projects' | 'chats';

/** 列表上的一行。`key` 在一棵树里唯一，收起、展开、选中、键盘走到哪都按它认；`parentKey` 是它所在的项目或分区。 */
export type TreeRow =
  | {
      readonly kind: 'section';
      readonly key: string;
      readonly section: TreeSection;
      readonly isCollapsed: boolean;
      /** 里面最要紧的状态，收起时显示。 */
      readonly state: ConversationState;
      /** 里面归档了几个对话。 */
      readonly archivedCount: number;
    }
  | {
      readonly kind: 'project';
      readonly key: string;
      readonly parentKey: string;
      readonly project: TreeProject;
      readonly name: string;
      readonly path: string;
      readonly isCollapsed: boolean;
      readonly state: ConversationState;
      /** 这个项目里归档了几个对话。 */
      readonly archivedCount: number;
      /** 这个项目里跑完了没看、出错了没看的有几个。 */
      readonly unreadCount: number;
    }
  | {
      readonly kind: 'conversation';
      readonly key: string;
      readonly parentKey: string;
      readonly hostId: HostId;
      readonly agentId: AgentId;
      readonly title: string | null;
      /** 对话用的提供方 id（`agent.provider`），行首按它出这个 CLI 的图标（需求 0134）。 */
      readonly provider: string;
      readonly state: ConversationState;
      /** 行尾显示的时间：最后一次发消息的时间，没发过用创建时间。 */
      readonly time: string;
      readonly isPinned: boolean;
      /** 它所在项目的路径；不带目录的对话为 `null`。 */
      readonly folderPath: string | null;
      /** CLI 自己的会话编号和接着聊的命令（`agent.cliSession`，需求 0161）。 */
      readonly cliSession: Agent['cliSession'];
      /** 已经停下（空闲、关了、出错），不是在跑、刚起来：后台只给停下的对话「标为未读」（需求 0159）。 */
      readonly isSettled: boolean;
    }
  | {
      readonly kind: 'showMore';
      readonly key: string;
      readonly parentKey: string;
      readonly hiddenCount: number;
    }
  | { readonly kind: 'showLess'; readonly key: string; readonly parentKey: string }
  /** 空的地方一行淡字：「项目」分区里是「暂无项目」，项目、「对话」分区里是「暂无对话」。 */
  | { readonly kind: 'empty'; readonly key: string; readonly parentKey: string }
  /** 已归档视图里一组的标题：项目名；`name` 为 `null` 是不带目录的对话，显示成「对话」。 */
  | { readonly kind: 'archivedGroup'; readonly key: string; readonly name: string | null }
  /** 已归档视图里的一个对话。 */
  | {
      readonly kind: 'archived';
      readonly key: string;
      readonly hostId: HostId;
      readonly agentId: AgentId;
      readonly title: string | null;
      /** 同对话行的 `provider`。 */
      readonly provider: string;
      readonly archivedAt: string;
    }
  /** 已归档视图最后一行「加载更多」。 */
  | { readonly kind: 'loadMore'; readonly key: string; readonly remaining: number }
  /** 列表最底下的「已归档 N」，点进已归档视图（需求 0168）；这棵树看得到的对话没有归档的时不出。 */
  | { readonly kind: 'archivedEntry'; readonly key: string; readonly count: number };

/** 列表上的一个对话。 */
export type ConversationRow = Extract<TreeRow, { readonly kind: 'conversation' }>;

/** 一棵树怎么摆：加了哪些项目和先后、收起了什么、哪几处点过「显示更多」、置顶了哪些对话和先后、选中了哪一行。 */
export interface TreeView {
  readonly projects: readonly TreeProject[];
  readonly collapsedKeys: readonly string[];
  readonly expandedKeys: readonly string[];
  readonly pinnedKeys: readonly string[];
  readonly selectedKey: string | null;
}

/** 后台的数据：没归档的对话、知道的目录名字，以及哪些目录是不带目录的对话的私有目录。都是纯数据，能直接放进模型的状态。 */
export interface TreeData {
  readonly conversations: readonly TreeConversation[];
  /** 归档了的对话：已归档视图和「已归档 N」用。 */
  readonly archived: readonly TreeConversation[];
  /** 按 {@link projectKeyOf} 查目录的显示名和规范化后的路径；查不到时用树里存的路径。 */
  readonly workspaces: Readonly<Record<string, { readonly name: string; readonly path: string }>>;
  /** 私有目录，按 {@link projectKeyOf} 认；在这些目录里的对话放进「对话」分区。 */
  readonly chatWorkspaceKeys: readonly string[];
}

/** 还没拿到后台数据时的样子。 */
export const EMPTY_TREE_DATA: TreeData = {
  conversations: [],
  archived: [],
  workspaces: {},
  chatWorkspaceKeys: [],
};

/** 一处先列几条，其余收进「显示更多」。 */
export const FIRST_SHOWN = 5;

/** 分区的 key。 */
export const SECTION_KEYS = {
  pinned: 'section/pinned',
  projects: 'section/projects',
  chats: 'section/chats',
} as const;

/** 一个目录在树里的 key，收起、展开、选中都按它认。 */
export function projectKeyOf(ref: {
  readonly hostId: HostId;
  readonly workspaceId: WorkspaceId;
}): string {
  return `project/${ref.hostId}/${ref.workspaceId}`;
}

/** 一个对话在树里的 key。 */
export function conversationKeyOf(hostId: HostId, agentId: AgentId): string {
  return `conversation/${hostId}/${agentId}`;
}

/** 对话的排序时间：最后一次发消息的时间，没发过用创建时间。 */
function activityTimeOf(agent: Agent): string {
  return agent.lastUserMessageAt ?? agent.createdAt;
}

/** 新的在上；同一时刻按创建时间，再按 id，保证次序稳定。 */
function compareByActivity(left: TreeConversation, right: TreeConversation): number {
  const byActivity = activityTimeOf(right.agent).localeCompare(activityTimeOf(left.agent));
  if (byActivity !== 0) {
    return byActivity;
  }
  const byCreation = right.agent.createdAt.localeCompare(left.agent.createdAt);
  if (byCreation !== 0) {
    return byCreation;
  }
  return left.agent.id.localeCompare(right.agent.id);
}

/** 路径最后一段，目录记录还没到时当名字用。 */
function lastSegmentOf(path: string): string {
  const segments = path.split(/[\\/]/u).filter((segment) => segment !== '');
  return segments.at(-1) ?? path;
}

/** 项目的显示名：目录记录里的名字，还没拿到时用路径最后一段。 */
export function projectNameOf(project: TreeProject, data: TreeData): string {
  return data.workspaces[projectKeyOf(project)]?.name ?? lastSegmentOf(project.path);
}

/** 按所在的位置分好的对话：每个项目一组（按项目的 key）、「对话」分区一组。 */
interface ConversationsByPlace {
  readonly byProject: ReadonlyMap<string, TreeConversation[]>;
  readonly chats: TreeConversation[];
}

/** 把 `conversations` 按所在的位置分好，组内保持原来的先后；不在这棵树里的对话不要。 */
export function groupByPlace(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
  conversations: readonly TreeConversation[],
): ConversationsByPlace {
  const byProject = new Map<string, TreeConversation[]>(
    view.projects.map((project) => [projectKeyOf(project), []]),
  );
  const chats: TreeConversation[] = [];
  const chatWorkspaceKeys = new Set(data.chatWorkspaceKeys);
  for (const conversation of conversations) {
    const workspaceKey = projectKeyOf({
      hostId: conversation.hostId,
      workspaceId: conversation.agent.workspaceId,
    });
    if (chatWorkspaceKeys.has(workspaceKey)) {
      chats.push(conversation);
      continue;
    }
    byProject.get(workspaceKey)?.push(conversation);
  }
  return { byProject, chats };
}

/** 把没归档的对话按所在的位置分好，组内新的在上，见 {@link groupByPlace}。 */
export function groupConversations(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
): ConversationsByPlace {
  const { byProject, chats } = groupByPlace(view, data, data.conversations);
  for (const group of byProject.values()) {
    group.sort(compareByActivity);
  }
  chats.sort(compareByActivity);
  return { byProject, chats };
}

/** 一个对话放在哪：所在的项目或分区（行的 `parentKey`），它所在项目的路径（不带目录的为 `null`）。 */
interface ConversationPlace {
  readonly parentKey: string;
  readonly folderPath: string | null;
  readonly isPinned: boolean;
}

// 停下了的状态，照对话服务的「标为未读」：在跑、刚起来的都不算
const SETTLED_STATUSES: ReadonlySet<Agent['status']> = new Set(['idle', 'closed', 'error']);

/** 一个对话在列表上的那一行；搜索结果也用它，悬停按钮、右键菜单跟列表一样。 */
export function conversationRow(
  conversation: TreeConversation,
  place: ConversationPlace,
): ConversationRow {
  const { hostId, agent } = conversation;
  return {
    kind: 'conversation',
    key: conversationKeyOf(hostId, agent.id),
    ...place,
    hostId,
    agentId: agent.id,
    title: agent.title,
    provider: agent.provider,
    cliSession: agent.cliSession,
    isSettled: SETTLED_STATUSES.has(agent.status),
    state: conversationState(agent),
    time: activityTimeOf(agent),
  };
}

/**
 * 一处的对话行：不超过 {@link FIRST_SHOWN} 条、或者点过「显示更多」时全列；否则先列最新的几条，
 * 另外凡是要用户看的（不是已完成）和选中的那一行也列，其余收进「显示更多」。展开后最后一行是「收起」。
 */
function rowsOfGroup(
  group: readonly TreeConversation[],
  place: Omit<ConversationPlace, 'isPinned'>,
  view: Pick<TreeView, 'expandedKeys' | 'selectedKey'>,
): TreeRow[] {
  const { parentKey } = place;
  const rows = group.map((conversation) =>
    conversationRow(conversation, { ...place, isPinned: false }),
  );
  const isExpanded = view.expandedKeys.includes(parentKey);
  const isShowingAll = rows.length <= FIRST_SHOWN || isExpanded;
  const shownRows = isShowingAll
    ? rows
    : rows.filter((row, index) => {
        const isAttentionWanted = row.state !== 'done';
        return index < FIRST_SHOWN || isAttentionWanted || row.key === view.selectedKey;
      });
  const hiddenCount = rows.length - shownRows.length;
  if (hiddenCount > 0) {
    return [...shownRows, { kind: 'showMore', key: `more/${parentKey}`, parentKey, hiddenCount }];
  }
  if (isExpanded && rows.length > FIRST_SHOWN) {
    return [...shownRows, { kind: 'showLess', key: `less/${parentKey}`, parentKey }];
  }
  return shownRows;
}

function stateOfGroup(group: readonly TreeConversation[]): ConversationState {
  return mostUrgentState(group.map((conversation) => conversationState(conversation.agent)));
}

function unreadCountOf(group: readonly TreeConversation[]): number {
  return group.filter((conversation) => isUnread(conversationState(conversation.agent))).length;
}

/** 项目的路径：目录记录里规范化后的，还没拿到时用树里存的。 */
export function projectPathOf(project: TreeProject, data: TreeData): string {
  return data.workspaces[projectKeyOf(project)]?.path ?? project.path;
}

/** 一个置顶的对话，连同它所在项目的路径（不带目录的为 `null`）。 */
interface PinnedConversation {
  readonly conversation: TreeConversation;
  readonly folderPath: string | null;
}

/**
 * 从分好的对话里拿出置顶的：按置顶的先后排，只要这棵树里的（项目移除了、对话归档了的不要）；
 * 剩下的是各处照常列的。
 */
function splitPinned(
  view: Pick<TreeView, 'projects' | 'pinnedKeys'>,
  data: TreeData,
  active: ConversationsByPlace,
): { readonly pinned: PinnedConversation[]; readonly rest: ConversationsByPlace } {
  const pinnedKeys = new Set(view.pinnedKeys);
  const isPinned = ({ hostId, agent }: TreeConversation) =>
    pinnedKeys.has(conversationKeyOf(hostId, agent.id));
  const found = new Map<string, PinnedConversation>();
  const remember = (conversation: TreeConversation, folderPath: string | null): void => {
    found.set(conversationKeyOf(conversation.hostId, conversation.agent.id), {
      conversation,
      folderPath,
    });
  };
  for (const project of view.projects) {
    const group = active.byProject.get(projectKeyOf(project)) ?? [];
    group.filter(isPinned).forEach((each) => remember(each, projectPathOf(project, data)));
  }
  active.chats.filter(isPinned).forEach((each) => remember(each, null));
  const pinned = view.pinnedKeys.map((key) => found.get(key)).filter((each) => each !== undefined);
  const byProject = new Map(
    [...active.byProject].map(([key, group]) => [key, group.filter((each) => !isPinned(each))]),
  );
  return { pinned, rest: { byProject, chats: active.chats.filter((each) => !isPinned(each)) } };
}

// 「置顶」一组：不能收起，没有置顶的对话时整组不出
function pinnedRows(pinned: readonly PinnedConversation[]): TreeRow[] {
  if (pinned.length === 0) {
    return [];
  }
  const header: TreeRow = {
    kind: 'section',
    key: SECTION_KEYS.pinned,
    section: 'pinned',
    isCollapsed: false,
    state: stateOfGroup(pinned.map((each) => each.conversation)),
    archivedCount: 0,
  };
  const rows = pinned.map(({ conversation, folderPath }) =>
    conversationRow(conversation, { parentKey: SECTION_KEYS.pinned, folderPath, isPinned: true }),
  );
  return [header, ...rows];
}

interface SectionContent {
  readonly section: Exclude<TreeSection, 'pinned'>;
  readonly children: readonly TreeRow[];
  /** 里面最要紧的状态。 */
  readonly state: ConversationState;
  readonly archivedCount: number;
}

function emptyRowIn(parentKey: string): TreeRow {
  return { kind: 'empty', key: `empty/${parentKey}`, parentKey };
}

function sectionRows(content: SectionContent, view: TreeView): TreeRow[] {
  const { section, children, state, archivedCount } = content;
  const key = SECTION_KEYS[section];
  const isCollapsed = view.collapsedKeys.includes(key);
  const header: TreeRow = { kind: 'section', key, section, isCollapsed, state, archivedCount };
  if (isCollapsed) {
    return [header];
  }
  return children.length === 0 ? [header, emptyRowIn(key)] : [header, ...children];
}

/** 分好处的对话：`all` 是没归档的全部，`shown` 是拿掉置顶后各处照常列的，`archived` 是归档了的。 */
interface Places {
  readonly all: ConversationsByPlace;
  readonly shown: ConversationsByPlace;
  readonly archived: ConversationsByPlace;
}

function projectRows(
  project: TreeProject,
  layout: { readonly view: TreeView; readonly data: TreeData },
  places: Places,
): TreeRow[] {
  const { view, data } = layout;
  const key = projectKeyOf(project);
  const group = places.shown.byProject.get(key) ?? [];
  const isCollapsed = view.collapsedKeys.includes(key);
  const path = projectPathOf(project, data);
  const header: TreeRow = {
    kind: 'project',
    key,
    parentKey: SECTION_KEYS.projects,
    project,
    name: projectNameOf(project, data),
    path,
    isCollapsed,
    state: stateOfGroup(group),
    archivedCount: places.archived.byProject.get(key)?.length ?? 0,
    unreadCount: unreadCountOf(places.all.byProject.get(key) ?? []),
  };
  if (isCollapsed) {
    return [header];
  }
  // 对话都置顶了的项目下面什么都不写：对话在「置顶」里，不是没有
  const isWithoutConversations = (places.all.byProject.get(key) ?? []).length === 0;
  if (isWithoutConversations) {
    return [header, emptyRowIn(key)];
  }
  return [header, ...rowsOfGroup(group, { parentKey: key, folderPath: path }, view)];
}

function countOf(groups: Iterable<readonly TreeConversation[]>): number {
  return [...groups].reduce((total, group) => total + group.length, 0);
}

/**
 * 整棵树从上到下的行：有置顶的对话时最上面是「置顶」一组，然后「项目」分区（每个项目和它下面的对话）、
 * 「对话」分区（不带目录的对话）。置顶的对话不在原来的地方再列；收起的不往下展开；空的分区、没有对话的项目多一行「暂无项目」「暂无对话」。
 */
export function treeRowsOf(view: TreeView, data: TreeData): TreeRow[] {
  const all = groupConversations(view, data);
  const { pinned, rest: shown } = splitPinned(view, data, all);
  const places = { all, shown, archived: groupByPlace(view, data, data.archived) };
  const projectChildren = view.projects.flatMap((project) =>
    projectRows(project, { view, data }, places),
  );
  const chatChildren = rowsOfGroup(
    shown.chats,
    { parentKey: SECTION_KEYS.chats, folderPath: null },
    view,
  );
  return [
    ...pinnedRows(pinned),
    ...sectionRows(
      {
        section: 'projects',
        children: projectChildren,
        state: mostUrgentState([...shown.byProject.values()].map(stateOfGroup)),
        archivedCount: countOf(places.archived.byProject.values()),
      },
      view,
    ),
    ...sectionRows(
      {
        section: 'chats',
        children: chatChildren,
        state: stateOfGroup(shown.chats),
        archivedCount: places.archived.chats.length,
      },
      view,
    ),
  ];
}
