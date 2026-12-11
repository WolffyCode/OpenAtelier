import * as nodeFs from 'node:fs/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import {
  configPaths,
  isConfigDefinition,
  resolveConfig,
  type ConfigDefinition,
} from '@openatelier/config';
import { configJsonSchema } from '@openatelier/config/file';
import { RemoteError, type ConfigChange, type ConfigProblem } from '@openatelier/protocol';
import {
  appearanceConfig,
  assertConfigAccess,
  isPluginId,
  type PluginCaller,
  generalConfig,
  keybindingsConfig,
  modelsConfig,
  pluginsConfig,
  type HostConfigStore,
} from '@openatelier/sdk';
import { Service, type Context, type Fiber, type Logger } from 'cordis';
import type { z } from 'zod';
import {
  DirectoryWatches,
  WATCH_CATCH_UP_MS,
  type DirectoryChange,
  type StartWatcher,
} from '../fs/directory-watches.ts';
import { startSystemWatcher } from '../fs/system-watches.ts';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';
import { describeError } from '../remote/errors.ts';
import type { HostTimers } from '../timers.ts';
import { ConfigCategory } from './config-category.ts';
import { CONFIG_FILES, type ConfigFiles } from './config-files.ts';

/** 建 host 的配置要的东西。 */
export interface HostConfigOptions {
  /** 数据目录（`OPENATELIER_HOME`）：配置在它下面的 `config/`，给编辑器用的 schema 在 `schemas/`。 */
  readonly home: string;
  /** 只在配置访问时查询已建好的插件服务，不在构造或启动时调用。 */
  readonly ownerOf: (fiber: Fiber) => PluginCaller | undefined;
  readonly timers: HostTimers;
  /** 换配置文件的读写，只给测试用。 */
  readonly files?: ConfigFiles;
  /** 换目录的监听，只给测试用。 */
  readonly startWatcher?: StartWatcher;
}

// 核心分类由 SDK 声明；插件分类由加载器按插件运行条件动态登记。
const CONFIGS: readonly ConfigDefinition[] = [
  generalConfig,
  keybindingsConfig,
  modelsConfig,
  appearanceConfig,
  pluginsConfig,
];
const CONFIG_DIRECTORY_NAME = 'config';
const SCHEMAS_DIRECTORY_NAME = 'schemas';
const PRIVATE_DIRECTORY_MODE = 0o700;
const JSON_INDENT = 2;

// 不连上级一起建：数据目录要是没了，不能替用户又建出来一个
async function ensureDirectory(path: string): Promise<void> {
  try {
    await mkdir(path, { mode: PRIVATE_DIRECTORY_MODE });
  } catch (error) {
    if (systemErrorCodeOf(error) !== 'EEXIST') {
      throw error;
    }
  }
}

async function writeIfDifferent(path: string, text: string): Promise<void> {
  const current = await readFile(path, 'utf8').catch(() => undefined);
  if (current !== text) {
    await writeFile(path, text);
  }
}

/**
 * host 的 `ctx.config`（需求 0050）：每类配置一个文件，手改了跟着变，改配置只动文件里那几处。
 * 用之前先 {@link HostConfigService.start}，host 停的时候 {@link HostConfigService.close}。
 */
export class HostConfigService extends Service implements HostConfigStore {
  private readonly directory: string;
  private readonly home: string;
  private readonly files: ConfigFiles;
  private readonly ownerOf: (fiber: Fiber) => PluginCaller | undefined;
  private readonly schemasDirectory: string;
  private readonly timers: HostTimers;
  private readonly watches: DirectoryWatches;
  private readonly logger: Logger;
  private readonly categories = new Map<string, ConfigCategory>();
  private readonly pendingNames = new Set<string>();
  private readonly registrations = new Set<Promise<void>>();
  private readonly retired = new Set<Promise<void>>();
  private readonly removals = new Set<(name: string) => void>();
  private stopWatching: (() => void) | undefined;
  private cancelCatchUp: (() => void) | undefined;
  private isClosed = false;

  constructor(ctx: Context, options: HostConfigOptions) {
    super(ctx, 'config');
    const { home, timers, files = CONFIG_FILES, startWatcher = startSystemWatcher } = options;
    this.home = home;
    this.files = files;
    this.ownerOf = options.ownerOf;
    this.directory = join(home, CONFIG_DIRECTORY_NAME);
    this.schemasDirectory = join(home, SCHEMAS_DIRECTORY_NAME);
    this.timers = timers;
    this.watches = new DirectoryWatches({ fileSystem: nodeFs, timers, startWatcher });
    this.logger = ctx.logger('config');
    for (const config of CONFIGS) {
      this.categories.set(config.category, this.createCategory(config));
    }
  }

  /**
   * 建好目录、写好给编辑器用的 schema、读出各个文件，开始盯着目录。
   * @throws 目录建不了、写不了时
   */
  async start(): Promise<void> {
    await ensureDirectory(this.schemasDirectory);
    for (const config of CONFIGS) {
      const path = join(this.home, configPaths(config.category).schema);
      await writeIfDifferent(
        path,
        `${JSON.stringify(configJsonSchema(config), null, JSON_INDENT)}\n`,
      );
    }
    await this.watchDirectory();
    await this.reload([...this.categories.values()]);
  }

  /** 不再盯着目录；等已经收到的改动写完。 */
  async close(): Promise<void> {
    this.isClosed = true;
    this.stopWatching?.();
    this.cancelCatchUp?.();
    await Promise.allSettled(this.registrations);
    await Promise.all([
      ...this.retired,
      ...[...this.categories.values()].map((category) => category.close()),
    ]);
  }

