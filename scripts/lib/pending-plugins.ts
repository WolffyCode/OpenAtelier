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
const PENDING_PLUGINS: readonly string[] = [
  'plugins/agent-tree',
  'plugins/chat',
  'plugins/chat-renderers',
  'plugins/engine',
  'plugins/file-picker',
  'plugins/files',
];

/**
 * 依赖它们的测试（打开它们的卡、import 它们的代码、要它们的后台部分），2026-12-11 在集成分支上实跑全量单测和端到端定的：
 * 文件或目录。
 */
const PENDING_TESTS: readonly string[] = [
  'tests/chain',
  // agent对话树
  'tests/e2e/conversation-tree/tree-appearance.spec.ts',
  'tests/e2e/conversation-tree/tree-cli-icons.spec.ts',
  'tests/e2e/conversation-tree/tree-codex-look.spec.ts',
  'tests/e2e/conversation-tree/tree-details.spec.ts',
  'tests/e2e/conversation-tree/tree-narrow-untitled-focus.spec.ts',
  'tests/e2e/conversation-tree/tree-page.ts',
  'tests/e2e/conversation-tree/tree-search-actions.spec.ts',
  'tests/e2e/conversation-tree/tree.spec.ts',
  // agent对话框和对话内容显示
  'tests/e2e/chat-appearance/chat-box.spec.ts',
  'tests/e2e/chat-appearance/chat-scenes.ts',
  'tests/e2e/chat-appearance/renderer-appearance.spec.ts',
  // 文件选择器
  'tests/e2e/file-picker/memory.spec.ts',
  'tests/e2e/file-picker/performance.spec.ts',
  'tests/e2e/file-picker/pick.spec.ts',
  'tests/e2e/file-picker/picker-page.ts',
  'tests/e2e/file-picker/picker-ui.spec.ts',
  'apps/web/src/file-picker.test.tsx',
  // 目录树
  'tests/e2e/file-tree/file-tree-page.ts',
  'tests/e2e/file-tree/file-tree.spec.ts',
  'tests/e2e/file-tree/performance.spec.ts',
  // 设置里打开文件选择器、对话树的快捷键
  'tests/e2e/settings/settings.spec.ts',
  'apps/web/src/settings.test.tsx',
  // 测试钩子的单测装着文件选择器
  'apps/web/src/test-hook.test.ts',
  // 「插件」页签由 K11 重写后移出
  'tests/e2e/settings/plugins-tab.spec.ts',
  'tests/e2e/settings/plugins-host.ts',
];

/** 名单上的所有路径。 */
export const PENDING_PATHS: readonly string[] = [...PENDING_PLUGINS, ...PENDING_TESTS];

/** 名单上的路径写成相对仓库根的 glob：文件原样，目录加 `/**`。各工具的排除项都从它来。 */
export const PENDING_GLOBS: readonly string[] = PENDING_PATHS.map((path) =>
  /\.[a-z]+$/.test(path) ? path : `${path}/**`,
);

/** 这个仓库内路径（`/` 分隔、相对仓库根）在不在名单里：名单写的是文件就比整个路径，写的是目录就比它下面的。 */
export function isPendingPath(
  path: string,
  pendingPaths: readonly string[] = PENDING_PATHS,
): boolean {
  // 目录写不写最后那个 / 都认
  const normalized = path.replace(/\/$/, '');
  return pendingPaths.some(
    (pending) => normalized === pending || normalized.startsWith(`${pending}/`),
  );
}
