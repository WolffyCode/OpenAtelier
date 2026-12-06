import type { Agent, AgentId, HostId, WorkspaceId } from '@openatelier/sdk';
import {
  conversationState,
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

/** 两个分区：「项目」放这棵树加的目录，「对话」放不带目录的对话。 */
type TreeSection = 'projects' | 'chats';

/** 列表上的一行。`key` 在一棵树里唯一，收起、展开、选中、键盘走到哪都按它认；`parentKey` 是它所在的项目或分区。 */
export type TreeRow =
  | {
      readonly kind: 'section';
      readonly key: string;
      readonly section: TreeSection;
      readonly isCollapsed: boolean;
      readonly isEmpty: boolean;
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
      readonly conversationCount: number;
      readonly isCollapsed: boolean;
      readonly state: ConversationState;
      /** 这个项目里归档了几个对话。 */
      readonly archivedCount: number;
    }
  | {
      readonly kind: 'conversation';
      readonly key: string;
      readonly parentKey: string;
      readonly hostId: HostId;
      readonly agentId: AgentId;
      readonly title: string | null;
      readonly state: ConversationState;
      /** 行尾显示的时间：最后一次发消息的时间，没发过用创建时间。 */
      readonly time: string;
    }
  | {
      readonly kind: 'showMore';
      readonly key: string;
      readonly parentKey: string;
      readonly hiddenCount: number;
    }
  | { readonly kind: 'showLess'; readonly key: string; readonly parentKey: string }
  | { readonly kind: 'empty'; readonly key: string; readonly parentKey: string }
  /** 列表最底下的「已归档 N ›」，点了进已归档视图。 */
  | { readonly kind: 'archivedEntry'; readonly key: string; readonly count: number }
  /** 已归档视图里一组的标题：项目名；`name` 为 `null` 是不带目录的对话，显示成「对话」。 */
  | { readonly kind: 'archivedGroup'; readonly key: string; readonly name: string | null }
  /** 已归档视图里的一个对话。 */
  | {
      readonly kind: 'archived';
      readonly key: string;
      readonly hostId: HostId;
      readonly agentId: AgentId;
      readonly title: string | null;
      readonly archivedAt: string;
    }
  /** 已归档视图最后一行「加载更多」。 */
  | { readonly kind: 'loadMore'; readonly key: string; readonly remaining: number };

/** 列表上的一个对话。 */
type ConversationRow = Extract<TreeRow, { readonly kind: 'conversation' }>;

/** 一棵树怎么摆：加了哪些项目和先后、收起了什么、哪几处点过「显示更多」、选中了哪一行。 */
export interface TreeView {
  readonly projects: readonly TreeProject[];
  readonly collapsedKeys: readonly string[];
  readonly expandedKeys: readonly string[];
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
export const SECTION_KEYS = { projects: 'section/projects', chats: 'section/chats' } as const;

/** 列表最底下「已归档 N ›」那一行的 key。 */
export const ARCHIVED_ENTRY_KEY = 'archived/entry';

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
export function activityTimeOf(agent: Agent): string {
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

function conversationRow(conversation: TreeConversation, parentKey: string): ConversationRow {
  const { hostId, agent } = conversation;
  return {
    kind: 'conversation',
    key: conversationKeyOf(hostId, agent.id),
    parentKey,
    hostId,
    agentId: agent.id,
    title: agent.title,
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
  parentKey: string,
  view: Pick<TreeView, 'expandedKeys' | 'selectedKey'>,
): TreeRow[] {
  const rows = group.map((conversation) => conversationRow(conversation, parentKey));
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

interface SectionContent {
  readonly section: TreeSection;
  readonly children: readonly TreeRow[];
  /** 里面最要紧的状态。 */
  readonly state: ConversationState;
  readonly archivedCount: number;
}

function sectionRows(content: SectionContent, view: TreeView): TreeRow[] {
  const { section, children, state, archivedCount } = content;
  const key = SECTION_KEYS[section];
  const isCollapsed = view.collapsedKeys.includes(key);
  const isEmpty = children.length === 0;
  const header: TreeRow = {
    kind: 'section',
    key,
    section,
    isCollapsed,
    isEmpty,
    state,
    archivedCount,
  };
  if (isCollapsed) {
    return [header];
  }
  if (isEmpty) {
    return [header, { kind: 'empty', key: `empty/${key}`, parentKey: key }];
  }
  return [header, ...children];
}

function projectRows(
  project: TreeProject,
  layout: { readonly view: TreeView; readonly data: TreeData },
  places: { readonly active: ConversationsByPlace; readonly archived: ConversationsByPlace },
): TreeRow[] {
  const { view, data } = layout;
  const key = projectKeyOf(project);
  const group = places.active.byProject.get(key) ?? [];
  const isCollapsed = view.collapsedKeys.includes(key);
  const header: TreeRow = {
    kind: 'project',
    key,
    parentKey: SECTION_KEYS.projects,
    project,
    name: projectNameOf(project, data),
    path: data.workspaces[key]?.path ?? project.path,
    conversationCount: group.length,
    isCollapsed,
    state: stateOfGroup(group),
    archivedCount: places.archived.byProject.get(key)?.length ?? 0,
  };
  return isCollapsed ? [header] : [header, ...rowsOfGroup(group, key, view)];
}

function countOf(groups: Iterable<readonly TreeConversation[]>): number {
  return [...groups].reduce((total, group) => total + group.length, 0);
}

/**
 * 整棵树从上到下的行：「项目」分区（每个项目和它下面的对话）、「对话」分区（不带目录的对话）。
 * 收起的不往下展开；空的分区多一行「暂时为空」。这两处有归档的对话时，最底下一行「已归档 N ›」。
 */
export function treeRowsOf(view: TreeView, data: TreeData): TreeRow[] {
  const active = groupConversations(view, data);
  const archived = groupByPlace(view, data, data.archived);
  const projectChildren = view.projects.flatMap((project) =>
    projectRows(project, { view, data }, { active, archived }),
  );
  const projectsArchivedCount = countOf(archived.byProject.values());
  const archivedCount = projectsArchivedCount + archived.chats.length;
  const rows = [
    ...sectionRows(
      {
        section: 'projects',
        children: projectChildren,
        state: mostUrgentState([...active.byProject.values()].map(stateOfGroup)),
        archivedCount: projectsArchivedCount,
      },
      view,
    ),
    ...sectionRows(
      {
        section: 'chats',
        children: rowsOfGroup(active.chats, SECTION_KEYS.chats, view),
        state: stateOfGroup(active.chats),
        archivedCount: archived.chats.length,
      },
      view,
    ),
  ];
  if (archivedCount === 0) {
    return rows;
  }
  return [...rows, { kind: 'archivedEntry', key: ARCHIVED_ENTRY_KEY, count: archivedCount }];
}