  get<Schema extends z.ZodObject>(config: ConfigDefinition<Schema>): z.output<Schema> {
    this.assertAccess(config, 'read');
    return resolveConfig(config, this.category(config.category).state().values);
  }

  /**
   * 一个插件的配置文件和给编辑器用的 schema 在哪（不管在不在）：插件仓移除、卸载插件时把它们移进废纸篓（需求 0244），
   * 由这里说，不在别处拼配置的路径。
   * @throws 不是合规的插件 id 时
   */
  filesOf(pluginId: string): readonly string[] {
    if (!isPluginId(pluginId)) {
      throw new Error(`${pluginId} 不是插件 id`);
    }
    const paths = configPaths(pluginId);
    return [join(this.home, paths.file), join(this.home, paths.schema)];
  }

  problems(config: ConfigDefinition): readonly ConfigProblem[] {
    this.assertAccess(config, 'read');
    return this.category(config.category).state().problems;
  }

  watch(config: ConfigDefinition, listener: () => void): () => void {
    this.assertAccess(config, 'read');
    return this.category(config.category).subscribe(listener);
  }

  async update(config: ConfigDefinition, changes: readonly ConfigChange[]): Promise<void> {
    this.assertAccess(config, 'write');
    return this.category(config.category).update(changes);
  }

  /**
   * 按分类名找一类配置。
   * @throws `RemoteError`（`NOT_FOUND`）没有这一类时
   */
  category(name: string): ConfigCategory {
    const category = this.categories.get(name);
    if (category === undefined) {
      throw new RemoteError({ code: 'NOT_FOUND', message: `没有 ${name} 这一类配置` });
    }
    return category;
  }

  /**
   * 加载器登记插件的一类配置：写 schema、读已有文件，返回异步撤销函数；撤销保留文件并等已受理的写入结束。
   * @throws 声明不是插件分类、重复登记、服务已关闭或文件系统操作失败时。
   */
  async register(config: ConfigDefinition): Promise<() => Promise<void>> {
    if (!isConfigDefinition(config) || !isPluginId(config.category)) {
      throw new Error('动态登记只接受 defineConfig 声明的插件分类');
    }
    if (
      this.isClosed ||
      this.categories.has(config.category) ||
      this.pendingNames.has(config.category)
    ) {
      throw new Error(`配置分类 ${config.category} 已登记或配置服务已关闭`);
    }
    const category = this.createCategory(config);
    this.pendingNames.add(config.category);
    const registration = (async () => {
      await writeIfDifferent(
        join(this.home, configPaths(config.category).schema),
        `${JSON.stringify(configJsonSchema(config), null, JSON_INDENT)}\n`,
      );
      await category.reload();
      if (this.isClosed) {
        await category.close();
        throw new Error('配置服务已关闭');
      }
      this.categories.set(config.category, category);
    })();
    this.registrations.add(registration);
    try {
      await registration;
    } finally {
      this.pendingNames.delete(config.category);
      this.registrations.delete(registration);
    }
    return () => this.unregister(config.category, category);
  }

  /** 分类被撤销时通知协议层 reset；返回取消监听的函数。 */
  onRemoved(listener: (name: string) => void): () => void {
    this.removals.add(listener);
    return () => {
      this.removals.delete(listener);
    };
  }

  private createCategory(config: ConfigDefinition): ConfigCategory {
    return new ConfigCategory({
      config,
      file: join(this.home, configPaths(config.category).file),
      files: this.files,
      logger: this.logger,
    });
  }

  private assertAccess(config: ConfigDefinition, operation: 'read' | 'write'): void {
    assertConfigAccess(config.category, operation, this.ownerOf(this.ctx.fiber));
  }

  private async unregister(name: string, category: ConfigCategory): Promise<void> {
    if (this.categories.get(name) !== category) {
      return;
    }
    this.categories.delete(name);
    const closing = category.close();
    this.retired.add(closing);
    this.removals.forEach((listener) => listener(name));
    try {
      await closing;
    } finally {
      this.retired.delete(closing);
    }
  }

  private async watchDirectory(): Promise<void> {
    await ensureDirectory(this.directory);
    const pluginDirectory = join(this.directory, 'plugins');
    await ensureDirectory(pluginDirectory);
    if (this.isClosed) {
      return;
    }
    this.stopWatching?.();
    const stops = [this.directory, pluginDirectory].map((directory) =>
      this.watches.watch(directory, (change) => this.handleChange(directory, change)),
    );
    this.stopWatching = () => stops.forEach((stop) => stop());
    this.cancelCatchUp?.();
    this.cancelCatchUp = this.timers.schedule(
      () => this.inBackground(() => this.reload([...this.categories.values()])),
      WATCH_CATCH_UP_MS,
    );
  }

  private handleChange(directory: string, change: DirectoryChange): void {
    const changed = [...this.categories].filter(([name]) => {
      const file = join(this.home, configPaths(name).file);
      return (
        dirname(file) === directory &&
        (change.kind !== 'names' || change.names.includes(basename(file)))
      );
    });
    this.inBackground(() => this.reload(changed.map(([, category]) => category)));
    if (change.kind === 'gone') {
      // 用户把整个目录删了，监听也跟着没了：重新建一个盯着，之后放回来的文件照样读得到
      this.inBackground(() => this.watchDirectory());
    }
  }

  private async reload(categories: readonly ConfigCategory[]): Promise<void> {
    await Promise.all(categories.map((category) => category.reload()));
  }

  private inBackground(task: () => Promise<void>): void {
    if (this.isClosed) {
      return;
    }
    task().catch((error: unknown) => this.logger.error('%s', describeError(error)));
  }
}
