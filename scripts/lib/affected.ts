/**
 * 合并门槛按改动挑测试（需求 0098）：只改了插件、文档、个别测试时，单测、端到端、lint、格式只跑受影响的那部分；
 * 改到大家都依赖的东西就跑全量。门槛里没跑的，合进 alpha 之后由合并后检查补跑全量。
 * 挑选只看 package.json 里写的依赖，运行时才连上的关系看不到：冒烟用例接住一部分，其余靠合并后检查（docs/testing.md）。
 */
import type { ChangedFile } from './git.ts';
import type { WorkspacePackage } from './workspace.ts';

/** 跑全量，或者挑出来的各项要查什么；e2eTargets 是 `all` 时端到端跑全量。 */
export type TestSelection =
  | { readonly isFull: true; readonly reason: string }
  | {
      readonly isFull: false;
      readonly unitDirs: readonly string[];
      readonly e2eTargets: readonly string[] | 'all';
      readonly lintTargets: readonly string[];
      readonly formatFiles: readonly string[];
    };

// 改到就跑全量的目录：所有插件和应用都依赖的包；把插件装在一起的应用；门槛本身；画布外壳的用例拿来演示的测试插件
const FULL_PREFIXES: ReadonlyMap<string, string> = new Map([
  ['packages/', '大家都依赖的包'],
  ['vendor/', '大家都依赖的包'],
  ['apps/', '把所有插件装在一起的应用'],
  ['scripts/', '门槛和仓库脚本'],
  ['tests/fixtures/', '画布外壳的用例用到的测试插件'],
]);
const DOC_PREFIXES: readonly string[] = ['docs/', '.agents/'];
const DOC_FILES: ReadonlySet<string> = new Set(['LICENSE']);
const MARKDOWN = '.md';
const E2E_ROOT = 'tests/e2e/';
const E2E_SPEC = '.spec.ts';
// 门槛里不跑的测试：Mac 客户端在合并后检查里跑，主链路验收跟着引擎契约测试的规则走
const OUTSIDE_GATE_TESTS: readonly string[] = ['tests/desktop/', 'tests/chain/'];
const ALL_E2E = 'all';

// agent对话框的端到端从 agent对话树上开新对话，agent对话树的端到端点开 agent对话框：两边改了都跑这几组
const CONVERSATION_E2E: readonly string[] = [
  'tests/e2e/conversation-tree/',
  'plugins/chat/e2e/',
  'tests/e2e/fake-agents-host.spec.ts',
];

const CHAT_APPEARANCE_E2E = 'tests/e2e/chat-appearance/';

/** 插件对应哪几组端到端用例。表里没有的插件改了，端到端跑全量。 */
const PLUGIN_E2E: ReadonlyMap<string, readonly string[]> = new Map([
  ['plugins/agent-tree', CONVERSATION_E2E],
  // 外观的端到端（需求 0135）查整张 agent对话框，里面有对话内容显示画的东西
  ['plugins/chat', [...CONVERSATION_E2E, CHAT_APPEARANCE_E2E]],
  ['plugins/chat-renderers', ['plugins/chat/e2e/', CHAT_APPEARANCE_E2E]],
  // agent对话框的端到端起的是真引擎
  ['plugins/engine', ['plugins/chat/e2e/']],
  ['plugins/files', ['tests/e2e/file-tree/']],
  ['plugins/file-picker', ['tests/e2e/file-picker/']],
  ['plugins/settings', ['tests/e2e/settings/']],
]);

/** 挑着跑端到端时总带上的：页面能打开、控制台没报错（插件注册出错在这报）；英文界面列出所有插件登记的卡片。 */
export const SMOKE_E2E: readonly string[] = [
  'tests/e2e/web-entry.spec.ts',
  'tests/e2e/canvas-shell/locale.spec.ts',
];

type FileKind =
  | { readonly kind: 'full'; readonly why: string }
  | { readonly kind: 'doc' }
  | { readonly kind: 'plugin'; readonly dir: string }
  | { readonly kind: 'e2e'; readonly target: string }
  | { readonly kind: 'other-test' };

function isDoc(path: string): boolean {
  const isInDocDir = DOC_PREFIXES.some((prefix) => path.startsWith(prefix));
  return isInDocDir || path.endsWith(MARKDOWN) || DOC_FILES.has(path);
}

/** 端到端目录下的文件属于哪一组：子目录里的是那一组；根目录下的用例是它自己；根目录下别的是共用的辅助代码。 */
function e2eTargetOf(path: string): string {
  const rest = path.slice(E2E_ROOT.length);
  const slash = rest.indexOf('/');
  if (slash >= 0) {
    return `${E2E_ROOT}${rest.slice(0, slash + 1)}`;
  }
  return rest.endsWith(E2E_SPEC) ? path : ALL_E2E;
}

