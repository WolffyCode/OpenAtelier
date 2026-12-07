import type { PluginInfo } from '@openatelier/protocol';
import {
  createClientRoot,
  createTestLocalHost,
  InstalledPluginsService,
  PluginRoster,
  TEST_APP,
  type TestLocalHost,
} from '@openatelier/client-core';
import type { AppInfo } from '@openatelier/sdk';
import { installTestPlugins, type TestPlugin } from './test-plugins.ts';

/** {@link createTestInstalledPlugins} 的选项。 */
export interface TestInstalledPluginsOptions {
  /** 假本机 host 是不是安全模式起的，默认不是。 */
  readonly isSafeMode?: boolean;
  /** `ctx.app`，默认是测试用的那份。 */
  readonly app?: AppInfo;
}

/** {@link createTestInstalledPlugins} 建出来的东西。 */
export interface TestInstalledPlugins {
  /** 真的插件加载器：测模型时交给 {@link TestServices} 的 `installedPlugins`。 */
  readonly installedPlugins: InstalledPluginsService;
  /** 连着假本机 host 的 `ctx.hosts`：交给 {@link TestServices} 的 `hosts`。 */
  readonly hosts: TestLocalHost['hosts'];
  readonly app: AppInfo;
  /** 照清单把几个插件装上，跟页面上一样经加载器；返回它们的 id。 */
  install(plugins: readonly TestPlugin[]): Promise<readonly string[]>;
  /** 假本机 host 报这几个插件现在的样子（一个插件整条换掉）。 */
  report(plugins: readonly PluginInfo[]): void;
  /** 等本机 host 的报告引起的前端半起停都做完。 */
  whenReconciled(): Promise<void>;
  /** 假 host 那头：看加载器发来的请求（比如 `plugins.setEnabled`）、回复。 */
  readonly peer: TestLocalHost['peer'];
}

/**
 * 建一个连着假本机 host 的页面插件加载器，给测「插件」页签这类要读 `ctx.installedPlugins` 的模型用：装页面这边的
 * 插件、让假 host 报它们和只有后台半的插件的状态，加载器照真的规矩合并、起停前端半。
 */
export function createTestInstalledPlugins(
  options: TestInstalledPluginsOptions = {},
): TestInstalledPlugins {
  const app = options.app ?? TEST_APP;
  const host = createTestLocalHost({ isSafeMode: options.isSafeMode ?? false });
  const installedPlugins = new InstalledPluginsService(createClientRoot(), {
    roster: new PluginRoster(),
    app,
    hosts: host.hosts,
  });
  return {
    installedPlugins,
    hosts: host.hosts,
    app,
    install: (plugins) => installTestPlugins(installedPlugins, plugins),
    report: host.report,
    whenReconciled: () => installedPlugins.whenReconciled(),
    peer: host.peer,
  };
}
