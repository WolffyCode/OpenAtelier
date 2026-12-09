import {
  conversationKeyOf,
  groupByPlace,
  projectKeyOf,
  projectNameOf,
  SECTION_KEYS,
  treeRowsOf,
  type TreeConversation,
  type TreeData,
  type TreeRow,
  type TreeView,
} from './tree-rows.ts';

/** 已归档视图一次列几个，其余点「加载更多」再列。只是界面上分批，数据一次都拿到了。 */
export const ARCHIVED_PAGE_SIZE = 12;

const LOAD_MORE_KEY = 'archived/more';
/** 列表最底下「已归档 N」那一行的 key。 */
export const ARCHIVED_ENTRY_KEY = 'archived/entry';

/** 已归档视图开着时的样子：只看哪一处（项目或「对话」分区的 key，`null` 是全部）、列到第几个。 */
export interface ArchivedView {
  readonly scope: string | null;
  readonly shownCount: number;
}

/** 一个归档了的对话，连同归档时间。 */
interface ArchivedItem {
  readonly conversation: TreeConversation;
  readonly archivedAt: string;
}

/** 一处归档了的对话：项目一组，不带目录的对话一组（`name` 为 `null`）。 */
interface ArchivedGroup {
  readonly key: string;
  readonly name: string | null;
  readonly items: readonly ArchivedItem[];
}

// 新归档的在上；同一时刻按 id，保证次序稳定
function compareByArchivedAt(left: ArchivedItem, right: ArchivedItem): number {
  const byTime = right.archivedAt.localeCompare(left.archivedAt);
  if (byTime !== 0) {
    return byTime;
  }
  return left.conversation.agent.id.localeCompare(right.conversation.agent.id);
}

function archivedItemsOf(conversations: readonly TreeConversation[]): ArchivedItem[] {
  const items = conversations.flatMap((conversation) => {
    const { archivedAt } = conversation.agent;
    return archivedAt === null ? [] : [{ conversation, archivedAt }];
  });
  return items.toSorted(compareByArchivedAt);
}

/**
 * 这棵树看得到的归档了的对话，按位置分组：项目按树里的先后，不带目录的对话在最后，组内新归档的在上；
 * 别的目录里的不要。`scope` 不是 `null` 时只留那一处。没有归档的组也在，名字要用。
 */
function archivedGroupsOf(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
  scope: string | null,
): ArchivedGroup[] {
  const { byProject, chats } = groupByPlace(view, data, data.archived);
  const projectGroups = view.projects.map((project) => {
    const key = projectKeyOf(project);
    const items = archivedItemsOf(byProject.get(key) ?? []);
    return { key, name: projectNameOf(project, data), items };
  });
  const chatGroup = { key: SECTION_KEYS.chats, name: null, items: archivedItemsOf(chats) };
  return [...projectGroups, chatGroup].filter((group) => scope === null || group.key === scope);
}

function countOf(groups: readonly ArchivedGroup[]): number {
  return groups.reduce((total, group) => total + group.items.length, 0);
}

function archivedRow(item: ArchivedItem): TreeRow {
  const { hostId, agent } = item.conversation;
  return {
    kind: 'archived',
    key: conversationKeyOf(hostId, agent.id),
    hostId,
    agentId: agent.id,
    title: agent.title,
    provider: agent.provider,
    archivedAt: item.archivedAt,
  };
}

/**
 * 已归档视图的行：每组一行组名、下面是这一组归档了的对话；一共只列 `shownCount` 个，还有没列的时最后一行
 * 「加载更多」。对话的 key 跟列表上的一样，选中、打开按同一个认。
 */
export function archivedRowsOf(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
  archivedView: ArchivedView,
): TreeRow[] {
  const groups = archivedGroupsOf(view, data, archivedView.scope);
  const rows: TreeRow[] = [];
  let listedCount = 0;
  for (const group of groups) {
    const listed = group.items.slice(0, archivedView.shownCount - listedCount);
    listedCount += listed.length;
    if (listed.length > 0) {
      rows.push({ kind: 'archivedGroup', key: `archivedGroup/${group.key}`, name: group.name });
      rows.push(...listed.map(archivedRow));
    }
  }
  const remaining = countOf(groups) - listedCount;
  return remaining > 0 ? [...rows, { kind: 'loadMore', key: LOAD_MORE_KEY, remaining }] : rows;
}

/** 已归档视图顶上要写的：一共几个；只看一处时那一处的名字（`null` 是「对话」分区）。 */
export interface ArchivedHeader {
  readonly count: number;
  readonly scope: { readonly name: string | null } | null;
}

/** 已归档视图顶上的「‹ 已归档 N 个」和「只看 xx ×」。 */
export function archivedHeaderOf(
  view: Pick<TreeView, 'projects'>,
  data: TreeData,
  scope: string | null,
): ArchivedHeader {
  const groups = archivedGroupsOf(view, data, scope);
  const scopeGroup = scope === null ? undefined : groups[0];
  return {
    count: countOf(groups),
    scope: scopeGroup === undefined ? null : { name: scopeGroup.name },
  };
}

/** agent对话树正文现在的行：在已归档视图里是归档了的对话；否则是列表，有归档时最底下一行「已归档 N」（需求 0168）。 */
export function visibleRowsOf(
  view: TreeView & { readonly archivedView: ArchivedView | null },
  data: TreeData,
): TreeRow[] {
  const { archivedView } = view;
  if (archivedView !== null) {
    return archivedRowsOf(view, data, archivedView);
  }
  const rows = treeRowsOf(view, data);
  const { count } = archivedHeaderOf(view, data, null);
  return count === 0 ? rows : [...rows, { kind: 'archivedEntry', key: ARCHIVED_ENTRY_KEY, count }];
}