function classify(path: string, pluginDirs: readonly string[]): FileKind {
  if (isDoc(path)) {
    return { kind: 'doc' };
  }
  if (!path.includes('/')) {
    return { kind: 'full', why: '仓库根目录的配置' };
  }
  const fullPrefix = [...FULL_PREFIXES.keys()].find((prefix) => path.startsWith(prefix));
  if (fullPrefix !== undefined) {
    return { kind: 'full', why: FULL_PREFIXES.get(fullPrefix) ?? '' };
  }
  const plugin = pluginDirs.find((dir) => path.startsWith(`${dir}/`));
  if (plugin !== undefined) {
    return { kind: 'plugin', dir: plugin };
  }
  if (path.startsWith(E2E_ROOT)) {
    return { kind: 'e2e', target: e2eTargetOf(path) };
  }
  if (OUTSIDE_GATE_TESTS.some((prefix) => path.startsWith(prefix))) {
    return { kind: 'other-test' };
  }
  return { kind: 'full', why: '挑选规则不认识的路径' };
}

function sortedUnique(items: readonly string[]): string[] {
  return [...new Set(items)].toSorted();
}

/** 这些包，加上照依赖图（直接或间接）依赖它们的包。 */
function withDependents(dirs: readonly string[], packages: readonly WorkspacePackage[]): string[] {
  const affected = new Set(dirs);
  let isGrowing = dirs.length > 0;
  while (isGrowing) {
    const added = packages.filter(
      (pkg) => !affected.has(pkg.dir) && pkg.dependencies.some((dep) => affected.has(dep)),
    );
    for (const pkg of added) {
      affected.add(pkg.dir);
    }
    isGrowing = added.length > 0;
  }
  return [...affected].toSorted();
}

function e2eTargetsOf(
  pluginDirs: readonly string[],
  e2eTargets: readonly string[],
): readonly string[] | 'all' {
  const pluginTargets = pluginDirs.map((dir) => PLUGIN_E2E.get(dir));
  const hasUnmappedPlugin = pluginTargets.some((targets) => targets === undefined);
  if (hasUnmappedPlugin || e2eTargets.includes(ALL_E2E)) {
    return ALL_E2E;
  }
  const targets = [...pluginTargets.flatMap((each) => each ?? []), ...e2eTargets];
  return targets.length === 0 ? [] : sortedUnique([...targets, ...SMOKE_E2E]);
}

/** 照改了哪些文件挑这一轮要跑什么。 */
export function selectTests(
  changes: readonly ChangedFile[],
  packages: readonly WorkspacePackage[],
): TestSelection {
  const pluginDirs = packages.map((pkg) => pkg.dir).filter((dir) => dir.startsWith('plugins/'));
  const classified = changes.map((change) => ({ change, kind: classify(change.path, pluginDirs) }));
  for (const { change, kind } of classified) {
    if (kind.kind === 'full') {
      return { isFull: true, reason: `改到 ${change.path}（${kind.why}），跑全量` };
    }
  }
  const changedPlugins = sortedUnique(
    classified.flatMap(({ kind }) => (kind.kind === 'plugin' ? [kind.dir] : [])),
  );
  const e2eFiles = classified.flatMap(({ kind }) => (kind.kind === 'e2e' ? [kind.target] : []));
  const existing = classified.filter(({ change }) => !change.isDeleted);
  const testFiles = existing
    .filter(({ kind }) => kind.kind === 'e2e' || kind.kind === 'other-test')
    .map(({ change }) => change.path);
  const unitDirs = withDependents(changedPlugins, packages);
  return {
    isFull: false,
    unitDirs,
    e2eTargets: e2eTargetsOf(changedPlugins, e2eFiles),
    lintTargets: sortedUnique([...unitDirs, ...testFiles]),
    formatFiles: sortedUnique(existing.map(({ change }) => change.path)),
  };
}

const LIST_SEPARATOR = '、';

function listOrSkip(items: readonly string[]): string {
  return items.length === 0 ? '没有要查的，不跑' : items.join(LIST_SEPARATOR);
}

/** 打印在门禁输出最前面：这一轮跑全量还是挑着跑、各项挑了什么。快检没有端到端，不提。 */
export function describeSelection(
  selection: TestSelection,
  options: { readonly hasE2e: boolean },
): string {
  if (selection.isFull) {
    return `跑全量：${selection.reason}`;
  }
  const unit =
    selection.unitDirs.length === 0 ? '没改到包，不跑' : selection.unitDirs.join(LIST_SEPARATOR);
  const e2e = selection.e2eTargets === ALL_E2E ? '全量' : listOrSkip(selection.e2eTargets);
  const format =
    selection.formatFiles.length === 0
      ? listOrSkip([])
      : `${String(selection.formatFiles.length)} 个文件`;
  const lines = [
    '按改动挑着跑（没跑的合进 alpha 以后由合并后检查补跑全量；怀疑挑漏了加 --full）：',
    `  单测：${unit}`,
    ...(options.hasE2e ? [`  端到端：${e2e}`] : []),
    `  lint：${listOrSkip(selection.lintTargets)}`,
    `  格式：${format}`,
  ];
  return lines.join('\n');
}
