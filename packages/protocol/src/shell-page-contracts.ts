import type { KernelContractRules } from './kernel-contracts.ts';
import type { PluginKind } from './plugin-kinds.ts';

// 内核页面侧服务的规则（需求 0264）：页面侧契约只有规则、没有 zod，入参由提供方自己核；接口类型在 @openatelier/ui 配上。
// 每个服务只开壳子此刻真要用的方法，后面要用再加（只加不改）。这一段只有系统插件用得到

const SYSTEM_ONLY: readonly PluginKind[] = ['system'];
// 只动「怎么看」、不改画布上的东西、文件、配置、对话的，按契约的规矩标 read
const READ = { risk: 'read' } as const;
const SAFE = { risk: 'safe' } as const;
// 能改东西的（装、卸、停用插件）：要不要亲手点按每个转发的方法自己的规矩核（需求 0283）
const PRIVILEGED = { risk: 'privileged' } as const;
// 换掉正在用的软件（装新版、退回上一版）：只在你亲手点的那一下里放行，一行代码悄悄调不动（需求 0291）
const PRIVILEGED_BY_HAND = { risk: 'privileged', requiresGesture: true } as const;
// 下载新版：维护者定的「点了『更新』才下载」（需求 0245）。页面客户端经 RPC 调时 host 不核亲手点，所以页面侧门面这一道要核
const SAFE_BY_HAND = { risk: 'safe', requiresGesture: true } as const;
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
  version: '1.2',
  side: 'page',
  title: { 'zh-CN': '命令和快捷键', en: 'Commands and shortcuts' },
  allow: SYSTEM_ONLY,
  methods: {
    registerCommands: SAFE,
    registeredCommands: READ,
    globalShortcuts: READ,
    setPageScopes: SAFE,
    list: READ,
    subscribe: READ,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 设置入口（角色契约）：担设置的系统插件提供；⌘,、齿轮、画布上「去装插件」都经它找设置。 */
export const shellSettingsEntryRules = {
  name: 'openatelier.shell/settings-entry',
  version: '1.1',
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
    // 带 install 时只是发「装」再开到确认那一步，真装要在设置的确认卡上亲手点
    open: SAFE,
    // 齿轮此刻在哪，面板从它长出来（过渡：0294 齿轮归设置以后删）
    reportAnchor: READ,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/** 组件宿主：挂内容、画挂着的内容、读建好的模型和组件登记表（需求 0273、0269）。 */
export const shellComponentsRules = {
  name: 'openatelier.shell/components',
  version: '1.1',
  side: 'page',
  title: { 'zh-CN': '组件宿主', en: 'Component host' },
  allow: SYSTEM_ONLY,
  methods: {
    mount: SAFE,
    whenReady: READ,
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
  methods: { isReadOnly: READ, subscribe: READ },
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

/**
 * 插件表和市场（需求 0283）：本机 host 的插件列表、确认卡、操作，设置的「界面插件」页和安全模式页共用这一份。跟 host 侧的
 * `openatelier.shell/plugins` 是两个名字：这是页面上包好的那一份（列表合好增量、要亲手点的按方法核）。
 */
export const shellPluginMarketRules = {
  name: 'openatelier.shell/plugin-market',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '插件表和市场', en: 'Plugins and marketplace' },
  allow: SYSTEM_ONLY,
  methods: { view: READ, subscribe: READ, call: PRIVILEGED, settingsTabs: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/**
 * 外观（需求 0283）：登记着的主题、现在的外观。先只给系统插件（设置要用）：可见性从小开始，以后要开给别的插件改 `allow` 就行。
 */
export const shellAppearanceRules = {
  name: 'openatelier.shell/appearance',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '外观', en: 'Appearance' },
  allow: SYSTEM_ONLY,
  methods: { themes: READ, current: READ, subscribe: READ },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/**
 * 安全模式页（需求 0283）：内核画的那一页。设置入口不在时，要经设置做的事（开关设置、去装插件、看插件详情）改开它，设置起不来时插件
 * 的事只能在那里处理。只开「开」，为什么开先只有「设置入口不在」一种；只动怎么看，标 safe。
 */
export const shellSafeModeRules = {
  name: 'openatelier.shell/safe-mode',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '安全模式页', en: 'Safe mode page' },
  allow: SYSTEM_ONLY,
  methods: { open: SAFE },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/**
 * 这个客户端看到的配置（需求 0284）：系统插件在页面上读写配置，跟页面的 `ctx.config` 同一份、同样的规矩。设备范围的直接调，
 * 主机范围的经 `forHost` 写明哪台。host 侧已经有 `openatelier.shell/config`，页面侧不许同名，所以叫 client-config。
 */
export const shellClientConfigRules = {
  name: 'openatelier.shell/client-config',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '配置', en: 'Settings' },
  allow: SYSTEM_ONLY,
  methods: { get: READ, problems: READ, watch: READ, forHost: READ, update: PRIVILEGED },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/**
 * 这个客户端连着的几台主机（需求 0270、0288）：本机是哪台、按 hostId 取连接此刻怎样，变了通知；握手时报的版本、安全模式、数据
 * 目录，在访达里显示数据目录。接口按 hostId 写，留着连几台的口子。host 侧已经有 `openatelier.shell/host`，页面侧这个叫 hosts。
 */
export const shellHostsRules = {
  name: 'openatelier.shell/hosts',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '主机', en: 'Hosts' },
  allow: SYSTEM_ONLY,
  methods: {
    localId: READ,
    hostIds: READ,
    state: READ,
    subscribe: READ,
    overview: READ,
    canRevealDataDirectory: READ,
    revealDataDirectory: SAFE,
  },
  topics: NO_TOPICS,
} as const satisfies KernelContractRules;

/**
 * 这个客户端看到的软件更新（需求 0291）：本机 host 上更新的状态和该不该提醒，检查、下载这些转给 host；装、退回、在访达中显示、
 * 打开下载页是 Mac 客户端主进程做的，也经它走。侧边栏齿轮上的小点、设置的「关于」读的都是这一份。host 侧已经有
 * `openatelier.shell/app-update`，页面侧不许同名，所以叫 client-app-update。
 */
export const shellClientAppUpdateRules = {
  name: 'openatelier.shell/client-app-update',
  version: '1.0',
  side: 'page',
  title: { 'zh-CN': '软件更新', en: 'Software Update' },
  allow: SYSTEM_ONLY,
  methods: {
    view: READ,
    subscribe: READ,
    check: SAFE,
    download: SAFE_BY_HAND,
    cancelDownload: SAFE,
    retry: SAFE,
    skip: SAFE,
    dismiss: SAFE,
    canInstall: READ,
    install: PRIVILEGED_BY_HAND,
    swapBack: PRIVILEGED_BY_HAND,
    revealApp: SAFE,
    openReleasesPage: SAFE,
  },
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
  shellPluginMarketRules,
  shellAppearanceRules,
  shellSafeModeRules,
  shellClientConfigRules,
  shellHostsRules,
  shellClientAppUpdateRules,
];
