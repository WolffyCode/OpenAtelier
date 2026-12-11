import { readFile, rename, writeFile } from 'node:fs/promises';
import { type Agent, z } from '@openatelier/sdk';

// 用户标回未读的对话（需求 0159）。Paseo 0.19.1 只对外开放整个工作区的「标为未读」（workspace.mark_unread：
// 它自己挑这个工作区里最近一个已读的对话），单个对话的 markAgentUnread 只在服务端内部用，客户端调不到。
// 所以这一层由引擎插件自己记：存在插件的私有目录里，合进对话的未读标记后再往外推。

const MARKS_FILE_VERSION = 1;

/** 记在插件私有目录（也是引擎的数据目录）里的文件名；引擎不认识它，不会动。 */
export const UNREAD_MARKS_FILE = 'openatelier-unread-marks.json';

const marksFileSchema = z.object({
  version: z.literal(MARKS_FILE_VERSION),
  /** 对话 id → 标回未读的时刻。 */
  marks: z.record(z.string(), z.string()),
});

/** 读写标记文件出的问题只进日志：标记丢了只是少一个蓝点，不挡对话服务。 */
type MarksLog = (message: string, details: Record<string, unknown>) => void;

/**
 * 能不能标回未读，照 Paseo 的 markAgentUnread：已经停下（空闲、关了、出错）、看过了（没有未读标记）、没有待处理请求、
 * 没归档。在跑的跑完自己就会变未读，要输入的本来就亮着。
 */
export function canMarkUnread(agent: Agent): boolean {
  const isSettled =
    agent.status === 'idle' || agent.status === 'closed' || agent.status === 'error';
  return (
    isSettled &&
    !agent.requiresAttention &&
    agent.pendingPermissions.length === 0 &&
    agent.archivedAt === null
  );
}

// 标记还算不算数：对话又跑起来、引擎自己标了未读（跑完、出错、要输入）、归档了，标记就过时了
function isMarkStale(agent: Agent): boolean {
  return (
    agent.status === 'running' ||
    agent.status === 'initializing' ||
    agent.requiresAttention ||
    agent.archivedAt !== null
  );
}

/** 用户标回未读的对话：引擎重启、host 重启都还在；只在 `apply`、`add`、`remove`、`keepOnly` 里改。 */
export class UnreadMarks {
  private readonly file: string;
  private readonly log: MarksLog;
  private readonly marks: Map<string, string>;
  // 写文件排成一串，后写的一定落在后面
  private writing: Promise<void> = Promise.resolve();

  private constructor(file: string, log: MarksLog, marks: Map<string, string>) {
    this.file = file;
    this.log = log;
    this.marks = marks;
  }

  /** 读 `file`；没有这个文件是还没标过，读不懂记一条日志、当没标过。 */
  static async load(file: string, log: MarksLog): Promise<UnreadMarks> {
    const text = await readFile(file, 'utf8').catch((error: unknown) => {
      if (isMissingFile(error)) {
        return undefined;
      }
      log('读不了标回未读的记录，当作没标过', { file, error: String(error) });
      return undefined;
    });
    if (text === undefined) {
      return new UnreadMarks(file, log, new Map());
    }
    const parsed = marksFileSchema.safeParse(parseJson(text));
    if (!parsed.success) {
      log('标回未读的记录读不懂，当作没标过', { file });
      return new UnreadMarks(file, log, new Map());
    }
    return new UnreadMarks(file, log, new Map(Object.entries(parsed.data.marks)));
  }

  /**
   * 把标记合进对话：标着的、标记还算数的，未读标记打开，原因照 Paseo（出错的算「出错」，其余算「跑完了」），时刻是标的时刻；
   * 标记过时了就顺手去掉。
   */
  apply(agent: Agent): Agent {
    const markedAt = this.marks.get(agent.id);
    if (markedAt === undefined) {
      return agent;
    }
    if (isMarkStale(agent)) {
      // 写文件失败只进日志（见 write），这里不用等它
      void this.remove(agent.id);
      return agent;
    }
    return {
      ...agent,
      requiresAttention: true,
      attentionReason: agent.status === 'error' ? 'error' : 'finished',
      attentionTimestamp: markedAt,
    };
  }

  /** 标上一个对话，等记下来再返回。 */
  async add(agentId: string, markedAt: string): Promise<void> {
    this.marks.set(agentId, markedAt);
    await this.save();
  }

  /** 去掉一个对话的标记；本来就没标的什么都不做。 */
  remove(agentId: string): Promise<void> {
    if (!this.marks.delete(agentId)) {
      return this.writing;
    }
    return this.save();
  }

  /** 只留 `agentIds` 里的对话的标记：引擎里没了的对话不用再记着。 */
  keepOnly(agentIds: ReadonlySet<string>): Promise<void> {
    const gone = [...this.marks.keys()].filter((agentId) => !agentIds.has(agentId));
    if (gone.length === 0) {
      return this.writing;
    }
    for (const agentId of gone) {
      this.marks.delete(agentId);
    }
    return this.save();
  }

  private save(): Promise<void> {
    const content = JSON.stringify({
      version: MARKS_FILE_VERSION,
      marks: Object.fromEntries(this.marks),
    });
    this.writing = this.writing.then(() => this.write(content));
    return this.writing;
  }

  // 先写临时文件再换名，写到一半断电不会留下半份
  private async write(content: string): Promise<void> {
    const temporary = `${this.file}.tmp`;
    try {
      await writeFile(temporary, content, { mode: 0o600 });
      await rename(temporary, this.file);
    } catch (error) {
      this.log('没能记下标回未读的对话，重启后这些蓝点会消失', {
        file: this.file,
        error: String(error),
      });
    }
  }
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // 不是 JSON 跟形状不对一样处理：交给 schema 判成读不懂
    return undefined;
  }
}
