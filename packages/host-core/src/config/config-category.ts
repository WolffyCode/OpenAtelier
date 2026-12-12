import type { ConfigDefinition } from '@openatelier/config';
import { editConfigText, readConfigText, type ConfigTextProblem } from '@openatelier/config/file';
import {
  RemoteError,
  type ConfigChange,
  type ConfigProblem,
  type ConfigState,
} from '@openatelier/protocol';
import type { Logger } from 'cordis';
import { remoteErrorOf } from '../fs/fs-errors.ts';
import type { ConfigFiles } from './config-files.ts';

/** 一类配置要用的东西。 */
export interface ConfigCategoryOptions {
  readonly config: ConfigDefinition;
  /** 配置文件的绝对路径。 */
  readonly file: string;
  readonly files: ConfigFiles;
  readonly logger: Logger;
}

const EMPTY_STATE: ConfigState = { values: {}, problems: [] };
// 写之前文件又变了就从头再来；人手改一次最多撞上一次，连着几次都这样是有程序在不停地写它
const MAX_WRITE_ATTEMPTS = 5;

function isSameOrInside(path: readonly string[], outer: readonly string[]): boolean {
  return outer.every((key, index) => path[index] === key);
}

function isSameState(first: ConfigState, second: ConfigState): boolean {
  return JSON.stringify(first) === JSON.stringify(second);
}

/**
 * 一类配置：读文件、记着现在的值和问题、按项改写。读和写排成一条队，后来的等前面的做完。
 */
export class ConfigCategory {
  private readonly options: ConfigCategoryOptions;
  private readonly listeners = new Set<() => void>();
  private isClosed = false;
  private current = EMPTY_STATE;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(options: ConfigCategoryOptions) {
    this.options = options;
  }

  /** 文件里写了的、合规则的项，和文件里的问题；变了换一个新对象。 */
  state(): ConfigState {
    return this.current;
  }

  /** 值或者问题变了就调 `listener`；返回取消的函数。 */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** 重新读一遍文件。 */
  reload(): Promise<void> {
    return this.enqueue(async () => {
      await this.load();
    });
  }

  /**
   * 改几项，要么都写进文件，要么都不写：按文件现在的内容改，写之前又变了就从头再来。
   * @throws `RemoteError`：值不合规则、没有这一项 `INVALID_INPUT`；文件读不了、解析不了、来自更新的版本、一直在变 `CONFLICT`；
   * 没权限写 `PERMISSION_DENIED`
   */
  update(changes: readonly ConfigChange[]): Promise<void> {
    if (this.isClosed) {
      return Promise.reject(new RemoteError({ code: 'NOT_FOUND', message: '配置分类已撤销' }));
    }
    return this.enqueue(async () => {
      this.assertKnownItems(changes);
      for (let attempt = 0; attempt < MAX_WRITE_ATTEMPTS; attempt += 1) {
        const text = await this.loadForWriting();
        const edited = editConfigText(this.options.config, text, changes);
        this.assertValidAfter(edited, changes);
        if (edited === text || (await this.replace({ from: text, to: edited }))) {
          await this.load();
          return;
        }
      }
      throw new RemoteError({
        code: 'CONFLICT',
        message: `${this.options.file} 一直在被别的程序改，没写进去`,
      });
    });
  }

  /** 撤销后不再接受写入，等待已受理的读写完成；各次写入的错误仍由各自的 Promise 交回调用方。 */
  async close(): Promise<void> {
    this.isClosed = true;
    await this.queue;
    this.listeners.clear();
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    const finished = this.queue.then(task);
    // 这一次的错误交给调用方，不挡后面排着的
    this.queue = finished.catch(() => undefined);
    return finished;
  }

  /** 读文件、换上新的值和问题；返回读到的文字，读不了、解析不了时是 `undefined`。 */
  private async load(): Promise<string | undefined> {
    const { config, file, files } = this.options;
    const read = await files.read(file);
    if (read.kind === 'unreadable') {
      this.keepValuesWith({ kind: 'unreadable', path: [], position: null, detail: read.detail });
      return undefined;
    }
    const reading = readConfigText(config, read.text);
    if (reading.kind === 'broken') {
      this.keepValuesWith(reading.problem);
      return undefined;
    }
    this.replaceState(reading.values, reading.problems);
    return read.text;
  }

  private async loadForWriting(): Promise<string> {
    const text = await this.load();
    const isNewer = this.current.problems.some(({ kind }) => kind === 'newer-version');
    if (text === undefined || isNewer) {
      throw new RemoteError({
        code: 'CONFLICT',
        message: `${this.options.file} 现在改不了，先处理它的问题`,
        details: { problems: this.current.problems.map(({ kind }) => kind) },
      });
    }
    return text;
  }

  private async replace(change: { readonly from: string; readonly to: string }): Promise<boolean> {
    const { file, files, logger } = this.options;
    try {
      return await files.replace(file, change, (message) => logger.warn('%s', message));
    } catch (error) {
      throw remoteErrorOf(error, file);
    }
  }

  private assertKnownItems(changes: readonly ConfigChange[]): void {
    const { config } = this.options;
    const unknown = changes.find(({ path }) => !Object.hasOwn(config.schema.shape, path[0] ?? ''));
    if (unknown !== undefined) {
      throw new RemoteError({
        code: 'INVALID_INPUT',
        message: `配置 ${config.category} 里没有 ${unknown.path.join('.')}`,
      });
    }
  }

  // 只看改的这几项：别处本来就有写错的，不挡着改这一项
  private assertValidAfter(edited: string, changes: readonly ConfigChange[]): void {
    const { config } = this.options;
    const reading = readConfigText(config, edited);
    if (reading.kind === 'broken') {
      throw new Error(`改完的 ${config.category} 解析不了：${reading.problem.detail}`);
    }
    const wrong = reading.problems.find((problem) =>
      changes.some(
        ({ path }) => isSameOrInside(path, problem.path) || isSameOrInside(problem.path, path),
      ),
    );
    if (wrong !== undefined) {
      throw new RemoteError({
        code: 'INVALID_INPUT',
        message: `配置 ${config.category} 的 ${wrong.path.join('.')} 不合规则：${wrong.detail}`,
      });
    }
  }

  private keepValuesWith(problem: ConfigTextProblem): void {
    this.replaceState(this.current.values, [problem]);
  }

  private replaceState(
    values: ConfigState['values'],
    textProblems: readonly ConfigTextProblem[],
  ): void {
    const { file, logger } = this.options;
    const problems = textProblems.map(({ kind, path, position }): ConfigProblem => ({
      kind,
      file,
      path,
      position,
    }));
    const next = { values, problems };
    if (isSameState(this.current, next)) {
      return;
    }
    this.current = next;
    for (const { kind, path, position, detail } of textProblems) {
      const where = position === null ? '' : `:${position.line}:${position.column}`;
      logger.warn('%s', `${file}${where} ${kind} ${path.join('.')}：${detail}`);
    }
    this.listeners.forEach((listener) => listener());
  }
}
