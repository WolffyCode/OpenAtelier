/**
 * 待改造插件的名单（需求 0242，《插件机制实现方案》块 D）：现有 6 个插件还是第 1 版清单、冻结着不能改，第三、四版才逐个
 * 改造；从 0242 合进集成分支起它们一个都不加载，依赖它们的测试一跑就红。名单里的路径，单测、端到端、类型检查、lint、重复
 * 代码、未用代码、引擎契约、按改动挑测试一律跳过（各工具读这一份）。
 *
 * 为什么改门禁规则（仓库硬规则第 9 条）：不排除就过不了门禁，排除又不能留口子让别人借名单躲检查。所以名单写死、**只减不加**，
 * `check:plugins` 核名单本身：名单外出现格式号 1 的插件目录失败；名单里的路径有改动（删除除外）失败，除非同一次改动把它
 * 从名单删掉；名单写的路径不存在也失败。改造完一个插件，同一个提交里把它和它的测试从名单删掉。用例文件不挪、留在原处。
 */

/** 还是第 1 版清单的插件目录。 */
export const PENDING_PLUGINS: readonly string[] = [
  'plugins/agent-tree',
  'plugins/chat',
  'plugins/chat-renderers',
  'plugins/engine',
  'plugins/file-picker',
  'plugins/files',
];

/** 依赖它们的测试（打开它们的卡、import 它们的代码、要它们的后台部分）：文件或目录。 */
export const PENDING_TESTS: readonly string[] = [
  'tests/chain',
  'tests/e2e/conversation-tree/tree-appearance.spec.ts',
  'tests/e2e/conversation-tree/tree-cli-icons.spec.ts',
  'tests/e2e/conversation-tree/tree-codex-look.spec.ts',
  'tests/e2e/conversation-tree/tree-details.spec.ts',
  'tests/e2e/conversation-tree/tree-narrow-untitled-focus.spec.ts',
  'tests/e2e/conversation-tree/tree-page.ts',
  'tests/e2e/conversation-tree/tree-search-actions.spec.ts',
  'tests/e2e/conversation-tree/tree.spec.ts',
  // 「插件」页签由 K11 重写后移出
  'tests/e2e/settings/plugins-tab.spec.ts',
  'tests/e2e/settings/plugins-host.ts',
];

/** 名单上的所有路径。 */
export const PENDING_PATHS: readonly string[] = [...PENDING_PLUGINS, ...PENDING_TESTS];

/** 这个仓库内路径（`/` 分隔、相对仓库根）在不在名单里：名单写的是文件就比整个路径，写的是目录就比它下面的。 */
export function isPendingPath(
  path: string,
  pendingPaths: readonly string[] = PENDING_PATHS,
): boolean {
  return pendingPaths.some((pending) => path === pending || path.startsWith(`${pending}/`));
}
