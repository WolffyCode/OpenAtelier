import { watch } from 'node:fs';
import * as nodeFs from 'node:fs/promises';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { resolveConfig, type ConfigDefinition } from '@openatelier/config';
import { configJsonSchema } from '@openatelier/config/file';
import { RemoteError, type ConfigChange, type ConfigProblem } from '@openatelier/protocol';
import {
  appearanceConfig,
  generalConfig,
  keybindingsConfig,
  modelsConfig,
  pluginsConfig,
  type ConfigStore,
} from '@openatelier/sdk';
import { Service, type Context, type Logger } from 'cordis';
import type { z } from 'zod';
import {
  DirectoryWatches,
  type DirectoryChange,
  type StartWatcher,
} from '../fs/directory-watches.ts';
import { systemErrorCodeOf } from '../fs/fs-errors.ts';
import { describeError } from '../remote/errors.ts';
import type { HostTimers } from '../timers.ts';
import { ConfigCategory } from './config-category.ts';
import { CONFIG_FILES, type ConfigFiles } from './config-files.ts';

/** 建 host 的配置要的东西。 */
export interface HostConfigOptions {
  /** 数据目录（`OPENATELIER_HOME`）：配置在它下面的 `config/`，给编辑器用的 schema 在 `schemas/`。 */
  readonly home: string;
  readonly timers: HostTimers;
  /** 换配置文件的读写，只给测试用。 */
  readonly files?: ConfigFiles;
  /** 换目录的监听，只给测试用。 */
  readonly startWatcher?: StartWatcher;
}

// 现在有哪几类；插件登记自己的一类等第一个要用的需求来做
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
// 系统的监听是异步起来的，起来之前的变化收不到：过一会儿再读一遍（跟文件服务一样）
const WATCH_CATCH_UP_MS = 500;
// 监听不拖住进程退出
const watchWithNode: StartWatcher = (path) => watch(path, { persistent: false });

function fileNameOf(category: string): string {
  return `${category}.json`;
}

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
export class HostConfigService extends Service implements ConfigStore {
  private readonly directory: string;
  private readonly schemasDirectory: string;
  private readonly timers: HostTimers;
  private readonly watches: DirectoryWatches;
  private readonly logger: Logger;
  private readonly categories: ReadonlyMap<string, ConfigCategory>;
  private stopWatching: (() => void) | undefined;
  private cancelCatchUp: (() => void) | undefined;
  private isClosed = false;

  constructor(ctx: Context, options: HostConfigOptions) {
    super(ctx, 'config');
    const { home, timers, files = CONFIG_FILES, startWatcher = watchWithNode } = options;
    this.directory = join(home, CONFIG_DIRECTORY_NAME);
    this.schemasDirectory = join(home, SCHEMAS_DIRECTORY_NAME);
    this.timers = timers;
    this.watches = new DirectoryWatches({ fileSystem: nodeFs, timers, startWatcher });
    this.logger = ctx.logger('config');
    this.categories = new Map(
      CONFIGS.map((config) => [
        config.category,
        new ConfigCategory({
          config,
          file: join(this.directory, fileNameOf(config.category)),
          files,
          logger: this.logger,
        }),
      ]),
    );
  }

  /**
   * 建好目录、写好给编辑器用的 schema、读出各个文件，开始盯着目录。
   * @throws 目录建不了、写不了时
   */
  async start(): Promise<void> {
    await ensureDirectory(this.schemasDirectory);
    for (const config of CONFIGS) {
      const path = join(this.schemasDirectory, `${config.category}.schema.json`);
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
    // 读排在前面收到的写后面，读完就是都写完了
    await this.reload([...this.categories.values()]);
  }

  get<Schema extends z.ZodObject>(config: ConfigDefinition<Schema>): z.output<Schema> {
    return resolveConfig(config, this.category(config.category).state().values);
  }

  problems(config: ConfigDefinition): readonly ConfigProblem[] {
    return this.category(config.category).state().problems;
  }

  watch(config: ConfigDefinition, listener: () => void): () => void {
    return this.category(config.category).subscribe(listener);
  }

  update(config: ConfigDefinition, changes: readonly ConfigChange[]): Promise<void> {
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

  private async watchDirectory(): Promise<void> {
    await ensureDirectory(this.directory);
    if (this.isClosed) {
      return;
    }
    this.stopWatching = this.watches.watch(this.directory, (change) => this.handleChange(change));
    this.cancelCatchUp?.();
    this.cancelCatchUp = this.timers.schedule(
      () => this.inBackground(() => this.reload([...this.categories.values()])),
      WATCH_CATCH_UP_MS,
    );
  }

  private handleChange(change: DirectoryChange): void {
    const changed = [...this.categories].filter(
      ([name]) => change.kind !== 'names' || change.names.includes(fileNameOf(name)),
    );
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
