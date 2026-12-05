import type { AgentId, HostId } from '@openatelier/sdk';
import { conversationState, type ConversationState } from './conversation-state.ts';
import {
  activityTimeOf,
  conversationKeyOf,
  groupConversations,
  lastSegmentOf,
  projectKeyOf,
  SECTION_KEYS,
  type TreeConversation,
  type TreeData,
  type TreeView,
} from './tree-rows.ts';

/** 命中的那一段：`[start, end)`，按 UTF-16 下标。 */
export interface TextMatch {
  readonly start: number;
  readonly end: number;
}

/** 搜索结果里的一个对话。 */
export interface SearchHit {
  readonly key: string;
  readonly hostId: HostId;
  readonly agentId: AgentId;
  readonly title: string | null;
  /** 标题里命中的那一段，要高亮；是靠项目名命中的、或者没输入搜索词时为 `null`。 */
  readonly titleMatch: TextMatch | null;
  readonly state: ConversationState;
  readonly time: string;
}

/** 搜索结果按位置分组：一个项目一组，不带目录的对话一组（`name` 为 `null`，显示成「对话」）。 */
export interface SearchGroup {
  readonly key: string;
  readonly name: string | null;
  readonly nameMatch: TextMatch | null;
  readonly hits: readonly SearchHit[];
}

/** 一次搜索的结果：分好的组、命中的对话数。 */
export interface SearchResult {
  readonly groups: readonly SearchGroup[];
  readonly hitCount: number;
}

/** 在 `text` 里找第一处 `query`，不分大小写；`query` 是空的或者找不到时为 `null`。 */
export function findMatch(text: string, query: string): TextMatch | null {
  const needle = query.trim().toLowerCase();
  if (needle === '') {
    return null;
  }
  const start = text.toLowerCase().indexOf(needle);
  if (start < 0) {
    return null;
  }
  return { start, end: start + needle.length };
}

function hitOf(conversation: TreeConversation, titleMatch: TextMatch | null): SearchHit {
  const { hostId, agent } = conversation;
  return {
    key: conversationKeyOf(hostId, agent.id),
    hostId,
    agentId: agent.id,
    title: agent.title,
    titleMatch,
    state: conversationState(agent),
    time: activityTimeOf(agent),
  };
}

interface Location {
  readonly key: string;
  readonly name: string | null;
  readonly conversations: readonly TreeConversation[];
}

function searchGroup(location: Location, query: string): SearchGroup | undefined {
  const { key, name, conversations } = location;
  const nameMatch = name === null ? null : findMatch(name, query);
  const isMatchingEverything = query.trim() === '' || nameMatch !== null;
  const hits = conversations.flatMap((conversation) => {
    const titleMatch = findMatch(conversation.agent.title ?? '', query);
    const isHit = isMatchingEverything || titleMatch !== null;
    return isHit ? [hitOf(conversation, titleMatch)] : [];
  });
  return hits.length === 0 ? undefined : { key, name, nameMatch, hits };
}

/**
 * 在这棵树看得到的、没归档的对话里搜：按标题和项目名，不分大小写；项目名命中时这个项目的对话全算命中。
 * 搜索词是空的时列出全部。组的先后跟树一样：项目按树里的先后，不带目录的对话在最后；组内新的在上。
 */
export function searchTree(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
  query: string,
): SearchResult {
  const { byProject, chats } = groupConversations(view, data);
  const projectGroups = view.projects.map((project) => {
    const key = projectKeyOf(project);
    const name = data.workspaces.get(key)?.name ?? lastSegmentOf(project.path);
    return searchGroup({ key, name, conversations: byProject.get(key) ?? [] }, query);
  });
  const chatGroup = searchGroup(
    { key: SECTION_KEYS.chats, name: null, conversations: chats },
    query,
  );
  const groups = [...projectGroups, chatGroup].filter(
    (group): group is SearchGroup => group !== undefined,
  );
  const hitCount = groups.reduce((total, group) => total + group.hits.length, 0);
  return { groups, hitCount };
}
