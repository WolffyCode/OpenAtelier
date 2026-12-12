import type { KernelContractRules } from './kernel-contracts.ts';
import type { PluginKind } from './plugin-kinds.ts';

// 内核页面侧服务的规则（需求 0264）：页面侧契约只有规则、没有 zod，入参由提供方自己核；接口类型在 @openatelier/ui 配上。
// 每个服务只开壳子此刻真要用的方法，后面要用再加（只加不改）。这一段只有系统插件用得到

const SYSTEM_ONLY: readonly PluginKind[] = ['system'];
// 只动「怎么看」、不改画布上的东西、文件、配置、对话的，按契约的规矩标 read
const READ = { risk: 'read' } as const;
const SAFE = { risk: 'safe' } as const;
const NO_TOPICS = {} as const;

/** 弹层：菜单、确认框、底部提示。 */
export const shellOverlaysRules = {
  name: 'openatelier.shell/overlays',
  version: '1.1',
  side: 'page',
  title: { 'zh-CN': '菜单和提示', en: 'Menus and notices' },
  allow: SYSTEM_ONLY,
  methods: {
    openMenu: READ,
    closeMenu: READ,
    currentMenu: READ,
    askToConfirm: READ,
    showToast: READ,
    showActionToast: READ,
    isCanvasCovered: READ,
    subscribeCovered: READ,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 避让区：贴着窗口边的那一条登记自己占了哪块，提示、放大的卡按它让开。 */
export const shellAvoidRules = {
  name: 'openatelier.shell/avoid',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '避让区', en: 'Avoid area' },
  allow: SYSTEM_ONLY,
  methods: { report: READ, current: READ, subscribe: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 命令登记表和按键分发：按主人整组登记命令和默认键；正显示的那一页登记它那几层按键。 */
export const shellShortcutsRules = {
  name: 'openatelier.shell/shortcuts',
  version: '1.1',
  side: 'page',
  title: { 'zh-CN': '命令和快捷键', en: 'Commands and shortcuts' },
  allow: SYSTEM_ONLY,
  methods: {
    registerCommands: SAFE,
    registeredCommands: READ,
    globalShortcuts: READ,
    setPageScopes: SAFE,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 设置入口（角色契约）：担设置的系统插件提供；⌘,、齿轮、画布上「去装插件」都经它找设置。 */
export const shellSettingsEntryRules = {
  name: 'openatelier.shell/settings-entry',
  version: '1.0',
  side: 'page',
  role: 'settings',
  title: { 'zh-CN': '设置入口', en: 'Settings entry' },
  allow: SYSTEM_ONLY,
  methods: {
    isOpen: READ,
    subscribe: READ,
    toggle: READ,
    close: READ,
    badge: READ,
    subscribeBadge: READ,
    openPlugins: READ,
    openPluginDetail: READ,
    // 只是发「装」再开到确认那一步，真装要在设置里亲手点
    installPlugin: SAFE,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 组件宿主：画挂着的内容、读建好的模型和组件登记表（需求 0273）。 */
export const shellComponentsRules = {
  name: 'openatelier.shell/components',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '组件宿主', en: 'Component host' },
  allow: SYSTEM_ONLY,
  methods: {
    render: READ,
    model: READ,
    subscribe: READ,
    definition: READ,
    acceptorsOf: READ,
    hasAnyPlugin: READ,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 客户端存储：能编辑还是只读、页签上的小提示（需求 0273）。 */
export const shellStorageRules = {
  name: 'openatelier.shell/storage',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '客户端存储', en: 'Client storage' },
  allow: SYSTEM_ONLY,
  methods: { isReadOnly: READ, tabNotice: READ, subscribe: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 通知和报错：操作没成功时的底部提示、记错（需求 0273）。 */
export const shellNotificationsRules = {
  name: 'openatelier.shell/notifications',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '通知和报错', en: 'Notices and errors' },
  allow: SYSTEM_ONLY,
  methods: { reportFailure: READ, reportError: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 窗口：系统的红绿灯那一条此刻多高（需求 0273）。 */
export const shellWindowRules = {
  name: 'openatelier.shell/window',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '窗口', en: 'Window' },
  allow: SYSTEM_ONLY,
  methods: { controlsBand: READ, subscribe: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 内核页面侧的服务，登记进 `KERNEL_CONTRACTS`。 */
export const SHELL_PAGE_CONTRACTS: readonly KernelContractRules[] = [
  shellOverlaysRules,
  shellAvoidRules,
  shellShortcutsRules,
  shellSettingsEntryRules,
  shellComponentsRules,
  shellStorageRules,
  shellNotificationsRules,
  shellWindowRules,
];
